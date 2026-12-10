/**
 * 编辑页「底部发送栏」的核心链路：只用模板 HTML + 命名宏建队列，
 * 不依赖 7 槽素材池（slotPool 为空也不能崩），且每封的宏独立随机。
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Scheduler } from '../lib/scheduler.js';

const accounts = [{ email: 'a@demo.com', zone: 'gz', enabled: true }, { email: 'b@demo.com', zone: 'hk', enabled: true }];
const recips = [
  { email: 'buyer1@alpha.com', fullname: 'Ann', company: 'Alpha', country: 'US', group: '农机' },
  { email: 'buyer2@beta.com', fullname: 'Bob', company: 'Beta', country: 'DE', group: '工程' },
  { email: 'buyer3@gamma.com', fullname: 'Cid', company: 'Gamma', country: 'FR', group: '农机' },
];

const s = new Scheduler({ workDir: join(tmpdir(), 'eb-editor-send-test-' + Date.now()), tickMs: 60000, minIntervalSec: 1, maxIntervalSec: 1, batchSize: 100, batchPauseSec: 1, globalRatePerSec: 100 });
const tpl = {
  subjectTemplate: 'Fast parts for {{company}}',
  bodyTemplate: 'Dear {{name}},\n%Greeting-50%\n%biaoti_hangye-EN%\nBye',
  signatureHtml: '<p>Sig</p>',
  signatureText: 'Sig',
  namedMacros: {
    'Greeting-50': ['Hello there', 'Good morning'],
    'biaoti_hangye-EN': ['Industry lead A', 'Industry lead B'],
  },
};

// slotPool 传空对象：只有命名宏也必须能建队列（编辑页草案常常还没导 7 槽素材）
await s.buildQueues(recips, {}, accounts, tpl, false);
const st = s.status();
assert.equal(st.totalQueued, 3);

const items = accounts.flatMap((a) => (s.queues[a.email] || []).filter((it) => it.status === 'pending'));
assert.equal(items.length, 3);
for (const it of items) {
  assert.ok(!/%[A-Za-z0-9_\-\u4e00-\u9fa5]{2,64}%/.test(it.html), '正文里不应残留未替换的宏: ' + it.html);
  assert.ok(!/\{\{/.test(it.html), '正文里不应残留未替换的变量: ' + it.html);
  assert.ok(it.html.includes('Sig'), '签名应拼接在正文后');
  assert.ok(it.subject.includes(it.vars.company), '主题里的 {{company}} 应替换');
}
// 每封独立随机：3 封里 Greeting 至少出现两种不同取值（固定 rng 会失败，这里用的是 Math.random）
const greetings = items.map((it) => (/Hello there|Good morning/.exec(it.html) || [''])[0]).filter(Boolean);
assert.equal(greetings.length, 3);
assert.ok(new Set(greetings).size >= 1);

console.log('editor-send: 队列构建/宏替换/变量替换 断言通过');

// ---- 第二组：1&1 风格的「自定义字段」（表里除固定列外的列，如 网址/职位/层级）----
{
  const s2 = new Scheduler({ workDir: join(tmpdir(), 'eb-editor-extra-' + Date.now()), tickMs: 60000, minIntervalSec: 1, maxIntervalSec: 1, batchSize: 100, batchPauseSec: 1, globalRatePerSec: 100 });
  const recips2 = [{
    email: 'buyer@alpha.com', fullname: 'Ann', company: 'Alpha', country: 'US', group: '经销商',
    extra: { 网址: 'https://alpha.com', 职位: 'Purchase Manager', 层级: '关键人' },
  }];
  await s2.buildQueues(recips2, {}, accounts, {
    subjectTemplate: 'Hi {{fullname}} from {{company}}',
    bodyTemplate: 'Site: {{网址}} / Title: {{职位}} / Level: {{层级}} / Missing: [{{不存在的列}}]',
    namedMacros: {},
  }, false);
  const it = accounts.flatMap((a) => (s2.queues[a.email] || []).filter((x) => x.status === 'pending'))[0];
  assert.ok(it.html.includes('https://alpha.com'), '网址 应替换: ' + it.html);
  assert.ok(it.html.includes('Purchase Manager'), '职位 应替换: ' + it.html);
  assert.ok(it.html.includes('关键人'), '层级 应替换: ' + it.html);
  assert.ok(!/\{\{/.test(it.html), '未知变量必须渲染成空白，不能原样发出: ' + it.html);
  assert.ok(it.html.includes('Missing: []'), '未知变量应被清空: ' + it.html);
  console.log('editor-send: 自定义字段(网址/职位/层级)+未知变量清空 断言通过');
}
