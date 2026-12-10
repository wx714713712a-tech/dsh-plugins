/**
 * 同公司配额 + 分批 回归测试
 * 运行：node tests/domain-batch.test.mjs
 * 规则：同一收件域名 24h 内最多 15 封，超出的排到后续工作日（第 2/3 批）。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Scheduler } from '../lib/scheduler.js';

let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('  ✓', name); };

const at = (iso) => new Date(`${iso}+08:00`).getTime();
const dirs = [];
const mk = (now) => {
  const dir = mkdtempSync(join(tmpdir(), 'eb-batch-'));
  dirs.push(dir);
  const s = new Scheduler({ workDir: dir, now, sendFn: async () => {} });
  s.accounts = [
    { email: 'a1@x.com', zone: 'gz', dailyLimit: 1000, enabled: true },
    { email: 'a2@x.com', zone: 'gz', dailyLimit: 1000, enabled: true },
  ];
  s.pace = { workdays: [1, 2, 3, 4, 5], sendWindow: '09:00-18:00' };
  return s;
};
const emails = (n, domain, from = 1) => Array.from({ length: n }, (_, i) => ({ email: `u${from + i}@${domain}`, subject: 's', bodyText: 'b' }));

console.log('\n同公司配额（15 封/24h）+ 分批');

// 2026-12-07 是周一 10:00
const s = mk(() => at('2026-12-07T10:00:00'));

await s.buildQueuesCurated([...emails(40, 'bigcorp.com'), ...emails(3, 'gmail.com')], s.accounts);
const st = s.status();

t('单个域名第 1 批只发 15 封，其余进批次档', () => {
  assert.equal(st.totalQueued, 18, `今日应为 15+3 公共邮箱，实际 ${st.totalQueued}`);
  assert.equal(st.pendingBatchTotal, 25);
});
t('批次按后续工作日分组（15 封 + 10 封）', () => {
  const counts = st.deferredBatches.map((b) => b.count);
  assert.deepEqual(counts, [15, 10]);
  const d1 = new Date(st.deferredBatches[0].dueAt);
  assert.equal(d1.getDate(), 8, '第 2 批应在次日');
  assert.equal(d1.getHours(), 9, '从发送窗口起点 09:00 开始');
});
t('12 个地址能当天发完，不产生批次', () => {
  const s2 = mk(() => at('2026-12-07T10:00:00'));
  s2.pace = { workdays: [1, 2, 3, 4, 5], sendWindow: '09:00-18:00' };
  const { todayCount, deferredCount } = s2.planDomainBatches(emails(12, 'small.com').map((e) => ({ ...e })));
  assert.equal(todayCount, 12);
  assert.equal(deferredCount, 0);
});
t('公共邮箱（gmail）不参与同公司配额', () => {
  assert.equal(s.isDomainThrottled('x@gmail.com'), false);
  for (let i = 0; i < 30; i++) s.recordDomainSend(`g${i}@gmail.com`);
  assert.equal(s.isDomainThrottled('z@gmail.com'), false);
});
t('同一公司第 16 封才会被配额拦住', () => {
  for (let i = 0; i < 15; i++) s.recordDomainSend(`u${i}@bigcorp.com`);
  assert.equal(s.domainMaxPerWindow, 15);
  assert.equal(s.isDomainThrottled('new@bigcorp.com'), true);
});
t('到期后批次自动放回队列', () => {
  let now = at('2026-12-08T09:00:00'); // 周二 09:00，第 2 批到期
  s.now = () => now;
  const moved = s.flushDueBatchesSync();
  assert.equal(moved, 15);
  assert.equal(s.status().pendingBatchTotal, 10, '第 3 批仍在档里');
  const queued = Object.values(s.queues).reduce((n, q) => n + q.length, 0);
  assert.equal(queued, 33, '18 + 15 已入队');
});
t('第 3 批在第三天到期', () => {
  const rest = s.status().deferredBatches;
  assert.equal(rest.length, 1);
  const d = new Date(rest[0].dueAt);
  assert.equal(d.getDate(), 9);
});
t('批次统计按第 1/2/3 批分开', () => {
  const stats = s.status().batchStats;
  assert.deepEqual(stats.map((b) => b.batch), [0, 1]);
});

for (const d of dirs) rmSync(d, { recursive: true, force: true });
console.log(`\n${pass} 项全部通过`);
