/**
 * 发送任务模型回归测试：账号独占、任务计数器、暂停/停止在 tick 生效、keepOthers 不冲掉别人的队列
 * 运行：node tests/tasks.test.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TaskStore, TASK_STATUS } from '../lib/task-store.js';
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

const dir = mkdtempSync(join(tmpdir(), 'eb-tasks-'));
const store = new TaskStore(join(dir, 'tasks.json'));
const mkAcc = (n) => ({ email: n, zone: 'gz', dailyLimit: 1000, smtpPort: 465, enabled: true });
const mkSched = (accounts) =>
  new Scheduler({ workDir: dir, sendFn: async () => {}, accounts, minIntervalSec: 0, maxIntervalSec: 0 });

await check('任务创建后可查到，账号被独占', () => {
  const t = store.create({ name: '任务A', accounts: ['a@x.com'], total: 5, workbookName: '同事邮箱', groups: ['吴佳巧'] });
  assert.equal(t.status, TASK_STATUS.READY);
  assert.equal(store.ownerOf('a@x.com').id, t.id);
  assert.equal(store.ownerOf('b@x.com'), null);
});

await check('同账号不能被第二个未结束任务占用，但已完成/停止后可复用', () => {
  const t2 = store.create({ name: '任务B', accounts: ['a@x.com'] });
  assert.equal(store.ownerOf('a@x.com').id, store.list()[0].id);
  store.patch(t2.id, { status: TASK_STATUS.DONE });
  const t3 = store.create({ name: '任务C', accounts: ['a@x.com'] });
  assert.equal(store.ownerOf('a@x.com').id, t3.id);
});

await check('patch / remove / clearFinished', () => {
  const t = store.list().find((x) => x.name === '任务C');
  store.patch(t.id, { status: TASK_STATUS.RUNNING, sent: 3, failed: 1, skipped: 2 });
  const got = store.get(t.id);
  assert.equal(got.status, TASK_STATUS.RUNNING);
  assert.equal(got.sent, 3);
  const doneIds = store.list().filter((x) => x.status === TASK_STATUS.DONE).map((x) => x.id);
  const n = store.clearFinished();
  assert.equal(n, doneIds.length);
  assert.ok(!store.get(doneIds[0]));
  store.remove(t.id);
  assert.equal(store.get(t.id), null);
});

await check('同一文件重建后任务还在（落盘/读回）', () => {
  const t = store.create({ name: '持久化', accounts: ['p@x.com'], total: 1 });
  const reloaded = new TaskStore(join(dir, 'tasks.json'));
  assert.equal(reloaded.get(t.id).name, '持久化');
});

await check('taskStatsOf 按任务累计成功/失败/跳过', () => {
  const s = mkSched([mkAcc('s1@x.com')]);
  s.bumpTask('T1', 'sent', 4);
  s.bumpTask('T1', 'failed', 1);
  s.bumpTask('T1', 'skipped', 2);
  const st = s.taskStatsOf('T1');
  assert.equal(st.sent, 4);
  assert.equal(st.failed, 1);
  assert.equal(st.skipped, 2);
});

await check('暂停的任务不出队，继续后才出队', async () => {
  const accounts = [mkAcc('q1@x.com')];
  const s = mkSched(accounts);
  const recips = [{ email: 'r1@y.com', fullname: 'A' }, { email: 'r2@y.com', fullname: 'B' }];
  await s.buildQueues(recips, {}, accounts, { subjectTemplate: 'hi {{name}}', bodyTemplate: 'body' }, false, { taskId: 'T-PAUSE' });
  s.attachTask('T-PAUSE', ['q1@x.com']);
  s.start();
  s.setTaskState('T-PAUSE', { paused: true, stopped: false });
  s.tickDue({ minIntervalSec: 0, maxIntervalSec: 0, batchSize: 15, batchPauseSec: 0, globalRatePerSec: 100, workdays: [0, 1, 2, 3, 4, 5, 6], sendWindow: '00:00-23:59' });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(s.status().totalDone, 0);
  s.setTaskState('T-PAUSE', { paused: false, stopped: false });
  s.tickDue({ minIntervalSec: 0, maxIntervalSec: 0, batchSize: 15, batchPauseSec: 0, globalRatePerSec: 100, workdays: [0, 1, 2, 3, 4, 5, 6], sendWindow: '00:00-23:59' });
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(s.status().totalDone > 0, '继续后应当开始发');
});

await check('keepOthers：新任务重建不会冲掉别的任务账号的队列', async () => {
  const accounts = [mkAcc('k1@x.com'), mkAcc('k2@x.com')];
  const s = mkSched(accounts);
  const pace = { minIntervalSec: 0, maxIntervalSec: 0, batchSize: 15, batchPauseSec: 0, globalRatePerSec: 100, workdays: [0, 1, 2, 3, 4, 5, 6], sendWindow: '00:00-23:59' };
  await s.buildQueues([{ email: 'first@y.com' }], {}, [accounts[0]], { subjectTemplate: 's', bodyTemplate: 'b' }, false, { taskId: 'K-1' });
  const before = s.queues['k1@x.com'].length;
  assert.equal(before, 1);
  await s.buildQueues([{ email: 'second@y.com' }], {}, [accounts[1]], { subjectTemplate: 's', bodyTemplate: 'b' }, false, { keepOthers: true, taskId: 'K-2' });
  assert.equal(s.queues['k1@x.com'].length, before, 'k1 是 K-1 的账号，队列应原样保留');
  assert.equal(s.queues['k2@x.com'].length, 1);
  assert.equal(s.status().totalQueued, 2);
  s.tickDue(pace);
});

rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) process.exit(1);
