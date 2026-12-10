/**
 * 发送前垃圾词自检回归测试
 * 运行：node tests/spam-check.test.mjs
 */
import assert from 'node:assert/strict';
import { checkEmail, checkBatch } from '../lib/spam-check.js';

let pass = 0;
const fails = [];
function check(name, fn) {
  try {
    fn();
    pass += 1;
    console.log(`  ok   ${name}`);
  } catch (err) {
    fails.push(name);
    console.log(`  FAIL ${name}: ${err.message}`);
  }
}

const opts = { blockThreshold: 8, warnThreshold: 4 };

check('干净外贸开发信 -> pass', () => {
  const r = checkEmail(
    {
      subject: 'Hydraulic filter for Kobelco SK200-8 - stock and price',
      text: 'Hi John, we manufacture hydraulic filters for Kobelco excavators. If you have an inquiry this quarter, I can send the spec sheet and FOB price.',
      html: '',
    },
    opts,
  );
  assert.equal(r.level, 'pass');
  assert.equal(r.score, 0);
});

check('典型垃圾词 -> block', () => {
  const r = checkEmail(
    {
      subject: 'Congratulations! You WIN a FREE reward',
      text: 'Click here now to claim your free money. Act now, limited time offer!',
    },
    opts,
  );
  assert.equal(r.level, 'block');
  assert.ok(r.score >= 8);
  assert.ok(r.hits.length > 0);
});

check('模板变量未替换 -> 直接 block（不受分数线影响）', () => {
  const r = checkEmail({ subject: 'Filter inquiry {{company}}', text: 'Hello {{name}}' }, opts);
  assert.equal(r.level, 'block');
  assert.ok(r.hits.some((h) => h.field === 'template'));
});

check('1&1 宏占位符未替换 -> block', () => {
  const r = checkEmail({ subject: 'Greeting', text: 'Dear [%greeting-50], our new products...' }, opts);
  assert.equal(r.level, 'block');
  assert.ok(r.hits.some((h) => h.field === 'template' && h.snippet.includes('[%greeting-50]')));
  assert.match(r.advice, /未替换/);
});

check('调高拦截线后同样内容降级', () => {
  const r = checkEmail({ subject: 'Special offer', text: 'Limited time offer for you.' }, { blockThreshold: 100, warnThreshold: 4 });
  assert.notEqual(r.level, 'block');
});

check('checkBatch 汇总通过/警告/拦截', () => {
  const mails = [
    { to: 'a@x.com', subject: 'Inquiry about filters', text: 'Hello, please quote.' },
    { to: 'b@x.com', subject: 'Congratulations! FREE MONEY', text: 'Click here to claim now!!!' },
    { to: 'c@x.com', subject: 'Filter price list', text: 'Dear {{name}}, here is our list.' },
  ];
  const b = checkBatch(mails, opts);
  assert.equal(b.total, 3);
  assert.equal(b.blocked, 2);
  assert.equal(b.passed, 1);
  assert.equal(b.blocked + b.warned + b.passed, b.total);
});

console.log(`\n${fails.length ? 'FAILED' : 'PASS'}  ${pass} passed, ${fails.length} failed`);
if (fails.length) process.exitCode = 1;
