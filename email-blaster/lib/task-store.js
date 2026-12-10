import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// 发送任务：一次「确认发送」= 一个任务。
// 一个任务占用一组发件账号（账号在所有未结束任务之间独占），可以多个任务并行。
export const TASK_STATUS = {
  READY: 'ready',      // 待发（已建好队列，等放行）
  RUNNING: 'running',  // 发送中
  PAUSED: 'paused',    // 已暂停
  STOPPED: 'stopped',  // 已停止（队列作废，记录保留）
  DONE: 'done',        // 已完成
};

export const STATUS_TEXT = {
  ready: '待发',
  running: '发送中',
  paused: '已暂停',
  stopped: '已停止',
  done: '已完成',
};

const EMPTY = { version: 1, tasks: [] };

export class TaskStore {
  constructor(file) {
    this.file = file;
    this.data = EMPTY;
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8'));
      if (raw && Array.isArray(raw.tasks)) this.data = { version: 1, tasks: raw.tasks };
    } catch { this.data = { version: 1, tasks: [] }; }
    return this;
  }

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
  }

  list() {
    return this.data.tasks.slice();
  }

  get(id) {
    return this.data.tasks.find((t) => t.id === id) || null;
  }

  /** 账号是否被「未结束」的任务占用 */
  ownerOf(accountEmail) {
    const email = String(accountEmail || '').toLowerCase();
    const busy = new Set([TASK_STATUS.READY, TASK_STATUS.RUNNING, TASK_STATUS.PAUSED]);
    for (const t of this.data.tasks) {
      if (!busy.has(t.status)) continue;
      if ((t.accounts || []).some((a) => String(a).toLowerCase() === email)) return t;
    }
    return null;
  }

  create(meta) {
    const id = meta.id || ('T' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4));
    const seq = this.data.tasks.filter((t) => String(t.name || '').startsWith('任务 ')).length + 1;
    const task = {
      id,
      name: meta.name || ('任务 ' + seq),
      status: TASK_STATUS.READY,
      createdAt: new Date().toISOString(),
      startedAt: '',
      stoppedAt: '',
      finishedAt: '',
      accounts: (meta.accounts || []).slice(),
      workbookId: meta.workbookId || '',
      workbookName: meta.workbookName || '',
      groups: (meta.groups || []).slice(),
      templateId: meta.templateId || '',
      templateName: meta.templateName || '',
      subject: String(meta.subject || ''),
      bodyPreview: String(meta.bodyPreview || ''),
      macroCount: Number(meta.macroCount) || 0,
      total: Number(meta.total) || 0,
      sent: 0,
      failed: 0,
      skipped: 0,
      note: String(meta.note || ''),
    };
    this.data.tasks.unshift(task);
    this.save();
    return task;
  }

  patch(id, patch) {
    const t = this.get(id);
    if (!t) return null;
    Object.assign(t, patch || {});
    this.save();
    return t;
  }

  remove(id) {
    const before = this.data.tasks.length;
    this.data.tasks = this.data.tasks.filter((t) => t.id !== id);
    if (this.data.tasks.length !== before) { this.save(); return true; }
    return false;
  }

  clearFinished() {
    const keep = this.data.tasks.filter((t) => t.status !== TASK_STATUS.DONE && t.status !== TASK_STATUS.STOPPED);
    const n = this.data.tasks.length - keep.length;
    this.data.tasks = keep;
    if (n) this.save();
    return n;
  }
}
