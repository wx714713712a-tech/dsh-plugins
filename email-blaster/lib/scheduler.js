/**
 * email-blaster send scheduler core (S6).
 *
 * Design: one independent queue + pacing per sending account (each account is
 * a virtual sender with its own random delay / batch pause), a shared global
 * rate gate, workday/time-window gating, and durable state for resume.
 *
 * The scheduler is tick-driven: the plugin calls tick() on an interval; each
 * tick finds every account whose next send is due and fires one send per due
 * account (async, tracked in-flight). This keeps multi-account parallelism
 * without holding any single tool call open for hours.
 */
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { composeMacros, assembleEmail, makeNamedPicker, applyNamedMacros } from './macro-engine.js';

/** 找出模板里实际引用了哪些命名宏（用于队列项留痕）。 */
function namedUsed(map, text) {
  if (!map || !text) return [];
  const out = [];
  const re = /%([A-Za-z0-9_\-\u4e00-\u9fa5]{1,64})%/g;
  let m;
  while ((m = re.exec(String(text))) !== null) {
    if (map[m[1]]) out.push(m[1]);
  }
  return [...new Set(out)];
}
import { classifyError, summarizeFailures } from './error-classifier.js';

const STATE_FILE = 'state.json';
const SENT_FILE = 'sent.ndjson';
const FAILED_FILE = 'failed.ndjson';
const COOLDOWN_FILE = 'recipient-cooldown.json';
const CONTACTED_FILE = 'contacted.json';
const BLOCKLIST_FILE = 'blocklist.json';
const BATCH_FILE = 'pending-batches.json';
const DEFAULT_COOLDOWN_HOURS = 24;
// SES 对触发规则的收件服务商暂停发信约 10 分钟（腾讯云官方文档）。
// 同一域名熔断期内不再发信，避免继续硬发触发更重封禁。
const DOMAIN_CIRCUIT_MINUTES = 10;
// 主动式「同公司配额」：同一收件域名 24 小时内最多发 15 封（2026-12 按用户要求从 10 提到 15）。
// 依据 1&1 日志：对单一域名 7 分钟内连发 20+ 封 -> TemporaryBlocked 667 次。
// 超出的部分不在当天硬发，而是自动拆成第 2/3 批排到后续工作日（见 BATCH_FILE）。
const DOMAIN_WINDOW_HOURS = 24;
const DOMAIN_MAX_PER_WINDOW = 15;
// 公共邮箱服务商不是「同一家公司」，不参与同域配额与分批（否则 gmail 会被误限）。
const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.jp', 'yahoo.co.uk', 'ymail.com',
  'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'aol.com', 'icloud.com', 'me.com',
  'qq.com', 'foxmail.com', '163.com', '126.com', 'yeah.net', 'sina.com', 'sina.cn',
  'sohu.com', 'aliyun.com', '139.com', 'gmx.com', 'gmx.de', 'web.de', 'mail.ru',
  'yandex.com', 'yandex.ru', 'protonmail.com', 'proton.me', 'zoho.com', 'gmail.com.cn',
]);

/** Normalize a recipient email for the cooldown key. */
function cooldownKey(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

/** Extract the domain part of an email address (lowercase). */
function emailDomain(raw) {
  const key = cooldownKey(raw);
  const at = key.lastIndexOf('@');
  return at >= 0 ? key.slice(at + 1) : '';
}

/**
 * The "same company" key used for quotas and batching.
 * Public mailbox providers return '' (they are not one company).
 */
function orgKey(raw) {
  const domain = emailDomain(raw);
  if (!domain || FREE_MAIL_DOMAINS.has(domain)) return '';
  return domain;
}

export class Scheduler {
  /**
   * @param {object} opts
   *  - workDir: durable state directory
   *  - sendFn: async (item, account) => Promise<void>
   *  - now: () => number  (injectable clock, default Date.now)
   */
  constructor(opts) {
    this.workDir = opts.workDir;
    this.sendFn = opts.sendFn;
    this.now = opts.now || Date.now;
    this.accounts = [];           // [{email, zone, dailyLimit, enabled}]
    this.queues = {};             // email -> [item,...]
    this.cursors = {};            // email -> index of next item
    this.lastSentAt = {};         // email -> ts
    this.nextDelays = {};         // email -> ms
    this.inFlight = new Set();    // emails currently sending
    this.running = false;
    this.paused = false;
    this.startedAt = 0;           // 本轮开始放行的时间
    this.stoppedAt = 0;           // 最近一次停止的时间
    // 多任务：账号 → 任务 id。被暂停/停止的任务，其账号本轮不发。
    this.taskOfAccount = {};
    this.pausedTasks = new Set();
    this.haltedTasks = new Set();
    this.taskCounters = {};       // taskId -> { sent, failed, skipped }
    this.sentTotal = 0;
    this.failedTotal = 0;
    // 同一收件人冷却：email(lowercase) -> 上次成功发送时间戳(ms)
    this.recipientCooldown = {};
    this.cooldownHours = opts.cooldownHours || DEFAULT_COOLDOWN_HOURS;
    this.cooldownSkipped = 0;     // 本次运行中被冷却门禁跳过的封数
    // 跨批次「永不重复联系」台账：email -> 首次成功发送时间戳(ms)。
    // repeatPolicy='forever' 时，曾成功发过的地址无论隔多久都不再发（对应 1&1 的 discrepeat.dat）。
    this.contacted = {};
    this.contactedDirty = false;
    this.repeatPolicy = opts.repeatPolicy === 'forever' ? 'forever' : 'cooldown';
    this.contactedSkipped = 0;    // 被「曾联系过」门禁跳过的封数
    // 发送前垃圾词自检：spamChecker(mail) -> {level,score,advice}；block 级不发。
    this.spamChecker = typeof opts.spamChecker === 'function' ? opts.spamChecker : null;
    this.spamBlocked = 0;
    this.domainCircuitSkipped = 0; // 本次运行中被域名熔断跳过的封数
    this.blocklistSkipped = 0;
    // 错误分类：账号健康状态。halted 账号不再发；slowed 账号间隔加倍。
    this.accountHealth = {};      // email -> { halted:boolean, category, advice, since }
    this.errorCounts = {};        // category -> count
    this.errorLog = [];           // 最近 N 条分类后的失败
    // 域名级熔断：domain -> 熔断到期时间戳(ms)。SES TemporaryBlocked 后暂停该域名。
    this.domainCircuit = {};
    this.domainCircuitMinutes = opts.domainCircuitMinutes || DOMAIN_CIRCUIT_MINUTES;
    // 永久黑名单：收件地址被 SES 判为黑名单/无效/域名拼错后不再发送。
    this.blocklist = {};          // email(lowercase) -> { reason, sesCode, at }
    // 主动式「同公司配额」（预防而非事后熔断）：同一收件域名在窗口内最多发 N 封。
    // 1&1 日志证明：对单一域名短时间连发 20+ 封会直接触发 SES TemporaryBlocked。
    this.domainSends = {};        // orgKey -> [ts,...]
    this.domainWindowHours = opts.domainWindowHours || DOMAIN_WINDOW_HOURS;
    this.domainMaxPerWindow = opts.domainMaxPerWindow || DOMAIN_MAX_PER_WINDOW;
    this.domainDeferred = 0;      // 本次运行中因域名限速被推迟的次数（每次 tick 命中都计）
    // 分批：超额的同公司地址不硬发，排到后续工作日的批次里（持久化到 BATCH_FILE）。
    this.deferredBatches = [];    // [{ dueAt, item }]
    this.batchesFlushed = 0;      // 本次运行中从批次档里放回队列的封数
    this.lastBatchCheck = 0;
    this.pace = opts.pace || {};  // workdays / sendWindow，用于计算批次到期时间
  }

  // ===== 多任务：账号归属 + 任务是发/停 + 每任务计数 =====
  attachTask(taskId, accountEmails) {
    for (const e of accountEmails || []) this.taskOfAccount[String(e)] = taskId;
  }

  setTaskState(taskId, state) {
    if (!taskId) return;
    if (state.paused) this.pausedTasks.add(taskId); else this.pausedTasks.delete(taskId);
    if (state.stopped) this.haltedTasks.add(taskId); else this.haltedTasks.delete(taskId);
  }

  bumpTask(taskId, kind, n = 1) {
    if (!taskId) return;
    const c = this.taskCounters[taskId] || (this.taskCounters[taskId] = { sent: 0, failed: 0, skipped: 0 });
    c[kind] = (c[kind] || 0) + n;
  }

  taskStatsOf(taskId) {
    return this.taskCounters[taskId] || { sent: 0, failed: 0, skipped: 0 };
  }

  status() {
    const perAccount = this.accounts.map((a) => ({
      email: a.email,
      zone: a.zone,
      queued: (this.queues[a.email] || []).length,
      done: Math.min(this.cursors[a.email] ?? 0, (this.queues[a.email] || []).length),
      lastSentAt: this.lastSentAt[a.email] || null,
    }));
    const totalQueued = this.accounts.reduce((n, a) => n + (this.queues[a.email] || []).length, 0);
    const totalDone = this.accounts.reduce((n, a) => n + Math.min(this.cursors[a.email] ?? 0, (this.queues[a.email] || []).length), 0);
    // 冷却门禁生效后，跳过项也算作“不再待发”，从剩余里扣掉
    const effectiveRemaining = Math.max(0, totalQueued - totalDone - (this.cooldownSkipped || 0) - (this.domainCircuitSkipped || 0) - (this.blocklistSkipped || 0) - (this.contactedSkipped || 0) - (this.spamBlocked || 0));
    return {
      running: this.running,
      paused: this.paused,
      startedAt: this.startedAt || 0,
      stoppedAt: this.stoppedAt || 0,
      perAccount,
      totalQueued,
      totalDone,
      sentTotal: this.sentTotal,
      failedTotal: this.failedTotal,
      cooldownSkipped: this.cooldownSkipped || 0,
      domainCircuitSkipped: this.domainCircuitSkipped || 0,
      blocklistSkipped: this.blocklistSkipped || 0,
      blocklistSize: Object.keys(this.blocklist).length,
      repeatPolicy: this.repeatPolicy,
      contactedTotal: Object.keys(this.contacted).length,
      contactedSkipped: this.contactedSkipped || 0,
      spamBlocked: this.spamBlocked || 0,
      activeDomainCircuits: Object.entries(this.domainCircuit)
        .filter(([, until]) => until > this.now())
        .map(([domain, until]) => ({ domain, until, minutesLeft: Math.ceil((until - this.now()) / 60000) })),
      // 主动式域名限速：当前窗口内已达上限的域名
      domainThrottled: Object.entries(this.domainSends)
        .filter(([, list]) => list.filter((ts) => this.now() - ts < this.domainWindowHours * 3600000).length >= this.domainMaxPerWindow)
        .map(([domain]) => domain),
      domainMaxPerWindow: this.domainMaxPerWindow,
      domainWindowHours: this.domainWindowHours,
      // 分批：还在档里等后续工作日发的那部分（按到期日聚合）
      deferredBatches: this.summarizeBatches(),
      pendingBatchTotal: (this.deferredBatches || []).length,
      // 按批次统计已发/待发（同一家公司的第 1/2/3 批分别看效果）
      batchStats: (() => {
        const m = {};
        for (const a of this.accounts) {
          const q = this.queues[a.email] || [];
          const cur = this.cursors[a.email] ?? 0;
          q.forEach((it, i) => {
            const b = it.batch ?? 0;
            const e = m[b] || (m[b] = { batch: b, queued: 0, sent: 0 });
            e.queued += 1;
            if (i < cur) e.sent += 1;
          });
        }
        return Object.values(m).sort((x, y) => x.batch - y.batch);
      })(),
      remaining: effectiveRemaining,
      accountHealth: Object.entries(this.accountHealth).filter(([, h]) => h.halted).map(([email, h]) => ({ email, ...h })),
      errorSummary: summarizeFailures(this.errorLog),
    };
  }

  /**
   * 同公司分批规划：同一收件域名 24h 内最多 domainMaxPerWindow 封，
   * 超出的按 10 封一批排到后续工作日（dueAt = 那天的发送窗口起点）。
   * 公共邮箱域名不参与（它们不构成“一家公司”）。
   */
  splitDomainBatches(items) {
    const cap = Math.max(1, this.domainMaxPerWindow);
    const counters = new Map();
    const today = [];
    const deferred = [];
    for (const item of items) {
      const key = orgKey(item.to);
      if (!key) {
        today.push(item);
        continue;
      }
      const n = counters.get(key) || 0;
      counters.set(key, n + 1);
      const batch = Math.floor(n / cap);
      item.batch = batch;
      if (batch === 0) {
        today.push(item);
      } else {
        deferred.push({ dueAt: this.windowStartForWorkday(batch), item, org: key });
      }
    }
    return { today, deferred };
  }

  /** 第 offset 个工作日（跳过周末）的发送窗口起点时间戳。offset=0 表示今天。 */
  windowStartForWorkday(offset) {
    const workdays = this.pace?.workdays?.length ? this.pace.workdays : [1, 2, 3, 4, 5];
    const [sh] = String(this.pace?.sendWindow || '09:00-18:00').split('-');
    const [hh, mm] = String(sh || '09:00').split(':').map((v) => Number(v) || 0);
    const d = new Date(this.now());
    let added = 0;
    let guard = 0;
    while (added < offset && guard < 400) {
      d.setDate(d.getDate() + 1);
      if (workdays.includes(d.getDay())) added += 1;
      guard += 1;
    }
    d.setHours(hh, mm, 0, 0);
    return d.getTime();
  }

  /** 按到期日聚合待发批次，给 status 用。 */
  summarizeBatches() {
    const map = new Map();
    for (const b of this.deferredBatches || []) {
      const key = b.dueAt;
      const cur = map.get(key) || { dueAt: key, count: 0, orgs: new Set() };
      cur.count += 1;
      if (b.org) cur.orgs.add(b.org);
      map.set(key, cur);
    }
    return [...map.values()]
      .sort((a, b) => a.dueAt - b.dueAt)
      .map((b) => ({ dueAt: b.dueAt, count: b.count, orgs: [...b.orgs] }));
  }

  /** 把到期批次放回各账号队列（账号挑当前剩余最少的，保持均衡）。 */
  flushDueBatchesSync() {
    if (!this.deferredBatches?.length) return 0;
    const now = this.now();
    const due = this.deferredBatches.filter((b) => b.dueAt <= now);
    if (!due.length) return 0;
    const active = this.accounts || [];
    if (!active.length) return 0;
    this.deferredBatches = this.deferredBatches.filter((b) => b.dueAt > now);
    for (const b of due) {
      let best = active[0];
      let bestLeft = Infinity;
      for (const a of active) {
        const q = this.queues[a.email] || [];
        const left = q.length - (this.cursors[a.email] ?? 0);
        if (left < bestLeft) { bestLeft = left; best = a; }
      }
      const it = b.item;
      it.account = best.email;
      it.zone = best.zone;
      it.status = 'pending';
      (this.queues[best.email] || (this.queues[best.email] = [])).push(it);
    }
    this.batchesFlushed += due.length;
    this.save().catch(() => {});
    this.saveDeferredBatches().catch(() => {});
    return due.length;
  }

  async loadDeferredBatches() {
    try {
      const parsed = JSON.parse(readFileSync(join(this.workDir, BATCH_FILE), 'utf8'));
      if (Array.isArray(parsed)) this.deferredBatches = parsed;
    } catch {
      // 无文件/损坏 -> 空档
    }
  }

  async saveDeferredBatches() {
    await mkdir(this.workDir, { recursive: true });
    await writeFile(join(this.workDir, BATCH_FILE), JSON.stringify(this.deferredBatches || []), 'utf8');
  }

  /** 把所有收件人按同公司配额拆成“今天发”与“后续批次”，返回两者数量。 */
  planDomainBatches(items) {
    const { today, deferred } = this.splitDomainBatches(items);
    return { todayCount: today.length, deferredCount: deferred.length, today, deferred };
  }

  /**
   * Build (or rebuild) the per-account send queues.
   * @param {Array} recipients normalized recipient rows
   * @param {Record<string,string[]>} slotPool macro pool
   * @param {Array} accounts configured accounts
   * @param {object} options subject/body/signature templates
   * @param {boolean} append - keep existing queue (resume) vs rebuild
   */
  async buildQueues(recipients, slotPool, accounts, options, append = false, buildOpts = {}) {
    const keepOthers = !!buildOpts.keepOthers;   // 多任务：只重建这些账号的队列，其它任务的账号队列原样保留
    const taskId = String(buildOpts.taskId || '');
    const active = accounts.filter((a) => a.enabled !== false);
    if (active.length === 0) throw new Error('没有可用的发信账号');
    const activeEmails = new Set(active.map((a) => a.email));
    if (keepOthers) {
      const others = this.accounts.filter((a) => !activeEmails.has(a.email));
      this.accounts = [...others, ...active.map((a) => ({ ...a }))];
    } else {
      this.accounts = active.map((a) => ({ ...a }));
    }
    const items = [];
    for (let i = 0; i < recipients.length; i++) {
      const vrow = recipients[i];
      // 变量别名：模板里写 {{name}} 或 {{fullname}} 都应生效（Excel 导入的行只有 fullname）；
      // row.extra 是表里除固定字段外的列（网址/职位/层级…），模板可直接 {{原列名}} 引用。
      const vars = {
        ...(vrow.extra || {}),
        ...vrow,
        name: String(vrow.name ?? vrow.fullname ?? '').trim(),
        fullname: String(vrow.fullname ?? vrow.name ?? '').trim(),
      };
      const macros = composeMacros(slotPool);
      const { subject, html, text } = assembleEmail(macros, vars, options);
      const usedNamed = namedUsed(options.namedMacros, `${options.subjectTemplate || ''}\n${options.bodyTemplate || ''}`);
      items.push({
        seq: i + 1,
        to: vars.email,
        vars,
        macros,
        account: null,
        zone: null,
        taskId,
        named: usedNamed,
        subject,
        html,
        text,
        status: 'pending',
      });
    }
    // 同公司配额：超过 10 封/24h 的地址拆分到后续工作日批次
    const { today, deferred } = this.splitDomainBatches(items);
    const queues = {};
    for (const a of active) queues[a.email] = [];
    today.forEach((it, idx) => {
      const account = active[idx % active.length];
      it.account = account.email;
      it.zone = account.zone;
      queues[account.email].push(it);
    });
    if (append && this.queues && Object.keys(this.queues).length) {
      // 续发追加：保留已有队列与 cursors，只把新收件人排到各账号队列尾部。
      // 已发送进度（cursor）原样保留，绝不重发已发送的邮件。
      for (const a of active) {
        const prev = this.queues[a.email] || [];
        const cur = queues[a.email] || [];
        this.queues[a.email] = [...prev, ...cur];
      }
      this.deferredBatches = [...(this.deferredBatches || []), ...deferred];
    } else if (keepOthers) {
      // 多任务：只替换本任务账号的队列，其它任务保持不动
      const next = { ...this.queues };
      for (const a of active) next[a.email] = queues[a.email];
      for (const a of this.accounts) if (!next[a.email]) next[a.email] = [];
      this.queues = next;
      this.deferredBatches = [...(this.deferredBatches || []), ...deferred];
      for (const a of active) {
        this.cursors[a.email] = 0;
        this.lastSentAt[a.email] = 0;
        this.nextDelays[a.email] = 0;
      }
    } else {
      this.queues = queues;
      this.deferredBatches = deferred;
      this.cursors = {};
      for (const a of active) this.cursors[a.email] = 0;
      this.lastSentAt = {};
      this.nextDelays = {};
      this.sentTotal = 0;
      this.failedTotal = 0;
      this.cooldownSkipped = 0;
      this.domainCircuitSkipped = 0;
      this.blocklistSkipped = 0;
      this.contactedSkipped = 0;
      this.spamBlocked = 0;
      this.domainSends = {};
      this.domainDeferred = 0;
    }
    await mkdir(this.workDir, { recursive: true });
    await this.save();
    await this.saveDeferredBatches();
    return this.status();
  }

  /**
   * Build the per-account send queues for curated (per-recipient custom) emails.
   * Each entry: { email, fullname, company, country, subject, bodyText, bodyHtml? }
   * @param {Array<object>} emails curated emails
   * @param {Array} accounts configured accounts
   */
  async buildQueuesCurated(emails, accounts, options = {}) {
    const active = accounts.filter((a) => a.enabled !== false);
    if (active.length === 0) throw new Error('没有可用的发信账号');
    this.accounts = active.map((a) => ({ ...a }));
    const items = [];
    for (let i = 0; i < emails.length; i++) {
      const e = emails[i];
      const pick = options.namedMacros ? makeNamedPicker(options.namedMacros) : null;
      const nn = (t) => (pick ? applyNamedMacros(t, pick) : t);
      items.push({
        seq: i + 1,
        to: String(e.email || '').trim().toLowerCase(),
        vars: { fullname: e.fullname || '', company: e.company || '', country: e.country || '' },
        macros: {},
        account: null,
        zone: null,
        subject: nn(e.subject || ''),
        html: nn(e.bodyHtml || ''),
        text: nn(e.bodyText || ''),
        status: 'pending',
        curated: true,
      });
    }
    const { today, deferred } = this.splitDomainBatches(items);
    const queues = {};
    for (const a of active) queues[a.email] = [];
    today.forEach((it, idx) => {
      const account = active[idx % active.length];
      it.account = account.email;
      it.zone = account.zone;
      queues[account.email].push(it);
    });
    this.queues = queues;
    this.deferredBatches = deferred;
    this.cursors = {};
    for (const a of active) this.cursors[a.email] = 0;
    this.lastSentAt = {};
    this.nextDelays = {};
    this.sentTotal = 0;
    this.failedTotal = 0;
    this.cooldownSkipped = 0;
    this.domainCircuitSkipped = 0;
    this.blocklistSkipped = 0;
    this.domainSends = {};
    this.domainDeferred = 0;
    await mkdir(this.workDir, { recursive: true });
    await this.save();
    await this.saveDeferredBatches();
    return this.status();
  }

  /**
   * Load the durable recipient-cooldown map (24h suppression). Called once at
   * plugin activation alongside load(). Kept separate so an old state.json
   * without the map still works.
   */
  loadCooldown() {
    try {
      const parsed = JSON.parse(readFileSync(join(this.workDir, COOLDOWN_FILE), 'utf8'));
      if (parsed && typeof parsed === 'object') this.recipientCooldown = parsed;
    } catch {
      // no file / corrupt -> empty map
    }
  }

  /** Persist the cooldown map atomically enough for our tick cadence. */
  async saveCooldown() {
    await mkdir(this.workDir, { recursive: true });
    await writeFile(join(this.workDir, COOLDOWN_FILE), JSON.stringify(this.recipientCooldown, null, 2), 'utf8');
  }

  /** Load the permanent blocklist (SES blacklist / invalid / typo domains). */
  loadBlocklist() {
    try {
      const parsed = JSON.parse(readFileSync(join(this.workDir, BLOCKLIST_FILE), 'utf8'));
      if (parsed && typeof parsed === 'object') this.blocklist = parsed;
    } catch {
      // no file / corrupt -> empty
    }
  }

  /** Persist the blocklist. */
  async saveBlocklist() {
    await mkdir(this.workDir, { recursive: true });
    await writeFile(join(this.workDir, BLOCKLIST_FILE), JSON.stringify(this.blocklist, null, 2), 'utf8');
  }

  /**
   * 载入「跨批次永不重复联系」台账。
   * 优先读 contacted.json；没有该文件时从 sent.ndjson 回填（老用户升级即有历史）。
   */
  loadContacted() {
    const contactedPath = join(this.workDir, CONTACTED_FILE);
    try {
      const parsed = JSON.parse(readFileSync(contactedPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        this.contacted = parsed;
        return Object.keys(parsed).length;
      }
    } catch {
      // 文件不存在或损坏 -> 走回填
    }
    const sentPath = join(this.workDir, SENT_FILE);
    try {
      const size = readFileSync(sentPath).length;
      if (size > 40 * 1024 * 1024) return 0; // 太大不阻塞启动，等后续正常累积
      const lines = readFileSync(sentPath, 'utf8').split('\n');
      let n = 0;
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const rec = JSON.parse(line);
          const key = cooldownKey(rec.to);
          if (!key) continue;
          const at = Number(rec.sentAt) || this.now();
          if (!this.contacted[key] || at < this.contacted[key]) this.contacted[key] = at;
          n += 1;
        } catch { /* 跳过坏行 */ }
      }
      return n;
    } catch {
      return 0;
    }
  }

  /** 持久化联系台账（按需调用，避免每封都全量写盘）。 */
  async saveContacted() {
    await mkdir(this.workDir, { recursive: true });
    await writeFile(join(this.workDir, CONTACTED_FILE), JSON.stringify(this.contacted, null, 2), 'utf8');
  }

  /** True when this address was ever successfully emailed (only matters for repeatPolicy=forever). */
  isAlreadyContacted(to) {
    const key = cooldownKey(to);
    return Boolean(key && this.contacted[key]);
  }

  /** Record a successful contact in the permanent ledger. */
  recordContacted(to) {
    const key = cooldownKey(to);
    if (!key) return;
    if (!this.contacted[key]) {
      this.contacted[key] = this.now();
      this.contactedDirty = true;
    }
  }

  /**
   * 发送前垃圾词自检（每封只算一次，结果缓存在 item 上）。
   * 返回 null 表示未启用检查。
   */
  spamOf(item) {
    if (!this.spamChecker) return null;
    if (!this.spamCache) this.spamCache = new WeakMap();
    if (!this.spamCache.has(item)) {
      let result;
      try {
        result = this.spamChecker({ subject: item.subject, text: item.text, html: item.html });
      } catch (err) {
        result = { level: 'pass', score: 0, advice: '自检异常（已放行）: ' + (err?.message || err), hits: [] };
      }
      this.spamCache.set(item, result);
    }
    return this.spamCache.get(item);
  }

  /** True when this address was permanently blocked by a prior SES rejection. */
  isBlocked(to) {
    const key = cooldownKey(to);
    return Boolean(key && this.blocklist[key]);
  }

  /** Permanently block one address after an SES skip_recipient classification. */
  blockAddress(to, cls = {}) {
    const key = cooldownKey(to);
    if (!key) return null;
    this.blocklist[key] = {
      reason: cls.advice || cls.category || 'rejected',
      sesCode: cls.sesCode || null,
      at: this.now(),
    };
    return key;
  }

  /** Unblock one address or all (operator escape hatch). */
  unblock(to) {
    if (to) { delete this.blocklist[cooldownKey(to)]; return 1; }
    const n = Object.keys(this.blocklist).length;
    this.blocklist = {};
    return n;
  }

  /**
   * True when this recipient was successfully emailed within cooldownHours.
   * Uses the configured window (default 24h), so "1 email per recipient per 24h".
   */
  isRecipientCoolingDown(to) {
    const key = cooldownKey(to);
    if (!key) return false;
    const last = this.recipientCooldown[key];
    if (!last) return false;
    return (this.now() - last) < (this.cooldownHours * 3600 * 1000);
  }

  /** True when this recipient's domain is in an active SES circuit-break. */
  isDomainCircuitOpen(to) {
    const domain = emailDomain(to);
    if (!domain) return false;
    const until = this.domainCircuit[domain];
    if (!until) return false;
    if (until <= this.now()) { delete this.domainCircuit[domain]; return false; }
    return true;
  }

  /** Open (or extend) a domain circuit-break after a TemporaryBlocked. */
  tripDomainCircuit(to) {
    const domain = emailDomain(to);
    if (!domain) return null;
    this.domainCircuit[domain] = this.now() + this.domainCircuitMinutes * 60000;
    return domain;
  }

  /**
   * Proactive per-recipient-domain throttle. Returns true when this address
   * must wait because its domain already got domainMaxPerWindow sends inside
   * the rolling window. Prevents the 1&1 failure mode (bursting 20+ mails at
   * one domain until SES returns TemporaryBlocked).
   */
  isDomainThrottled(to) {
    const domain = orgKey(to);
    if (!domain) return false; // 公共邮箱不参与同公司配额
    const windowMs = this.domainWindowHours * 3600000;
    const list = (this.domainSends[domain] || []).filter((ts) => this.now() - ts < windowMs);
    this.domainSends[domain] = list;
    return list.length >= this.domainMaxPerWindow;
  }

  /** Record one send against a recipient domain (feeds the throttle window). */
  recordDomainSend(to) {
    const domain = orgKey(to);
    if (!domain) return;
    (this.domainSends[domain] || (this.domainSends[domain] = [])).push(this.now());
  }

  /** Apply an error classification's action to an account. */
  _applyErrorAction(email, cls) {
    const h = this.accountHealth[email] || (this.accountHealth[email] = {});
    if (cls.action === 'halt_account') {
      h.halted = true;
      h.category = cls.category;
      h.advice = cls.advice;
      h.since = this.now();
    } else if (cls.action === 'slow_down') {
      h.slowed = true;
      h.category = cls.category;
      h.advice = cls.advice;
      h.since = h.since || this.now();
    }
    // pause_batch / skip_recipient / retry / check_config / none:
    // 记录建议即可，动作由调用方按 advice 处理。
  }

  /** Manually resume a halted/slowed account after the issue is fixed. */
  resumeAccount(email) {
    const h = this.accountHealth[email];
    if (!h) return false;
    delete this.accountHealth[email];
    return true;
  }

  async save() {
    const state = {
      accounts: this.accounts,
      queues: this.queues,
      cursors: this.cursors,
      lastSentAt: this.lastSentAt,
      nextDelays: this.nextDelays,
      sentTotal: this.sentTotal,
      failedTotal: this.failedTotal,
      accountHealth: this.accountHealth,
      errorCounts: this.errorCounts,
      domainCircuit: this.domainCircuit,
      updatedAt: new Date(this.now()).toISOString(),
    };
    await mkdir(this.workDir, { recursive: true });
    await writeFile(join(this.workDir, STATE_FILE), JSON.stringify(state, null, 2), 'utf8');
    // 联系台账随 state.json 同频落盘，避免每封单独写大文件
    if (this.contactedDirty) {
      await writeFile(join(this.workDir, CONTACTED_FILE), JSON.stringify(this.contacted), 'utf8');
      this.contactedDirty = false;
    }
  }

  /**
   * Restore durable state (queues + cursors + counts) from disk.
   * After load(), the scheduler is fully resumable without re-passing
   * recipients/slotPool 后，队列即完整保存，无需重新传入。
   * @returns {boolean} true when a prior state was restored
   */
  async load() {
    try {
      const state = JSON.parse(await readFile(join(this.workDir, STATE_FILE), 'utf8'));
      this.accounts = state.accounts || [];
      this.queues = state.queues || {};
      this.cursors = state.cursors || {};
      this.lastSentAt = state.lastSentAt || {};
      this.nextDelays = state.nextDelays || {};
      this.sentTotal = state.sentTotal || 0;
      this.failedTotal = state.failedTotal || 0;
      this.accountHealth = state.accountHealth || {};
      this.errorCounts = state.errorCounts || {};
      this.domainCircuit = state.domainCircuit || {};
      this.loadCooldown();
      this.loadContacted();
      this.loadBlocklist();
      // 分批档单独存文件（可能很大），随队列一起恢复
      await this.loadDeferredBatches();
      return true;
    } catch {
      return false;
    }
  }

  start() {
    this.running = true;
    this.paused = false;
    this.startedAt = this.now();
    this.stoppedAt = 0;
  }

  pause() {
    this.paused = true;
  }

  resume() {
    this.paused = false;
    if (!this.startedAt) this.startedAt = this.now();
  }

  stop() {
    this.running = false;
    this.paused = false;
    this.stoppedAt = this.now();
  }

  /** Due check per account: window + pacing elapsed. */
  isDue(account, pace, globalRate) {
    const email = account.email;
    const cursor = this.cursors[email] ?? 0;
    const queue = this.queues[email] || [];
    if (cursor >= queue.length) return false;
    const last = this.lastSentAt[email] || 0;
    const delay = this.nextDelays[email] ?? 0;
    if (this.now() - last < delay) return false;
    if (globalRate && globalRate.limit > 0) {
      const recent = globalRate.recent();
      if (recent >= globalRate.limit) return false;
    }
    return this.inWindow(pace);
  }

  inWindow(pace) {
    const d = new Date(this.now());
    const workdays = pace.workdays || [1, 2, 3, 4, 5];
    if (!workdays.includes(d.getDay())) return false;
    if (pace.sendWindow) {
      const [start, end] = String(pace.sendWindow).split('-').map((s) => s.trim());
      const mins = d.getHours() * 60 + d.getMinutes();
      const [sh, sm] = (start || '09:00').split(':').map(Number);
      const [eh, em] = (end || '18:00').split(':').map(Number);
      const sMin = sh * 60 + sm;
      const eMin = eh * 60 + em;
      if (mins < sMin || mins > eMin) return false;
    }
    return true;
  }

  /**
   * Fire one send for every account that is due. Called by the plugin's tick.
   * Non-blocking: each send runs async; per-account serialization is enforced
   * by lastSentAt/nextDelays (a send marks the account busy until the delay
   * elapses, so the next tick cannot double-fire the same account).
   */
  tickDue(pace, hook = {}) {
    if (!this.running || this.paused) return [];
    this.pace = pace || this.pace;
    // 到期的后续批次（同公司第 2/3 批）自动放回队列，最多每 60 秒检查一次
    if (this.deferredBatches?.length && this.now() - (this.lastBatchCheck || 0) > 60000) {
      this.lastBatchCheck = this.now();
      this.flushDueBatchesSync();
    }
    const fired = [];
    for (const account of this.accounts) {
      const email = account.email;
      if (this.inFlight.has(email)) continue;
      // 多任务：该账号所属任务被暂停/停止时不发（其它任务的账号照常）
      const taskId = this.taskOfAccount[email];
      if (taskId && (this.pausedTasks.has(taskId) || this.haltedTasks.has(taskId))) continue;
      // 错误分类：被判定需停用的账号不再发信（需 resumeAccount 手动恢复）
      if (this.accountHealth[email]?.halted) continue;
      if (!this.isDue(account, pace, hook.globalRate)) continue;
      // skip if account hit its daily limit (S7: quota tracked outside)
      if (hook.quotaAt && hook.quotaAt(email) >= (account.dailyLimit || Infinity)) continue;
      const queue = this.queues[email] || [];
      // 24h 同一收件人门禁：跳过处于冷却中的收件人（cursor 前进、不发送）。
      // 这样既不会重复骚扰同一客户，也不会卡住队列。
      let cursor = this.cursors[email] ?? 0;
      let throttled = false;
      while (cursor < queue.length) {
        const candidate = queue[cursor];
        if (this.isBlocked(candidate.to)) {
          const skipped = candidate;
          skipped.status = 'blocklist-skipped';
          skipped.skipReason = `收件地址在永久黑名单（${this.blocklist[cooldownKey(candidate.to)]?.sesCode || 'SES 拒收'}）`;
          this.blocklistSkipped += 1;
          this.bumpTask(candidate.taskId, 'skipped');
          cursor += 1;
          appendFileSync(join(this.workDir, FAILED_FILE),
            JSON.stringify({ ...skipped, skippedAt: this.now(), reason: skipped.skipReason }) + '\n', 'utf8');
          continue;
        }
        if (this.repeatPolicy === 'forever' && this.isAlreadyContacted(candidate.to)) {
          const skipped = candidate;
          skipped.status = 'already-contacted';
          skipped.skipReason = `该地址历史上已成功联系过（首次 ${new Date(this.contacted[cooldownKey(candidate.to)]).toISOString().slice(0, 10)}），跨批次不重复发送`;
          this.contactedSkipped += 1;
          this.bumpTask(candidate.taskId, 'skipped');
          cursor += 1;
          appendFileSync(join(this.workDir, FAILED_FILE),
            JSON.stringify({ ...skipped, skippedAt: this.now(), reason: skipped.skipReason }) + '\n', 'utf8');
          continue;
        }
        // 发送前垃圾词自检：block 级整封不发（发出去撤不回）。
        const spam = this.spamOf(candidate);
        if (spam && spam.level === 'block') {
          const skipped = candidate;
          skipped.status = 'spam-blocked';
          skipped.skipReason = `发送前自检拦截：${spam.advice}`;
          this.spamBlocked += 1;
          this.bumpTask(candidate.taskId, 'skipped');
          cursor += 1;
          appendFileSync(join(this.workDir, FAILED_FILE),
            JSON.stringify({ ...skipped, skippedAt: this.now(), reason: skipped.skipReason, spamScore: spam.score, spamHits: spam.hits }) + '\n', 'utf8');
          continue;
        }
        if (this.isRecipientCoolingDown(candidate.to)) {
          const skipped = candidate;
          skipped.status = 'cooldown-skipped';
          skipped.skipReason = `同一收件人 ${this.cooldownHours}h 内已发送`;
          this.cooldownSkipped += 1;
          this.bumpTask(candidate.taskId, 'skipped');
          cursor += 1;
          appendFileSync(join(this.workDir, FAILED_FILE),
            JSON.stringify({ ...skipped, skippedAt: this.now(), reason: skipped.skipReason }) + '\n', 'utf8');
          continue;
        }
        if (this.isDomainCircuitOpen(candidate.to)) {
          const skipped = candidate;
          skipped.status = 'domain-circuit-skipped';
          skipped.skipReason = `收件域名触发 SES 熔断，暂停 ${this.domainCircuitMinutes} 分钟`;
          this.domainCircuitSkipped += 1;
          this.bumpTask(candidate.taskId, 'skipped');
          cursor += 1;
          appendFileSync(join(this.workDir, FAILED_FILE),
            JSON.stringify({ ...skipped, skippedAt: this.now(), reason: skipped.skipReason }) + '\n', 'utf8');
          continue;
        }
        // 主动式域名限速：该域名窗口内已发满，本账号本轮先不发，保持 cursor 不动
        // （只是推迟，不丢信，也不会被认为已发送）。
        if (this.isDomainThrottled(candidate.to)) {
          this.domainDeferred += 1;
          throttled = true;
          break;
        }
        break;
      }
      this.cursors[email] = cursor;
      if (throttled) continue;
      const item = queue[cursor];
      if (!item) continue;
      // 乐观占位：立刻登记冷却，防止同一收件人在其它账号队列里被并发发出。
      const key = cooldownKey(item.to);
      if (key) this.recipientCooldown[key] = this.now();
      this.recordDomainSend(item.to);
      this.inFlight.add(email);
      this.lastSentAt[email] = this.now();
      // schedule next delay for this account
      const lo = Math.round((pace.minIntervalSec || 0) * 1000);
      const hi = Math.round((pace.maxIntervalSec || 0) * 1000);
      // batch pause: every batchSize sends, add batchPauseSec on top
      const batchNo = Math.floor(cursor / Math.max(1, pace.batchSize || 15));
      let delay = lo + Math.floor(Math.random() * Math.max(1, hi - lo));
      if (batchNo > 0 && (cursor % Math.max(1, pace.batchSize || 15)) === 0 && pace.batchPauseSec) {
        delay += Math.round(pace.batchPauseSec * 1000);
      }
      // slow_down 动作：被限流过的账号间隔加倍
      if (this.accountHealth[email]?.slowed) delay *= 2;
      this.nextDelays[email] = delay;
      fired.push(this._fire(email, item, pace, hook));
    }
    return fired;
  }

  async _fire(email, item, pace, hook) {
    try {
      await this.sendFn(item, this.accounts.find((a) => a.email === email));
      item.status = 'sent';
      this.sentTotal += 1;
      this.bumpTask(item.taskId, 'sent');
      await appendFile(join(this.workDir, SENT_FILE), JSON.stringify({ ...item, sentAt: this.now() }) + '\n', 'utf8');
      // 确认成功：刷新冷却时间戳并落盘（乐观占位，tick 里已写，这里持久化）
      const key = cooldownKey(item.to);
      if (key) {
        this.recipientCooldown[key] = this.now();
        this.recordContacted(item.to);
        await this.saveCooldown();
      }
      hook.onSent?.(email, item);
    } catch (err) {
      item.status = 'failed';
      item.error = String(err?.message || err);
      this.failedTotal += 1;
      this.bumpTask(item.taskId, 'failed');
      // 错误分类 + 动作（1&1 emailmessage.cfg 机制）
      const cls = classifyError(item.error);
      item.errorCategory = cls.category;
      item.errorAction = cls.action;
      item.errorAdvice = cls.advice;
      this.errorCounts[cls.category] = (this.errorCounts[cls.category] || 0) + 1;
      this.errorLog.push({ account: email, to: item.to, error: item.error, ...cls, at: this.now() });
      if (this.errorLog.length > 200) this.errorLog.shift();
      this._applyErrorAction(email, cls);
      // SES 域名熔断：TemporaryBlocked 命中后对该收件域名暂停 10 分钟。
      // 并让所有账号对该域名停发（保存到 domainCircuit，tick 里统一跳过）。
      if (cls.sesCode === 'TemporaryBlocked' || (cls.category === 'rate' && /temporaryblocked/.test(item.error.toLowerCase()))) {
        const domain = this.tripDomainCircuit(item.to);
        if (domain) this.errorLog[this.errorLog.length - 1].circuitDomain = domain;
      }
      // 发送失败：撤销乐观占位，允许该收件人后续重试。
      // 但 skip_recipient 类（黑名单/无效/域名拼错）写入永久黑名单，永不重试。
      const key = cooldownKey(item.to);
      if (key) delete this.recipientCooldown[key];
      if (key && cls.action === 'skip_recipient') {
        this.blockAddress(item.to, cls);
        await this.saveBlocklist();
      }
      await appendFile(join(this.workDir, FAILED_FILE), JSON.stringify({ ...item, failedAt: this.now() }) + '\n', 'utf8');
    } finally {
      this.inFlight.delete(email);
      this.cursors[email] = (this.cursors[email] ?? 0) + 1;
      await this.save();
    }
  }
}

/**
 * Simple sliding-window rate gate (global sends per second).
 */
export class RateGate {
  constructor(limitPerSec) {
    this.limitPerSec = limitPerSec;
    this.stamps = [];
  }
  recent() {
    const now = Date.now();
    this.stamps = this.stamps.filter((t) => now - t < 1000);
    return this.stamps.length;
  }
  record() {
    this.stamps.push(Date.now());
  }
}

export { composeMacros, assembleEmail, rm };