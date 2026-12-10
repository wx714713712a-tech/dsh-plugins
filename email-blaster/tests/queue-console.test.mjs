import assert from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Scheduler } from '../lib/scheduler.js';

const workDir = mkdtempSync(join(tmpdir(), 'eb-queue-'));
const s = new Scheduler({ workDir, accounts: [], sendFn: async () => ({ ok: true }) });
s.accounts = [{ email: 'a@x.com', zone: 'gz', dailyLimit: 100, enabled: true }];
s.queues['a@x.com'] = [{ to: 'b@y.com' }, { to: 'c@y.com' }];
s.cursors['a@x.com'] = 0;

let st = s.status();
assert.equal(st.startedAt, 0, '初始 startedAt 应为 0');
assert.equal(st.stoppedAt, 0, '初始 stoppedAt 应为 0');
assert.equal(st.totalQueued, 2, '队列总数');
assert.equal(st.totalDone, 0, '已发 0');

s.start();
st = s.status();
assert.equal(st.running, true);
assert.ok(st.startedAt > 0, '开始后 startedAt 有值');
assert.equal(st.stoppedAt, 0);

s.pause();
assert.equal(s.status().paused, true);
s.resume();
assert.equal(s.status().paused, false);

s.stop();
st = s.status();
assert.equal(st.running, false);
assert.ok(st.stoppedAt > 0, '停止后 stoppedAt 有值');
assert.equal(st.totalQueued, 2, '停止不清队列');

s.cursors['a@x.com'] = 2;
assert.equal(s.status().totalDone, 2, '游标推进后已发数');

rmSync(workDir, { recursive: true, force: true });
console.log('queue-console tests passed');
