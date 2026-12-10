/**
 * 调度器新增门禁回归测试：永不重复联系台账 + 发送前自检缓存
 * 运行：node tests/scheduler-gates.test.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Scheduler } from '../lib/scheduler.js';

let pass = 0;
const fails = [];
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`  ok   ${name}`);
  } catch (err) {
    fails.push(name);
    console.log(`  FAIL ${name}: ${err.message}`);
  }
}

const dir = mkdtempSync(join(tmpdir(), 'eb-gates-'));
const make = (extra = {}) => new Scheduler({ workDir: dir, sendFn: async () => {}, ...extra });

await check('默认重复策略为 cooldown', () => {
  assert.equal(make().repeatPolicy, 'cooldown');
  assert.equal(make({ repeatPolicy: 'forever' }).repeatPolicy, 'forever');
  assert.equal(make({ repeatPolicy: 'bogus' }).repeatPolicy, 'cooldown');
});

await check('从 sent.ndjson 回填已联系台账', () => {
  writeFileSync(
    join(dir, 'sent.ndjson'),
    [JSON.stringify({ to: 'A@X.com', sentAt: 111 }), JSON.stringify({ to: 'b@y.com', sentAt: 222 })].join('\n'),
    'utf8',
  );
  const s = make();
  const n = s.loadContacted();
  assert.equal(n, 2);
  assert.equal(s.isAlreadyContacted('a@x.com'), true); // 大小写归一
  assert.equal(s.isAlreadyContacted('B@Y.COM'), true);
  assert.equal(s.isAlreadyContacted('new@z.com'), false);
});

await check('recordContacted 后落盘并在新实例可见', async () => {
  const s = make();
  s.loadContacted();
  s.recordContacted('New@Z.com');
  assert.equal(s.contactedDirty, true);
  await s.saveContacted();
  s.contactedDirty = false;
  const raw = JSON.parse(readFileSync(join(dir, 'contacted.json'), 'utf8'));
  assert.ok(raw['new@z.com']);
  const s2 = make();
  s2.loadContacted();
  assert.equal(s2.isAlreadyContacted('new@z.com'), true);
});

await check('status 暴露重复策略与计数', () => {
  const s = make({ repeatPolicy: 'forever' });
  s.loadContacted();
  s.contactedSkipped = 3;
  s.spamBlocked = 2;
  const st = s.status();
  assert.equal(st.repeatPolicy, 'forever');
  assert.equal(st.contactedTotal, 3);
  assert.equal(st.contactedSkipped, 3);
  assert.equal(st.spamBlocked, 2);
});

await check('spamOf 结果缓存且不污染队列项', () => {
  const s = make();
  let calls = 0;
  s.spamChecker = () => {
    calls += 1;
    return { level: 'block', score: 42, hits: [] };
  };
  const item = { to: 'x@y.com', subject: 's', text: 't', html: '' };
  const a = s.spamOf(item);
  const b = s.spamOf(item);
  assert.equal(calls, 1, '同一封信只自检一次');
  assert.equal(a, b);
  assert.equal(a.level, 'block');
  assert.equal('_spam' in item, false, '不得把自检结果写进队列项（会被持久化）');
  assert.equal(s.spamOf({ to: 'x@y.com', subject: 's', text: 't' }).score, 42);
});

await check('无自检器时 spamOf 返回 null（不阻塞发送）', () => {
  assert.equal(make().spamOf({ to: 'x@y.com' }), null);
});

rmSync(dir, { recursive: true, force: true });
console.log(`\n${fails.length ? 'FAILED' : 'PASS'}  ${pass} passed, ${fails.length} failed`);
if (fails.length) process.exitCode = 1;
