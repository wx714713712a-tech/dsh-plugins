/**
 * email-blaster batch cold-email sender for DeepSeek Harness.
 *
 * Scope of this skeleton (S1): registers the plugin with a Config schema and a
 * health tool. The macro engine, recipient management, scheduling and SES SMTP
 * sending land in later steps (S2+). SMTP passwords live in the DSH credential
 * vault (ctx.credentials), never in this config.
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import z from '@deepseek-ai/schemastery';
import { importMacrosFromExcel } from './lib/excel-import.js';
import { composeMacros, assembleEmail, validateSlotPool, DEFAULT_SLOTS, varKeysOf } from './lib/macro-engine.js';
import { loadLibrary, saveLibrary, normalizeMacro, validateMacros, upsert, removeMacro, addRows, reorder, activeMacroMap, toRows } from './lib/macro-library.js';
import { importRecipientsRaw } from './lib/recipient-import.js';
import { runPython } from './lib/excel-import.js';
import { parseRecipients, suppressRecipients, readBlacklist, filterByIndustry } from './lib/recipient-list.js';
import { groupNameOf, groupCounts, groupsOf, makeWorkbook, createGroup, deleteGroup, moveCopy, refreshCounts, DEFAULT_GROUP } from './lib/recipient-store.js';
import { defaultFields, loadFields, normalizeFields, saveFields, validateFields, remapRecipientFields } from './lib/recipient-fields.js';
import { viewLabel, viewOptionText, hasFilter } from './lib/recipient-view.js';
import { saveSmtpPassword, hasSmtpPassword, readSmtpPassword, deleteSmtpPassword, countConfiguredPasswords, smtpHostForZone, SMTP_PORT, saveImapPassword, readImapPassword, hasImapPassword } from './lib/smtp-accounts.js';
import { sendEmail, buildSmtpConfig } from './lib/smtp-send.js';
import { Scheduler, RateGate } from './lib/scheduler.js';
import { TaskStore, TASK_STATUS, STATUS_TEXT } from './lib/task-store.js';
import { checkEmail, checkBatch } from './lib/spam-check.js';
import { ImapClient } from './lib/imap-client.js';
import { parseEml, fetchUnseenMessages, recycleMessages } from './lib/bounce-recycler.js';
import { readdirSync, readFileSync, writeFileSync, statSync, appendFileSync } from 'node:fs';
import { writeMacrosToExcel } from './lib/write-macros.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';

export const inject = ['tools', 'credentials', 'configEditor', 'webServer', 'connection'];

export const Config = z.object({
  // 发送账号池声明（不含密码，密码走凭据保险箱
    accounts: z.array(z.object({
    email: z.string(),
    zone: z.string().default('gz'), // gz=广州 hk=香港
    dailyLimit: z.number().default(1000),
    smtpPort: z.number().default(465), // 25(STARTTLS) 465(SSL)
    enabled: z.boolean().default(true),
  })).default([]),
  scheduling: z.object({
    minIntervalSec: z.number().default(20),
    maxIntervalSec: z.number().default(60),
    batchSize: z.number().default(15),
    batchPauseSec: z.number().default(90),
    globalRatePerSec: z.number().default(15),
    workdays: z.array(z.number()).default([1, 2, 3, 4, 5]),
    sendWindow: z.string().default('09:00-18:00'),
    // 同一收件人冷却窗口（小时）：24 = 24 小时内同一邮箱只发 1
    recipientCooldownHours: z.number().default(24),
    // SES TemporaryBlocked 后对该收件域名的熔断时长（分钟）
    domainCircuitMinutes: z.number().default(10),
    // 主动式同公司配额：同一收件域名domainWindowHours 内最domainMaxPerWindow 封，
    // 超出的自动拆成第 2/3 批排到后续工作日（默10 / 24 小时 / 每个域名）
    domainWindowHours: z.number().default(24),
    domainMaxPerWindow: z.number().default(15),
    // 重复联系策略：cooldown=只在 recipientCooldownHours 内去重；
    // forever=跨批次永不重复联系（对应 1&1 discrepeat.dat
    repeatPolicy: z.string().default('cooldown'),
  }).default({}),
  // 发送前垃圾词自检（发出去撤不回，事前拦一封胜过事后道歉）
  spamCheck: z.object({
    enabled: z.boolean().default(true),
    blockOnFail: z.boolean().default(true),
    blockThreshold: z.number().default(8),
    warnThreshold: z.number().default(4),
  }).default({}),
  // 退退订自动回收（IMAP 收信通道；密码走凭据保险箱，不在这里
    recycling: z.object({
    host: z.string().default(''),
    port: z.number().default(993),
    user: z.string().default(''),
    mailbox: z.string().default('INBOX'),
    maxMessages: z.number().default(50),
    markSeen: z.boolean().default(false),
    autoScanMinutes: z.number().default(0), // >0 时定时自动扫u{FFFD}?
    }).default({}),
  replyTo: z.string().default(''),
  // 一键退订头：Gmail/Yahoo 对批量发件人要求，缺失增加进垃圾箱概
    listUnsubscribe: z.string().default(''),
  signatureHtml: z.string().default(''),
  signatureText: z.string().default(''),
  // 发送时使用的邮件模板（= 用内置纯文本版式
    activeTemplateId: z.string().default(''),
});

export function apply(ctx, config) {
  const logger = ctx.logger;
  logger?.info?.('[email-blaster] S1 skeleton active');

  // S2: in-memory slot pool cache shared between import and compose tools.
  let slotPool = null;

  // --- S6: 调度器实+ t ick 循环 ---
  const dshBase = process.env.DSH_HOME || join(homedir(), '.dsh');
const workDir = /[\\/]\.dsh$/i.test(dshBase) ? join(dshBase, 'email-blaster') : join(dshBase, '.dsh', 'email-blaster');
  mkdirSync(workDir, { recursive: true });
  const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
  const EXPORT_SCRIPT = join(PLUGIN_DIR, 'scripts', 'export_records.py');
  // 发送前自检：block 级不发；blockOnFail=false 时降级为警告（仅记录
    const spamCfg = config.spamCheck || {};
  const spamChecker = spamCfg.enabled === false
    ? null
    : (mail) => {
      const r = checkEmail(mail, { blockThreshold: spamCfg.blockThreshold, warnThreshold: spamCfg.warnThreshold });
      if (r.level === 'block' && spamCfg.blockOnFail === false) return { ...r, level: 'warn', advice: `${r.advice}（blockOnFail=false，仅告警不拦截）` };
      return r;
    };
  const scheduler = new Scheduler({
    workDir,
    cooldownHours: (config.scheduling || {}).recipientCooldownHours || 24,
    domainCircuitMinutes: (config.scheduling || {}).domainCircuitMinutes || 10,
    domainWindowHours: (config.scheduling || {}).domainWindowHours || 24,
    domainMaxPerWindow: (config.scheduling || {}).domainMaxPerWindow || 15,
    pace: config.scheduling || {},
    repeatPolicy: (config.scheduling || {}).repeatPolicy || 'cooldown',
    spamChecker,
    sendFn: async (item, account) => {
      const password = await readSmtpPassword(ctx, item.account);
      if (!password) throw new Error(`账号 ${item.account} 未保SMTP 密码`);
      const smtpCfg = buildSmtpConfig(account, password, { to: item.to, subject: item.subject, html: item.html, text: item.text }, config.replyTo, config.listUnsubscribe);
      const result = await sendEmail(smtpCfg);
      if (!result.ok) throw new Error(result.error || '发送失败');
    },
  });
  // 重启时恢复上次未完成的队列（断点续发
    scheduler.load().then((restored) => {
    markStaleBatches();
    scheduler.loadCooldown();
    adoptLegacyQueue();
    reconcileTasks();
    if (restored && scheduler.status().remaining > 0) {
      logger?.info?.(`[email-blaster] 恢复上次未完成队 剩余 ${scheduler.status().remaining} 封`);
    }
  }).catch(() => {});
  // ===== 多任务：一次「确认发送」= 一个任务；账号在未结束的任务之间独占 =====
  const taskStore = new TaskStore(join(workDir, 'tasks.json'));
  const taskCounts = (task) => {
    let queued = 0;
    let done = 0;
    for (const e of task.accounts || []) {
      const q = scheduler.queues[e] || [];
      queued += q.length;
      done += Math.min(scheduler.cursors[e] ?? 0, q.length);
    }
    const c = scheduler.taskStatsOf(task.id);
    return { queued, done, left: Math.max(0, queued - done), sent: c.sent || 0, failed: c.failed || 0, skipped: c.skipped || 0 };
  };
  const taskRow = (task) => {
    const n = taskCounts(task);
    return Object.assign({}, task, n, {
      statusText: STATUS_TEXT[task.status] || task.status,
      total: task.total || n.queued,
    });
  };
  const freeAccounts = () => (config.accounts || [])
    .filter((a) => a.enabled !== false && !taskStore.ownerOf(a.email));
  // 队列发完 + 没有在飞的信 → 任务自动完成
  const syncTaskDone = () => {
    for (const t of taskStore.list()) {
      if (t.status !== TASK_STATUS.RUNNING && t.status !== TASK_STATUS.PAUSED) continue;
      if (taskCounts(t).left > 0) continue;
      if ((t.accounts || []).some((e) => scheduler.inFlight.has(e))) continue;
      taskStore.patch(t.id, { status: TASK_STATUS.DONE, finishedAt: new Date().toISOString() });
    }
  };

  // 历史遗留：早期版本只建队列、不建任务。启动时把这些「没人认领」的队列接管成一个任务，
  // 否则页面显示「没有任务」但角标却有个数，用户也没法暂停/停止它。
  function adoptLegacyQueue() {
    try {
      const owned = new Set();
      for (const t of taskStore.list()) {
        if (t.status === TASK_STATUS.DONE || t.status === TASK_STATUS.STOPPED) continue;
        for (const e of t.accounts || []) owned.add(e);
      }
      const orphan = scheduler.accounts
        .map((a) => a.email)
        .filter((e) => !owned.has(e) && (scheduler.queues[e] || []).length > (scheduler.cursors[e] || 0));
      if (!orphan.length) return null;
      const leftOf = (e) => Math.max(0, (scheduler.queues[e] || []).length - (scheduler.cursors[e] || 0));
      const total = orphan.reduce((n, e) => n + leftOf(e), 0);
      const id = `legacy-${Date.now().toString(36)}`;
      const first = (scheduler.queues[orphan[0]] || [])[scheduler.cursors[orphan[0]] || 0] || {};
      taskStore.create({
        id,
        name: '历史队列（自动接管）',
        accounts: orphan,
        total,
        status: scheduler.running ? TASK_STATUS.RUNNING : TASK_STATUS.PAUSED,
        startedAt: scheduler.startedAt ? new Date(scheduler.startedAt).toISOString() : null,
        workbookName: '',
        groups: [],
        subject: first.subject || '',
      });
      scheduler.attachTask(id, orphan);
      logger?.info?.(`[email-blaster] 接管历史队列：${total} 封 / ${orphan.length} 个账号`);
      return id;
    } catch (err) {
      logger?.warn?.('[email-blaster] 接管历史队列失败：' + err.message);
      return null;
    }
  }

  // 重启后调度器其实是停的，但任务表里可能还写着「发送中」——纠正成「已暂停」，免得界面骗人。
  function reconcileTasks() {
    try {
      if (scheduler.running) return;
      for (const t of taskStore.list()) {
        if (t.status === TASK_STATUS.RUNNING) taskStore.patch(t.id, { status: TASK_STATUS.PAUSED });
      }
    } catch {}
  }

  // --- S7: 每账号日配额 ---
  const dailySentByAccount = {}; // email -> today count
  let currentDay = new Date().toISOString().slice(0, 10);
  const resetDailyIfNeeded = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== currentDay) {
      currentDay = today;
      for (const k of Object.keys(dailySentByAccount)) delete dailySentByAccount[k];
      logger?.info?.('[email-blaster] 新的一天，每日配额已重置');
    }
  };
  const globalRate = new RateGate((config.scheduling || {}).globalRatePerSec || 15);
  let tickTimer = null;
  const tick = () => {
    try {
      // 定时发送：到点自动放行（队列在设置定时那一刻就已构建好
    if (pendingStartAt && Date.now() >= pendingStartAt) {
        pendingStartAt = 0;
        writePrefs({ pendingStartAt: 0 });
        try {
          scheduler.start();
          const meta = readPrefs().pendingBatchMeta || {};
          if (meta && meta.subject) {
            beginBatch(scheduler.status().totalQueued || scheduler.status().remaining, meta);
            writePrefs({ pendingBatchMeta: null });
          }
          logger?.info?.('[email-blaster] 定时发送到点，已自动放行');
        } catch (err) {
          logger?.warn?.('[email-blaster] 定时放行失败: ' + (err?.message || err));
        }
      }
      resetDailyIfNeeded();
      const fired = scheduler.tickDue(config.scheduling || {}, {
        globalRate: {
          limit: globalRate.limitPerSec,
          recent: () => globalRate.recent(),
        },
        quotaAt: (email) => dailySentByAccount[email] || 0,
        onSent: (email) => {
          globalRate.record();
          dailySentByAccount[email] = (dailySentByAccount[email] || 0) + 1;
        },
      });
      // fire and forget (each send tracked in-flight)
      Promise.allSettled(fired).catch(() => {});
      // 批次进度跟随调度器（2s 一次，落盘节流 5s
    syncBatch(false);
      syncTaskDone();
    } catch (err) {
      logger?.warn?.('[email-blaster] tick error: ' + (err?.message || err));
    }
  };
  ctx.effect(() => {
    tickTimer = setInterval(tick, 2000);
    return () => clearInterval(tickTimer);
  });

  // ===== S10: 工具句柄=====
  // 可视化面板的 HTTP API 直接复用这些工具实现（唯一实现，不写第二份逻辑）
    const toolDefs = new Map();
  const reg = (def) => {
    try { if (def && def.name) toolDefs.set(def.name, def); } catch { /* ignore */ }
    return ctx.tools.register(def);
  };

  // ===== S10b: 素材/ 名单 落盘 =====
  // 保存配置会让插件重载，纯内存状态会丢；面板是长期使用的操作台，所以必须持久化
    const MACRO_POOL_FILE = join(workDir, 'macro-pool.json');
const MACRO_LIB_FILE = join(workDir, 'macros.json'); // 1&1 风格宏库（页工具读写u{FFFD}?
    const RECIP_FILE = join(workDir, 'recipients.json');
    const FIELDS_FILE = join(workDir, 'fields.json'); // 收件人字段表（对照 1&1 地址簿字段页）
    let fieldsCache = null; // 字段表缓存，筛选时逐行调用，别反复读盘
    const loadFieldsNow = () => { if (!fieldsCache) fieldsCache = loadFields(FIELDS_FILE); return fieldsCache; };
  // 工作分组选择状态（v2 结构，启动时readRecipStore() 填充
    let recipStore = { version: 2, workbooks: [], active: { workbookId: '', groups: [] } };
    // 长文本字段：只用来搜索，不做「按字段筛选」的快筛 chip
    const SEARCH_ONLY_FIELD_KEYS = new Set(['fullname', 'company', 'homepage', 'other1']);
    // 「收件名单页正在看什么」——邮件编辑页据此默认收件来源（方案 A：自动跟随，不需要点按钮）
    let recipientView = null;
  const readJsonFile = (file, fallback) => {
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
  };
  const writeJsonFile = (file, value) => {
    try {
      mkdirSync(workDir, { recursive: true });
      writeFileSync(file, JSON.stringify(value));
      return true;
    } catch (err) {
      logger?.warn?.('[email-blaster] 状态落盘失 ' + (err?.message || err));
      return false;
    }
  };
  const persistMacroPool = () => {
    if (slotPool) writeJsonFile(MACRO_POOL_FILE, { slots: slotPool, savedAt: new Date().toISOString() });
  };
  const persistRecipients = () => {
    writeJsonFile(RECIP_FILE, { ...recipStore, savedAt: new Date().toISOString() });
  };
  const listMacroFiles = () => {
    try {
      return readdirSync(join(workDir, 'macros'))
        .filter((n) => /\.xlsx$/i.test(n))
        .map((n) => {
          const full = join(workDir, 'macros', n);
          let size = 0; let mtime = '';
          try { const st = statSync(full); size = st.size; mtime = st.mtime.toISOString(); } catch { /* ignore */ }
          return { name: n, path: full, size, mtime };
        })
        .sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)))
        .slice(0, 40);
    } catch { return []; }
  };

  // ===== S11: 邮件模板（编辑页=====
  const TEMPLATE_FILE = join(workDir, 'templates.json');
  const SLOT_LABELS = { title: '主题', opening: '开头', line1: '正文1', line2: '正文2', line3: '正文3', line4: '正文4', closing: '结尾' };
  // 前后端统一的宏记号正则：字数字/-/_/中文4 位
    // 必须client.js CHIP_RE、macro-engine.js applyNamedMacros 保持一致，
  // 否则就会出现「模板里明明有宏，界面却说没有」这类误报
    const MACRO_TAG_RE = /%([A-Za-z0-9_\-\u4e00-\u9fa5]{2,64})%/g;
  const SLOT_TAGS = {
    '%Title%': 'title', '%Opening%': 'opening',
    '%Line1%': 'line1', '%Line2%': 'line2', '%Line3%': 'line3', '%Line4%': 'line4',
    '%Closing%': 'closing',
  };
  const macroCatalog = () => {
    const map = new Map();
    try {
      for (const m of loadMacroLib().macros || []) {
        if (m && m.id) map.set(String(m.id), { name: String(m.name || m.id), rows: Array.isArray(m.rows) ? m.rows.length : 0, hidden: Boolean(m.hidden) });
      }
    } catch { /* 宏库读不了就退化成只显示标*/ }
    return map;
  };
  const readTemplates = () => {
    const raw = readJsonFile(TEMPLATE_FILE, null);
    return raw && Array.isArray(raw.list) ? raw.list : [];
  };
  const writeTemplates = (list) => writeJsonFile(TEMPLATE_FILE, { version: 1, list, savedAt: new Date().toISOString() });
  const collectTags = (html) => {
    const s = String(html || '');
    const cat = macroCatalog();
    const ids = Array.from(new Set(Array.from(s.matchAll(MACRO_TAG_RE), (m) => m[1])));
    return {
      macros: ids.map((id) => {
        const hit = cat.get(id);
        const slotKey = SLOT_TAGS['%' + id + '%'];
        return {
          id,
          name: hit ? hit.name : (slotKey ? SLOT_LABELS[slotKey] : id),
          rows: hit ? hit.rows : (slotKey ? null : 0),
          known: Boolean(hit) || Boolean(slotKey),
        };
      }),
      vars: Array.from(new Set(s.match(/\{\{[A-Za-z0-9_]+\}\}/g) || [])),
      images: (s.match(/<img\b/gi) || []).length,
    };
  };
  const templateSummary = (t) => {
    const html = String(t.html || '');
    const meta = collectTags(html);
    return {
      id: String(t.id || ''),
      name: String(t.name || '未命名模板'),
      subject: String(t.subject || ''),
      group: String(t.group || ''),
      size: html.length,
      images: meta.images,
      macros: meta.macros,
      vars: meta.vars,
      createdAt: String(t.createdAt || t.updatedAt || ''),
      updatedAt: String(t.updatedAt || ''),
    };
  };
  const pickSample = (key) => {
    const pool = slotPool && Array.isArray(slotPool[key]) ? slotPool[key] : [];
    if (!pool.length) return '';
    return String(pool[Math.floor(Math.random() * pool.length)] || '');
  };

  // ===== S12: 发送批次历=====
  // 每次「放行发送」记一条批次：开结束时间、模板、总量、已失败、各账号进度
    // 落盘 batches.json，面板「发送批次」页直接读；插件重启时把上次未跑完的标成 interrupted
    const BATCH_FILE = join(workDir, 'batches.json');
  // 发送模板选择单独落盘（写插件配置会触发插件重载，代价太大
    const PREFS_FILE = join(workDir, 'send-prefs.json');
  const readPrefs = () => {
    const raw = readJsonFile(PREFS_FILE, null);
    return raw && typeof raw === 'object' ? raw : {};
  };
  const writePrefs = (patch) => writeJsonFile(PREFS_FILE, { ...readPrefs(), ...(patch || {}), savedAt: new Date().toISOString() });
  const readBatches = () => {
    const raw = readJsonFile(BATCH_FILE, null);
    return raw && Array.isArray(raw.list) ? raw.list : [];
  };
  const writeBatches = (list) => writeJsonFile(BATCH_FILE, { version: 1, list: list.slice(0, 200), savedAt: new Date().toISOString() });
  let activeBatch = null;
  let batchPersistAt = 0;
  const activeTemplate = () => {
    const id = String(readPrefs().activeTemplateId || config.activeTemplateId || '');
    if (!id) return null;
    return readTemplates().find((t) => t.id === id) || null;
  };
  // ===== S13: 面板操作台支撑（名单筛选快/ 定时发/ 记录导出 / 素材单句编辑=====
  let recipientSnapshot = null; // 领域筛选收窄前的完整名单，可一键还u{FFFD}?
    let pendingStartAt = Number(readPrefs().pendingStartAt) || 0;
  const parseQueries = (q) => (Array.isArray(q) ? q : String(q || '').split(/[,，、\s]+/))
    .map((s) => String(s).trim()).filter(Boolean);
  const recipientBrief = (r) => ({
    email: String((r && r.email) || ''), fullname: (r && r.fullname) || '', company: (r && r.company) || '',
    country: (r && r.country) || '', industry: (r && r.industry) || '',
  });
  const readNdjson = (file, limit) => {
    try {
      const lines = readFileSync(join(workDir, file), 'utf8').split('\n').filter((l) => l.trim());
      return lines.slice(-limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch { return []; }
  };
  // 定时发送时间：接受 ISO "YYYY-MM-DD HH:mm"（按本地时区解释
    const parseSendAt = (v) => {
    const s = String(v == null ? '' : v).trim();
    if (!s) return 0;
    const t = Date.parse(s.includes('T') ? s : s.replace(' ', 'T'));
    return Number.isFinite(t) ? t : 0;
  };
  const fmtLocal = (ms) => {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const beginBatch = (queued, info) => {
    const st = scheduler.status();
    const nowIso = new Date().toISOString();
    activeBatch = {
      id: 'B' + nowIso.replace(/[-:T]/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6),
      status: 'running',
      startedAt: nowIso,
      finishedAt: '',
      templateId: info.templateId || '',
      templateName: info.templateName || '',
      subject: info.subject || '',
      total: Number(queued) || st.totalQueued || 0,
      base: { sent: st.sentTotal, failed: st.failedTotal },
      sent: 0,
      failed: 0,
      remaining: Number(queued) || st.totalQueued || 0,
      accounts: (st.perAccount || []).length,
      perAccount: (st.perAccount || []).map((a) => ({ email: a.email, done: a.done, queued: a.queued })),
    };
    const prev = readBatches().filter((b) => b.id !== activeBatch.id);
    writeBatches([{ ...activeBatch }, ...prev]);
    return activeBatch;
  };
  const syncBatch = (force) => {
    if (!activeBatch) return;
    const st = scheduler.status();
    const b = activeBatch;
    b.sent = Math.max(0, (st.sentTotal || 0) - b.base.sent);
    b.failed = Math.max(0, (st.failedTotal || 0) - b.base.failed);
    b.remaining = Number(st.remaining) || 0;
    b.perAccount = (st.perAccount || []).map((a) => ({ email: a.email, done: a.done, queued: a.queued }));
    if (st.running || st.paused) {
      b.status = 'running';
    } else if (b.status === 'running' && !(Number(st.remaining) > 0)) {
      b.status = 'done';
      b.finishedAt = new Date().toISOString();
      force = true;
    }
    if (force || Date.now() - batchPersistAt > 5000) {
      batchPersistAt = Date.now();
      const prev = readBatches().filter((x) => x.id !== b.id);
      writeBatches([{ ...b }, ...prev]);
    }
    if (b.status !== 'running') activeBatch = null;
  };
  const markStaleBatches = () => {
    const list = readBatches();
    let changed = false;
    const next = list.map((b) => {
      if (b.status === 'running') { changed = true; return { ...b, status: 'interrupted', finishedAt: new Date().toISOString() }; }
      return b;
    });
    if (changed) writeBatches(next);
  };

  const disposeTool = reg(defineTool({
    name: 'email_blaster_health',
    description: 'Check the email-blaster plugin status: version, configured account count, scheduling settings, and whether SMTP passwords are stored in the credential vault.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          version: { type: 'string' },
          accounts: { type: 'number' },
          enabledAccounts: { type: 'number' },
          scheduling: {
            type: 'object',
            additionalProperties: false,
            properties: {
              minIntervalSec: { type: 'number' },
              maxIntervalSec: { type: 'number' },
              batchSize: { type: 'number' },
              batchPauseSec: { type: 'number' },
              globalRatePerSec: { type: 'number' },
              workdays: { type: 'array', items: { type: 'number' } },
              sendWindow: { type: 'string' },
              recipientCooldownHours: { type: 'number' },
              domainCircuitMinutes: { type: 'number' },
              domainWindowHours: { type: 'number' },
              domainMaxPerWindow: { type: 'number' },
              repeatPolicy: { type: 'string' },
            },
          },
          replyTo: { type: 'string' },
          hasSignature: { type: 'boolean' },
          credentialCount: { type: 'number' },
          repeatPolicy: { type: 'string' },
          spamCheckEnabled: { type: 'boolean' },
          recyclingConfigured: { type: 'boolean' },
        },
      },
      render(args, value) {
        const repeat = value.repeatPolicy === 'forever' ? '永不重复' : '24h冷却';
        return [{
          type: 'text',
          text: `email-blaster ${value.version} | accounts ${value.enabledAccounts}/${value.accounts} | replyTo ${value.replyTo || '(none)'}` +
            `\n防护: 重复策略=${repeat} | 发送前自检=${value.spamCheckEnabled ? '开' : '关'} | 退信回收=${value.recyclingConfigured ? '已配置' : '未配置'}`,
        }];
      },
    },
    async execute() {
      const accounts = Array.isArray(config.accounts) ? config.accounts : [];
      const enabled = accounts.filter((a) => a.enabled !== false);
      const credentialCount = accounts.length; // S2: replace with real vault lookup
      return {
        ok: true,
        version: '0.1.0',
        accounts: accounts.length,
        enabledAccounts: enabled.length,
        scheduling: config.scheduling || {},
        replyTo: config.replyTo || '',
        hasSignature: Boolean(config.signatureHtml || config.signatureText),
        credentialCount,
        repeatPolicy: (config.scheduling || {}).repeatPolicy || 'cooldown',
        spamCheckEnabled: (config.spamCheck || {}).enabled !== false,
        recyclingConfigured: Boolean((config.recycling || {}).host && (config.recycling || {}).user),
      };
    },
  }));

  // --- S2: 宏素材导入（Excel sheet 槽位池） ---
  const disposeImport = reg(defineTool({
    name: 'email_blaster_import_macros',
    description: '从多 sheet Excel 导入宏素材（每个 sheet 一个宏槽位，如 title/opening/line1..4/closing），返回每个槽位的句子数量。',
    parameters: {
      filePath: { type: 'string', description: 'Excel 文件的绝对路径（.xlsx）' },
      slotOrder: {
        type: 'array',
        description: '槽位顺序（默title/opening/line1..4/closing），也可传自定义顺序',
        items: { type: 'string' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          slotCounts: { type: 'object', additionalProperties: true },
          errors: { type: 'array', items: { type: 'string' } },
        },
      },
      render(args, value) {
        const counts = Object.entries(value.slotCounts || {})
          .map(([k, v]) => `${k}=${v}`).join(' ');
        return [{ type: 'text', text: `宏素材导 ${counts}${value.errors?.length ? ' | 警告: ' + value.errors.join('; ') : ''}` }];
      },
    },
    async execute(args) {
      const order = Array.isArray(args.slotOrder) && args.slotOrder.length ? args.slotOrder : DEFAULT_SLOTS;
      slotPool = await importMacrosFromExcel(args.filePath, { slotOrder: order });
      persistMacroPool();
      const { ok, errors, slotCounts } = validateSlotPool(slotPool);
      return { ok, slotCounts, errors };
    },
  }));

  // --- S2b: 1&1 风格命名宏库（宏名称/宏标类型/隐藏/一行一句） ---
  const disposeMacros = reg(defineTool({
    name: 'email_blaster_macros',
    description: '管理 1&1 风格的命名宏库：每个宏有名称与标识（模板里用 %标识% 引用），内容一行一句、发送时随机抽一行。action=list 看清单，get 看内容，upsert 新增/修改，delete 删除，add_rows 追加句子，reorder 调整展示顺序，import_json 导入，validate 体检。',
    parameters: {
      action: { type: 'string', enum: ['list', 'get', 'upsert', 'delete', 'add_rows', 'reorder', 'import_json', 'validate'] },
      id: { type: 'string', description: '宏标识（upsert/get/delete/add_rows 必填）' },
      name: { type: 'string', description: '宏名称（给人看，默认同标识）' },
      text: { type: 'string', description: '一行一句的多行文本（upsert 全量替换 / add_rows 追加）' },
      hidden: { type: 'boolean', description: '隐藏：保留但不参与发送）' },
      ids: { type: 'array', items: { type: 'string' }, description: 'reorder：按此顺序排序）' },
      data: { type: 'string', description: 'import_json：宏JSON 文本' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          path: { type: 'string' },
          total: { type: 'number' },
          items: { type: 'array', items: { type: 'object', additionalProperties: true } },
          errors: { type: 'array', items: { type: 'string' } },
          warnings: { type: 'array', items: { type: 'string' } },
        },
      },
      render(args, value) {
        if (value.items && value.items.length) {
          const lines = value.items.map((m) => `  ${m.hidden ? '[隐藏] ' : ''}${m.id}  ${m.name}  ${m.rows}句`).join('\n');
          return [{ type: 'text', text: `${value.message || ''}\n${lines}\n库文件: ${value.path}` }];
        }
        return [{ type: 'text', text: `${value.message || ''}${value.errors?.length ? '\n问题: ' + value.errors.join('; ') : ''}${value.warnings?.length ? '\n提示: ' + value.warnings.join('; ') : ''}\n库文件: ${value.path}` }];
      },
    },
    async execute(args) {
      const rows = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
      const lib = loadMacroLib();
      const path = MACRO_LIB_FILE;
      const action = args.action || 'list';

      if (action === 'list') {
        const items = [...lib.macros].sort((a, b) => (a.order || 0) - (b.order || 0))
          .map((m) => ({ id: m.id, name: m.name, type: m.type, hidden: m.hidden, rows: m.rows.length, order: m.order }));
        return { ok: true, total: items.length, items, message: `宏库 ${items.length} 个宏`, path };
      }
      if (action === 'get') {
        const m = lib.macros.find((x) => x.id === args.id);
        if (!m) return { ok: false, message: `没有标识${args.id} 的宏`, path };
        return { ok: true, message: `${m.id}（${m.name}）：${m.rows.length} 句${m.hidden ? '，已隐藏' : ''}\n` + m.rows.join('\n'), path };
      }
      if (action === 'upsert') {
        if (!args.id) return { ok: false, message: 'upsert 需要 id（宏标识）', path };
        const old = lib.macros.find((x) => x.id === args.id);
        const m = normalizeMacro({
          id: args.id,
          name: args.name || (old && old.name) || args.id,
          type: 'random',
          hidden: typeof args.hidden === 'boolean' ? args.hidden : Boolean(old && old.hidden),
          order: old ? old.order : 0,
          rows: args.text !== undefined ? rows(args.text) : (old ? old.rows : []),
        });
        const check = validateMacros([...lib.macros.filter((x) => x.id !== m.id), m]);
        if (!check.ok) return { ok: false, message: '未保存', errors: check.errors, path };
        upsert(lib, m);
        saveLibrary(path, lib);
        return { ok: true, message: `已保存宏 ${m.id}（${m.rows.length} 句）`, warnings: check.warnings, path };
      }
      if (action === 'delete') {
        const done = removeMacro(lib, args.id);
        if (!done) return { ok: false, message: `没有标识${args.id} 的宏`, path };
        saveLibrary(path, lib);
        return { ok: true, message: `已删除宏 ${args.id}`, path };
      }
      if (action === 'add_rows') {
        const r = addRows(lib, args.id, rows(args.text));
        if (r.missing) return { ok: false, message: `没有标识${args.id} 的宏`, path };
        saveLibrary(path, lib);
        return { ok: true, message: `已追${r.added} 句，现有 ${r.total} 句`, path };
      }
      if (action === 'reorder') {
        const n = reorder(lib, args.ids || []);
        saveLibrary(path, lib);
        return { ok: true, message: `已按新顺序保存 ${n} 个宏`, path };
      }
      if (action === 'import_json') {
        const raw = String(args.data || '').trim();
        const parsed = raw.startsWith('{') || raw.startsWith('[')
          ? (raw.startsWith('[') ? { macros: JSON.parse(raw) } : JSON.parse(raw))
          : JSON.parse(readFileSync(raw, 'utf8'));
        const merged = { version: 1, macros: (parsed.macros || []).map(normalizeMacro).map((m) => ({ ...m, order: m.order || 0 })) };
        const check = validateMacros(merged.macros);
        if (!check.ok) return { ok: false, message: '导入失败：数据有问题', errors: check.errors, path };
        const data = { version: 1, macros: merged.macros };
        saveLibrary(path, data);
        return { ok: true, message: `已导入 ${merged.macros.length} 个宏`, warnings: check.warnings, path };
      }
      // validate
      const check = validateMacros(lib.macros);
      return { ok: check.ok, message: check.ok ? `宏库体检通过（${lib.macros.length} 个宏）` : `宏库有 ${check.errors.length} 个问题`, errors: check.errors, warnings: check.warnings, path };
    },
  }));


  const disposeCompose = reg(defineTool({
    name: 'email_blaster_compose',
    description: '用已导入的宏素材随机组合生成指定数量的邮件（标题+正文+签名+变量替换），返回样例列表供预览。',
    parameters: {
      count: { type: 'number', description: '生成数量（默认 3，预览用）' },
      recipients: { type: 'array', description: '收件人变量，格式 [{name, company, country, email}]', items: { type: 'object', additionalProperties: true } },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          generated: { type: 'number' },
          samples: { type: 'array', items: { type: 'object', additionalProperties: true } },
          errors: { type: 'array', items: { type: 'string' } },
        },
      },
      render(args, value) {
        const samples = (value.samples || []).map((s) => `- ${s.subject}`).join('\n');
        return [{ type: 'text', text: `组合生成 ${value.generated} 封：\n${samples}` }];
      },
    },
    async execute(args) {
      const pool = slotPool || {};
      const count = Math.min(Math.max(Number(args.count) || 3, 1), 20);
      const recips = Array.isArray(args.recipients) && args.recipients.length
        ? args.recipients
        : [{ name: 'Test', company: 'ACME', country: 'US', email: 'test@example.com' }];
      const samples = [];
      for (let i = 0; i < count; i++) {
        const macros = composeMacros(pool);
        const vars = recips[i % recips.length] || {};
        const { subject, html, text } = assembleEmail(macros, vars, {
          subjectTemplate: `%Title%`,
          bodyTemplate: `Hi {{name}},\n\n%Opening%\n\n%Line1%\n\n%Line2%\n\n%Line3%\n\n%Line4%\n\n%Closing%\n\nBest regards,`,
          signatureHtml: config.signatureHtml,
          signatureText: config.signatureText,
          namedMacros: activeNamedMacros(),
        });
        samples.push({ subject, html, text: text.split('\n').slice(0, 5).join('\n'), macros });
      }
      return { ok: true, generated: samples.length, samples, errors: [] };
    },
  }));

  // 1&1 风格宏库：发送时自动加载，供 %宏标 替换
  const loadMacroLib = () => loadLibrary(MACRO_LIB_FILE);
  const activeNamedMacros = () => activeMacroMap(loadMacroLib());

  // --- S3: 名单导入（CSV/Excel 清洗 防重/黑名存入内存---
  let recipientList = []; // normalized recipients（当前选中的工作簿+分组u{FFFD}?
    let importStats = { total: 0, valid: 0, invalid: 0, duplicate: 0, blacklisted: 0, sent: 0 };

  // 收件人按「工作簿 分组」组织：每导入一Excel/CSV 就是一个工作簿
    // 工作簿里的「分组」列决定组员；发送时选工作簿 + 勾分组
    // groupNameOf / groupCounts / groupsOf 都在 lib/recipient-store.js 里（可单测）
  const workbookSummary = (w) => ({
    id: w.id,
    name: w.name,
    importedAt: w.importedAt,
    total: w.total,
    valid: w.valid,
    groups: groupsOf(w),
  });
  const readRecipStore = () => {
    const raw = readJsonFile(RECIP_FILE, null);
    if (raw && raw.version === 2 && Array.isArray(raw.workbooks)) return raw;
    // 兼容旧格{list, stats}：整体变成一个「旧名单」工作簿
    if (raw && Array.isArray(raw.list) && raw.list.length) {
      const wb = {
        id: 'wb-legacy', name: '旧名单', importedAt: String(raw.savedAt || ''),
        total: Number((raw.stats || {}).total) || raw.list.length, valid: raw.list.length,
        stats: raw.stats || {}, groups: groupCounts(raw.list), list: raw.list,
      };
      return { version: 2, workbooks: [wb], active: { workbookId: wb.id, groups: [] }, savedAt: raw.savedAt || '' };
    }
    return { version: 2, workbooks: [], active: { workbookId: '', groups: [] } };
  };
  const applySelection = () => {
    const wb = recipStore.workbooks.find((w) => w.id === recipStore.active.workbookId)
      || recipStore.workbooks[0] || null;
    if (!wb) {
      recipStore.active = { workbookId: '', groups: [] };
      recipientList = [];
      importStats = { total: 0, valid: 0, invalid: 0, duplicate: 0, blacklisted: 0, sent: 0 };
      return;
    }
    recipStore.active.workbookId = wb.id;
    const groups = Array.isArray(recipStore.active.groups) ? recipStore.active.groups.map(String).filter(Boolean) : [];
    recipStore.active.groups = groups;
    recipientList = groups.length ? wb.list.filter((r) => groups.indexOf(groupNameOf(r)) >= 0) : wb.list.slice();
    importStats = {
      ...(wb.stats || {}),
      total: wb.total,
      valid: wb.valid,
      workbookId: wb.id,
      groups: groupsOf(wb),
      activeGroups: groups,
    };
  };

  // 启动时从磁盘恢复上次的素材池与名单（面板重启/配置保存后不丢）
  {
    const savedPool = readJsonFile(MACRO_POOL_FILE, null);
    if (savedPool && savedPool.slots && typeof savedPool.slots === 'object') slotPool = savedPool.slots;
    recipStore = readRecipStore();
    applySelection();
  }

  const disposeRecipients = reg(defineTool({
    name: 'email_blaster_import_recipients',
    description: '导入收件人名单（CSV/Excel），自动清洗：去重、邮箱格式校验、剔除黑名单与已发送库，返回清洗统计和抽样。',
    parameters: {
      filePath: { type: 'string', description: '名单文件绝对路径（CSV/.txt/.xlsx），需含邮箱列（email/Email/邮箱），可选姓名/公司/国家/领域' },
      blacklistFile: { type: 'string', description: '可选：黑名单文件路径（每行一个邮箱，CSV 首列）' },
      sentFile: { type: 'string', description: '可选：已发送收件人文件路径（每行一个邮箱，CSV 首列）' },
      industryQuery: { type: 'array', description: '可选：导入时即按领域筛选（["农机"]），命中任一保留', items: { type: 'string' } },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          total: { type: 'number' },
          valid: { type: 'number' },
          invalid: { type: 'number' },
          duplicate: { type: 'number' },
          blacklisted: { type: 'number' },
          sent: { type: 'number' },
          filteredByIndustry: { type: 'number' },
          workbookId: { type: 'string' },
          workbookName: { type: 'string' },
          addressBooks: { type: 'number' },
          workbooks: { type: 'array', items: { type: 'object', additionalProperties: true } },
          groups: { type: 'array', items: { type: 'object', additionalProperties: true } },
          samples: { type: 'array', items: { type: 'object', additionalProperties: true } },
          errors: { type: 'array', items: { type: 'string' } },
        },
      },
      render(args, value) {
        const books = Array.isArray(value.workbooks) ? value.workbooks : [];
        const bookLine = books.length
          ? ` | 地址${books.length}  ` + books.slice(0, 4).map((b) => `${b.name}(${b.valid}${b.existed ? '，新加 ' + b.added : ''})`).join('、')
          : '';
        return [{
          type: 'text',
          text: `名单导入: 共 ${value.total}，有效 ${value.valid} | 格式无效${value.invalid} 重复${value.duplicate} 黑名单 ${value.blacklisted} 已发${value.sent}${bookLine}${value.errors?.length ? ' | 警告: ' + value.errors.slice(0, 3).join('; ') : ''}`,
        }];
      },
    },
    async execute(args) {
      const rows = await importRecipientsRaw(args.filePath);
      const { recipients, errors: parseErrors } = parseRecipients(rows, {});
      const blacklist = await readBlacklist(args.blacklistFile);
      const sentSet = await readBlacklist(args.sentFile); // same file shape
      const { keep, removedBlacklisted, removedSent } = suppressRecipients(recipients, blacklist, sentSet);
      // 领域筛选（可选）：只保留领域包含目标词的客户
      let keptFinal = keep;
      let filteredOut = 0;
      if (args.industryQuery) {
        const { matched, unmatched } = filterByIndustry(keep, args.industryQuery);
        keptFinal = matched;
        filteredOut = unmatched.length;
      }
      // 按「字段设置」里的字段表把额外列重映射到字段标识（FullName/HomePage/Other4…）
      const fieldDefs = loadFieldsNow();
      keptFinal = keptFinal.map((r) => remapRecipientFields(r, fieldDefs));
      recipientList = keptFinal;
      const stats = {
        ok: true,
        total: rows.length,
        valid: keptFinal.length,
        invalid: parseErrors.filter((e) => e.startsWith('邮箱格式')).length,
        duplicate: parseErrors.filter((e) => e.startsWith('重复')).length,
        blacklisted: removedBlacklisted.length,
        sent: removedSent.length,
        filteredByIndustry: filteredOut,
        samples: keptFinal.slice(0, 5).map((r) => ({ email: r.email, fullname: r.fullname, company: r.company, country: r.country, group: groupNameOf(r), industry: r.industry })),
        errors: parseErrors.slice(0, 20),
      };
      // 每次导入 = 一本或多本工作簿：
      //  - 表里带「地址簿」列&1 导出就是这样）→ 每个地址簿名单独一
    //  - 没有 整个文件一本，用文件名
      // 同名工作簿已存在时合并（按邮箱去重）而不是再建一本
    const fileBase = String(args.filePath || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '') || '未命名';
      const byBook = new Map();
      for (const r of keptFinal) {
        const book = String(r.addressBook || '').trim() || fileBase;
        if (!byBook.has(book)) byBook.set(book, []);
        byBook.get(book).push(r);
      }
      const touched = [];
      for (const [name, list] of byBook) {
        let wb = recipStore.workbooks.find((w) => w.name === name);
        let added = list.length;
        const existed = Boolean(wb);
        if (wb) {
          const have = new Set(wb.list.map((x) => x.email));
          const fresh = list.filter((x) => !have.has(x.email));
          added = fresh.length;
          wb.list = wb.list.concat(fresh);
          wb.valid = wb.list.length;
          wb.total = (Number(wb.total) || 0) + list.length;
          wb.groups = groupsOf(wb);
          wb.importedAt = new Date().toISOString();
        } else {
          wb = {
            id: 'wb-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
            name,
            importedAt: new Date().toISOString(),
            total: list.length,
            valid: list.length,
            stats,
            groups: groupCounts(list),
            list,
          };
          recipStore.workbooks = [wb, ...recipStore.workbooks];
        }
        touched.push({ id: wb.id, name: wb.name, valid: wb.valid, added, existed });
      }
      recipStore.workbooks = recipStore.workbooks.slice(0, 20);
      // 默认选中第一本（同一批导入的其它本在「收件名单」里点一下就能切
    recipStore.active = { workbookId: touched[0] ? touched[0].id : '', groups: [] };
      applySelection();
      stats.workbookId = touched[0] ? touched[0].id : '';
      stats.workbookName = touched[0] ? touched[0].name : '';
      stats.workbooks = touched;
      stats.addressBooks = touched.length;
      stats.groups = (recipStore.workbooks.find((w) => w.id === stats.workbookId) || {}).groups || [];
      importStats = stats;
      persistRecipients();
      return stats;
    },
  }));

  // --- S3b: 按领域筛选已导入名单（不动原始名单，只筛选当前列表） ---
  const disposeFilter = reg(defineTool({
    name: 'email_blaster_filter_industry',
    description: '从已导入的名单中按领域（industry）关键词筛选客户。领域列可多值（农机、特种车辆、工），命中任一即保留。返回筛选后的客户数。',
    parameters: {
      queries: {
        type: 'array',
        description: '领域关键词，["农机"] ["农机","特种车辆"]（命中任一个即保留）',
        items: { type: 'string' },
        default: ['农机'],
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          matched: { type: 'number' },
          unmatched: { type: 'number' },
          samples: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message }];
      },
    },
    async execute(args) {
      if (!recipientList || recipientList.length === 0) return { ok: false, message: '请先 email_blaster_import_recipients 导入名单' };
      const qs = Array.isArray(args.queries) && args.queries.length ? args.queries : ['农机'];
      const { matched, unmatched } = filterByIndustry(recipientList, qs);
      recipientList = matched; // 原地收窄：后send 只用筛选后的名u{FFFD}?
    persistRecipients();
      const sample = matched.slice(0, 5).map((r) => ({ email: r.email, fullname: r.fullname, company: r.company, country: r.country, industry: r.industry }));
      return {
        ok: true,
        message: `按领域${qs.join('、')} 筛选：命中 ${matched.length} 家，排除 ${unmatched.length} 家。可用：send 预览/发送`,
        matched: matched.length,
        unmatched: unmatched.length,
        samples: sample,
      };
    },
  }));

  // --- S3c: AI 生成素材（接AI 生成7 槽变落成 Excel / 内存池） ---
  const disposeGenerate = reg(defineTool({
    name: 'email_blaster_generate_macros',
    description: '接收 AI 按主题生成的宏素材（7 槽：title/opening/line1..4/closing），写入 Excel 供导入，并直接存入内存素材池。用AI 现场生成变体素材"模式：先AI dsh-bulk-email skill 的方法论生成 7 槽各 N 句，再调用本工具落盘。',
    parameters: {
      subject: { type: 'string', description: '邮件主题/业务主题（用于命名文件）' },
      title: { type: 'array', description: '主题变体（≥5 句），每句一行', items: { type: 'string' } },
      opening: { type: 'array', description: '开场白变体', items: { type: 'string' } },
      line1: { type: 'array', description: '正文第一段变体', items: { type: 'string' } },
      line2: { type: 'array', description: '正文第二段变体', items: { type: 'string' } },
      line3: { type: 'array', description: '正文第三段变体', items: { type: 'string' } },
      line4: { type: 'array', description: '正文第四段变体', items: { type: 'string' } },
      closing: { type: 'array', description: '结尾变体', items: { type: 'string' } },
      outputPath: { type: 'string', description: '可选：输出 Excel 文件路径（默认写DSH home email-blaster/macros/ 下）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          counts: { type: 'object', additionalProperties: true },
          filePath: { type: 'string' },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message }];
      },
    },
    async execute(args) {
      const slots = {};
      const slotNames = ['title', 'opening', 'line1', 'line2', 'line3', 'line4', 'closing'];
      for (const s of slotNames) {
        slots[s] = Array.isArray(args[s]) ? args[s].map((x) => String(x)).filter(Boolean) : [];
      }
      const total = Object.values(slots).reduce((n, a) => n + a.length, 0);
      if (total === 0) return { ok: false, message: '没有收到任何素材文本 个槽都为空）' };
      // 存内存池（供 compose/send 直接用）
      slotPool = slots;
      persistMacroPool();
      // 落盘 Excel
      const safeSubject = String(args.subject || 'macros').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
      const outPath = args.outputPath || join(workDir, 'macros', `${safeSubject}_${Date.now()}.xlsx`);
      mkdirSync(join(workDir, 'macros'), { recursive: true });
      const written = await writeMacrosToExcel(slots, outPath);
      if (!written.ok) return { ok: false, message: `写入 Excel 失败: ${written.error}` };
      const counts = Object.fromEntries(Object.entries(slots).map(([k, v]) => [k, v.length]));
      return {
        ok: true,
        message: `素材已生成：${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' ')} | 已保${outPath} | 可继import_recipients + send`,
        counts,
        filePath: outPath,
      };
    },
  }));

  // --- S3d: 逐封定制发送（模式 B：接AI 逐封生成的完整邮入队---
  const disposeCustom = reg(defineTool({
    name: 'email_blaster_send_custom',
    description: '逐封定制发送（VIP 精发模式）：接收 AI 为每个客户单独撰写的完整邮件数组，构建队列并发送。每条含 to/email、fullname、subject、bodyText（或 bodyHtml）',
    parameters: {
      emails: {
        type: 'array',
        description: '完整邮件数组，每{email, fullname, company, country, subject, bodyText, bodyHtml?}',
        items: { type: 'object', additionalProperties: true },
      },
      preview: { type: 'boolean', description: '默认 true：只构建队列并抽样预览，不发）' },
      confirm: { type: 'boolean', description: '默认 false：设true 才实际发）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          queued: { type: 'number' },
          previewSamples: { type: 'array', items: { type: 'object', additionalProperties: true } },
          started: { type: 'boolean' },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message }];
      },
    },
    async execute(args) {
      const emails = Array.isArray(args.emails) ? args.emails : [];
      if (emails.length === 0) return { ok: false, message: '没有收到邮件内容（emails 为空）' };
      const accounts = (config.accounts || []).filter((a) => a.enabled !== false);
      if (accounts.length === 0) return { ok: false, message: '配置里没有启用账号' };
      // 构建逐封队列：把每封邮件转成 scheduler 认识item（复用它per-account 队列 + tick
    if (scheduler.running) {
        return { ok: false, message: '已有群发任务在运行中，为避免重置队列已拒绝本次构建。请先在原窗pause/stop 再来', running: true, started: false };
      }
      const built = await scheduler.buildQueuesCurated(emails, accounts, { namedMacros: activeNamedMacros() });
      const st = scheduler.status();
      const wantPreview = args.preview !== false;
      const wantConfirm = args.confirm === true;
      const previewSamples = (emails.slice(0, 3)).map((e) => ({ to: e.email, subject: e.subject, textPreview: String(e.bodyText || '').slice(0, 150) }));
      const batchLines = (st.deferredBatches || []).map((b) => {
        const d = new Date(b.dueAt);
        return `  ${d.getMonth() + 1}-${d.getDate()} 起：${b.count} 封`;
      }).join('\n');
      const batchNote = st.pendingBatchTotal ? `\n同公司分批：今日 ${st.totalQueued} 封，后续 ${st.pendingBatchTotal} 封\n${batchLines}` : '';
      if (wantPreview && !wantConfirm) {
        return {
          ok: true,
          message: `逐封定制队列已构${st.totalQueued} 封（${accounts.length} 账号）。抽样：\n` + previewSamples.map((s) => `  ${s.to} ${s.subject}`).join('\n') + batchNote + '\n确认后传 confirm=true 放行',
          queued: st.totalQueued,
          previewSamples,
          started: false,
        };
      }
      scheduler.start();
      return { ok: true, message: `已放行：${st.totalQueued} 封逐封定制开始发{batchNote}`, queued: st.totalQueued, previewSamples, started: true };
    },
  }));

  // --- S4: 配置发送账号（写入插件配置 + 密码存保险箱---
  const disposeConfigAccounts = reg(defineTool({
    name: 'email_blaster_config_accounts',
    description: '配置发送账号池（写入插件配置，不含密码）。每项含 email/zone/dailyLimit；zone=gz(广州)/hk(香港)。可同时把 SMTP 密码存进凭据保险箱（不入配置）',
    parameters: {
      accounts: {
        type: 'array',
        description: '账号数组，每{email, zone, dailyLimit}',
        items: { type: 'object', additionalProperties: true },
      },
      passwords: {
        type: 'array',
        description: '可选：密码数组，每{email, password}，存入凭据保险箱',
        items: { type: 'object', additionalProperties: true },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          savedAccounts: { type: 'number' },
          savedPasswords: { type: 'number' },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message }];
      },
    },
    async execute(args) {
      const accounts = Array.isArray(args.accounts) ? args.accounts : [];
      if (accounts.length === 0) return { ok: false, message: 'accounts 为空' };
      const normalized = accounts.map((a) => ({
        email: String(a.email || '').trim(), // 保留原始大小写（腾讯 SES 用户名大小写敏感u{FFFD}?
    zone: a.zone === 'hk' ? 'hk' : 'gz',
        dailyLimit: Number(a.dailyLimit) || 1000,
        smtpPort: Number(a.smtpPort) || 465,
        enabled: a.enabled !== false,
      })).filter((a) => a.email);
      // 写配置（configEditor，会重启插件生效
    const entry = ctx.fiber?.entry;
      const editor = ctx.get('configEditor');
      if (entry === undefined || editor === undefined) return { ok: false, message: '此环境无配置编辑器，无法保存配置' };
      await editor.edit(entry, (current) => ({ ...current, accounts: normalized }));
      // 存密
    let savedPasswords = 0;
      const passwords = Array.isArray(args.passwords) ? args.passwords : [];
      for (const p of passwords) {
        const email = String(p.email || '').trim();
        const password = p.password;
        if (!email || !password) continue;
        if (!normalized.some((a) => a.email.toLowerCase() === email.toLowerCase())) continue;
        await saveSmtpPassword(ctx, email, password);
        savedPasswords += 1;
      }
      return { ok: true, message: `已配${normalized.length} 个账号（配置写入后重启插件生效）| 已存密码 ${savedPasswords} 个到凭据保险箱`, savedAccounts: normalized.length, savedPasswords };
    },
  }));

  // --- S4: SMTP 账号凭据管理（存 DSH 凭据保险箱） ---
  const disposeAccounts = reg(defineTool({
    name: 'email_blaster_accounts',
    description: '管理发信账号SMTP 密码（存 DSH 凭据保险箱，不入配置）。支save（存/改密码）、status（查看各账号密码已配置情况）、delete（删除某账号密码）',
    parameters: {
      action: { type: 'string', enum: ['save', 'status', 'delete'], description: 'save=保存/更新密码; status=查看配置状态; delete=删除某账号密码' },
      email: { type: 'string', description: '发信邮箱地址（如 sale@domain.com）' },
      password: { type: 'string', description: 'SMTP 密码（仅 action=save 时需要）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          configured: { type: 'array', items: { type: 'object', additionalProperties: true } },
          totalConfigured: { type: 'number' },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message || (value.ok ? 'ok' : 'failed') }];
      },
    },
    async execute(args) {
      const email = String(args.email || '').trim().toLowerCase();
      if (args.action === 'save') {
        if (!email || !args.password) return { ok: false, message: 'save 需email + password' };
        await saveSmtpPassword(ctx, email, args.password);
        const configured = [];
        for (const a of config.accounts || []) {
          if (await hasSmtpPassword(ctx, a.email)) configured.push({ email: a.email, zone: a.zone });
        }
        return { ok: true, message: `已保${email} SMTP 密码（凭据保险箱）`, configured, totalConfigured: configured.length };
      }
      if (args.action === 'delete') {
        if (!email) return { ok: false, message: 'delete 需email' };
        await deleteSmtpPassword(ctx, email);
        return { ok: true, message: `已删${email} SMTP 密码` };
      }
      // status（默认）
      const configured = [];
      for (const a of config.accounts || []) {
        if (await hasSmtpPassword(ctx, a.email)) configured.push({ email: a.email, zone: a.zone, host: smtpHostForZone(a.zone), port: SMTP_PORT });
      }
      return {
        ok: true,
        message: `账号配置: ${configured.length}/${(config.accounts || []).length} 已存密码 | 未配 ${(config.accounts || []).map((a) => a.email).filter((e) => !configured.some((c) => c.email === e)).join(', ') || '无'}`,
        configured,
        totalConfigured: configured.length,
      };
    },
  }));

  // --- S5: 测试发送（单发，验SES 通道 + 凭据---
  const disposeTestSend = reg(defineTool({
    name: 'email_blaster_test_send',
    description: '用指定发信账号发1 封测试邮件（验证 SMTP 凭据与通道连通性）。典型用法：首次配置账号后，发到自己的邮箱确认能送达。',
    parameters: {
      email: { type: 'string', description: '发信账号（须save 过密码）' },
      to: { type: 'string', description: '收件人邮箱（建议先用测试箱，如自己的 QQ 邮箱）' },
      subject: { type: 'string', description: '主题（默认 "email-blaster test"）' },
      body: { type: 'string', description: '正文（纯文本，默认一行说明）' },
      replyTo: { type: 'string', description: '可选：本次测试的回复地址（不填则用插件配置里的 replyTo）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message }];
      },
    },
    async execute(args) {
      const rawEmail = String(args.email || '').trim();
      const account = (config.accounts || []).find((a) => a.email.toLowerCase() === rawEmail.toLowerCase());
      const email = account ? account.email : rawEmail;
      const password = await readSmtpPassword(ctx, email);
      if (!account) return { ok: false, message: `账号 ${rawEmail} 不在配置中（请先在配置里accounts）` };
      if (!password) return { ok: false, message: `账号 ${email} 未保SMTP 密码（先 email_blaster_accounts save）` };
      const smtpCfg = {
        host: smtpHostForZone(account.zone),
        port: SMTP_PORT,
        user: email,
        password,
        replyTo: args.replyTo || config.replyTo || '',
        listUnsubscribe: config.listUnsubscribe || '',
        to: args.to,
        subject: args.subject || 'email-blaster test',
        text: args.body || 'This is a test message from email-blaster.',
        html: '',
      };
      const result = await sendEmail(smtpCfg);
      return result.ok
        ? { ok: true, message: `${email} ${args.to} 发送成功（SES 通道 OK）` }
        : { ok: false, message: `发送失 ${result.error}` };
    },
  }));

  // --- S6: 群发任务（构建队+ 预览+ 确认放行---
  const disposeSend = reg(defineTool({
    name: 'email_blaster_send',
    description: '用已导入的宏素材和名单构建群发队列并按账号分配。默认只构建 + 抽样预览（不实际发送）；用户确认后confirm=true 才启动后台调度。发送遵循配置节奏（随机间隔/每批休息/工作日窗每账号日配额）。',
    parameters: {
      limit: { type: 'number', description: '可选：只取N 个收件人（测试用小批量）' },
      append: { type: 'boolean', description: '可选：追加到已有未发送队列（续发），默认重建' },
      preview: { type: 'boolean', description: '默认 true：只构建队列并返回 3 封抽样预览，不启动发送）' },
      confirm: { type: 'boolean', description: '默认 false：设true 表示已确认预览，启动后台发送）' },
      sendAt: { type: 'string', description: '可选：定时发送时间（ISO "YYYY-MM-DD HH:mm"）。队列立即构建，到点自动放行；不填则确认后立刻发' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          queued: { type: 'number' },
          deferred: { type: 'number' },
          batchPlan: { type: 'array', items: { type: 'object', additionalProperties: true } },
          accounts: { type: 'number' },
          previewSamples: { type: 'array', items: { type: 'object', additionalProperties: true } },
          started: { type: 'boolean' },
          scheduled: { type: 'boolean' },
          scheduledAt: { type: 'string' },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message }];
      },
    },
    async execute(args) {
      if (!slotPool) return { ok: false, message: '请先 email_blaster_import_macros 导入宏素材' };
      if (!recipientList || recipientList.length === 0) return { ok: false, message: '请先 email_blaster_import_recipients 导入名单' };
      const accounts = (config.accounts || []).filter((a) => a.enabled !== false);
      if (accounts.length === 0) return { ok: false, message: '配置里没有启用账号（accounts）' };
      const wantPreview = args.preview !== false;
      const wantConfirm = args.confirm === true;

      // 多窗口互斥：已有任务在跑时，任何非「追加」的构建都会重置队列/游标
    // 第二个窗口误点确认会导致重复发送或丢进度。这里直接拒绝
    if (scheduler.running && !args.append) {
        return { ok: false, message: '已有群发任务在运行中，为避免重置队列已拒绝本次构建。请先在原窗pause/stop，或改用 append=true 续发', running: true, started: false };
      }

      // 构建（或追加）队列：指定了「发送模板」就用模板当正文版式，否则退回内置纯文本版式
      const recips = args.limit ? recipientList.slice(0, Math.max(1, Number(args.limit))) : recipientList;
      const tpl = activeTemplate();
      await scheduler.buildQueues(recips, slotPool, accounts, {
        subjectTemplate: tpl && String(tpl.subject || '').trim() ? String(tpl.subject) : '%Title%',
        bodyTemplate: tpl && String(tpl.html || '').trim()
          ? String(tpl.html)
          : `Hi {{fullname}},\n\n%Opening%\n\n%Line1%\n\n%Line2%\n\n%Line3%\n\n%Line4%\n\n%Closing%\n\nBest regards,`,
        signatureHtml: config.signatureHtml,
        signatureText: config.signatureText,
        namedMacros: activeNamedMacros(),
      }, Boolean(args.append));
      const st = scheduler.status();

      // 抽样预览：从各账号队列头部未发送项里取最3
    const previewSamples = [];
      const seen = new Set();
      for (const a of accounts) {
        const q = scheduler.queues[a.email] || [];
        const start = scheduler.cursors[a.email] || 0;
        for (let i = start; i < q.length && previewSamples.length < 3; i++) {
          if (seen.has(q[i].to)) continue;
          seen.add(q[i].to);
          previewSamples.push({ to: q[i].to, account: q[i].account, subject: q[i].subject, textPreview: String(q[i].text).slice(0, 200) });
        }
      }

      // 预览模式（默认）：不启动，返回抽样供确认
      const batchLines = (st.deferredBatches || []).map((b) => {
        const d = new Date(b.dueAt);
        return `  ${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 起：${b.count} 封`;
      }).join('\n');
      const batchNote = st.pendingBatchTotal
        ? `\n同公司分批（每域${st.domainMaxPerWindow} / ${st.domainWindowHours} 小时）：今日 ${st.totalQueued} 封，后续 ${st.pendingBatchTotal} 封\n${batchLines}`
        : '';
      if (wantPreview && !wantConfirm) {
        return {
          ok: true,
          message: `队列已构${st.totalQueued} 封（${accounts.length} 个账号）。抽样预${previewSamples.length} 封，请确认后confirm=true 放行：\n` + previewSamples.map((s) => `  [${s.account}] ${s.to} ${s.subject}`).join('\n') + batchNote,
          queued: st.totalQueued,
          deferred: st.pendingBatchTotal || 0,
          batchPlan: st.deferredBatches || [],
          accounts: accounts.length,
          previewSamples,
          started: false,
        };
      }

      // 定时发送：队列已建好，交给 tick 到点放行
      const at = parseSendAt(args.sendAt);
      if (wantConfirm && at && at > Date.now() + 5000) {
        pendingStartAt = at;
        writePrefs({ pendingStartAt: at });
        return {
          ok: true,
          message: `队列已构${st.totalQueued} 封（${accounts.length} 个账号），定时到 ${fmtLocal(at)} 自动开始发{batchNote}`,
          queued: st.totalQueued,
          deferred: st.pendingBatchTotal || 0,
          batchPlan: st.deferredBatches || [],
          accounts: accounts.length,
          previewSamples,
          started: false,
          scheduled: true,
          scheduledAt: new Date(at).toISOString(),
        };
      }

      // 确认放行 / 显式关预
    scheduler.start();
      return { ok: true, message: `已确认放行：队列 ${st.totalQueued} 封，${accounts.length} 个账号，后台开始发{batchNote}`, queued: st.totalQueued, deferred: st.pendingBatchTotal || 0, batchPlan: st.deferredBatches || [], accounts: accounts.length, previewSamples, started: true };
    },
  }));

    // --- S6: 群发状态查询 ---
  const disposeSendStatus = reg(defineTool({
    name: 'email_blaster_send_status',
    description: '查询群发任务当前进度：每账号已发/剩余、全局速率、运行状态、今日已发数。',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          running: { type: 'boolean' },
          paused: { type: 'boolean' },
          startedAt: { type: 'number' },
          stoppedAt: { type: 'number' },
          perAccount: { type: 'array', items: { type: 'object', additionalProperties: true } },
          totalQueued: { type: 'number' },
          totalDone: { type: 'number' },
          sentTotal: { type: 'number' },
          failedTotal: { type: 'number' },
          cooldownSkipped: { type: 'number' },
          domainCircuitSkipped: { type: 'number' },
          blocklistSkipped: { type: 'number' },
          blocklistSize: { type: 'number' },
          repeatPolicy: { type: 'string' },
          contactedTotal: { type: 'number' },
          contactedSkipped: { type: 'number' },
          spamBlocked: { type: 'number' },
          activeDomainCircuits: { type: 'array', items: { type: 'object', additionalProperties: true } },
          domainThrottled: { type: 'array', items: { type: 'string' } },
          domainMaxPerWindow: { type: 'number' },
          domainWindowHours: { type: 'number' },
          deferredBatches: { type: 'array', items: { type: 'object', additionalProperties: true } },
          pendingBatchTotal: { type: 'number' },
          batchStats: { type: 'array', items: { type: 'object', additionalProperties: true } },
          remaining: { type: 'number' },
          accountHealth: { type: 'array', items: { type: 'object', additionalProperties: true } },
          errorSummary: { type: 'object', additionalProperties: true },
        },
      },
      render(args, value) {
        if (!value.ok) return [{ type: 'text', text: value.error || '查询失败' }];
        const lines = (value.perAccount || []).map((a) => `  ${a.email}: ${a.done}/${a.queued}${a.queued ? ' 待发' : ''}`).join('\n');
        const halted = (value.accountHealth || []).map((h) => `\n  ${h.email}: ${h.category} ${h.advice}`).join('');
        const errEntries = Object.entries(value.errorSummary?.byCategory || {});
        const errs = errEntries.length ? ` | 错误分类: ${errEntries.map(([k, v]) => `${k}×${v}`).join(', ')}` : '';
        const circuits = (value.activeDomainCircuits || []).map((c) => `\n  ${c.domain}: 熔断中，${c.minutesLeft} 分钟`).join('');
      const guards = `冷却跳过 ${value.cooldownSkipped || 0} / 熔断 ${value.domainCircuitSkipped || 0} / 黑名单 ${value.blocklistSkipped || 0} / 已联系跳过 ${value.contactedSkipped || 0} / 自检拦截 ${value.spamBlocked || 0} / 黑名单规模 ${value.blocklistSize || 0}`;
        const repeat = value.repeatPolicy === 'forever'
          ? `\n重复策略: 永不重复（历史已联系 ${value.contactedTotal || 0} 个地址）`
          : '';
        const throttled = (value.domainThrottled || []).length
          ? `\n  同公司配额已 ${value.domainThrottled.join(', ')}（每 ${value.domainMaxPerWindow} / ${value.domainWindowHours} 小时 / 域名）`
          : '';
        const batches = (value.deferredBatches || []).length
          ? '\n同公司分 ' + value.deferredBatches.map((b) => {
            const d = new Date(b.dueAt);
            const day = `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
            return `${day} 起发 ${b.count} 封${b.orgs?.length ? `（${b.orgs.slice(0, 3).join('/')}${b.orgs.length > 3 ? ' 等' : ''}）` : ''}`;
          }).join('\n')
          : '';
        const bs = (value.batchStats || []).filter((b) => b.queued).length
          ? '\n按批 ' + value.batchStats.filter((b) => b.queued).map((b) => `第 ${b.batch + 1} 批 ${b.sent}/${b.queued}`).join(' | ')
          : '';
      return [{ type: 'text', text: `群发状态: ${value.running ? (value.paused ? '暂停' : '发送中') : '未运行'} | 已完成 ${value.sentTotal} 失败 ${value.failedTotal} 剩余 ${value.remaining}${errs}\n防护: ${guards}${repeat}${throttled}${batches}${bs}\n${lines}${halted}${circuits}` }];
      },
    },
    async execute() {
      const s = scheduler.status();
      return { ok: true, ...s };
    },
  }));

  // --- S6: 群发控制（暂继续/停止---
  const disposeSendControl = reg(defineTool({
    name: 'email_blaster_send_control',
    description: '控制群发调度器：pause 暂停 / resume 继续 / stop 停止（已发记录保留，可续发）。',
    parameters: {
      action: { type: 'string', enum: ['pause', 'resume', 'stop'], description: 'pause=暂停; resume=继续; stop=停止' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          running: { type: 'boolean' },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message }];
      },
    },
    async execute(args) {
      if (args.action === 'pause') { scheduler.pause(); return { ok: true, message: '已暂停发送', running: false }; }
      if (args.action === 'resume') { scheduler.resume(); scheduler.running = true; return { ok: true, message: '已继续发送', running: true }; }
      scheduler.stop(); return { ok: true, message: '已停止发送（可用 append 续发）', running: false };
    },
  }));

  // --- S8: 错误诊断（分类统+ 恢复账号--
  const disposeErrors = reg(defineTool({
    name: 'email_blaster_errors',
    description: '查看发送失败的错误分类统计与被停用账号，并可恢复账号。错误分类来自双1&1 SMTP 错误知识库：auth/quota/rate/spam-content/recipient/dns-tls/transient。',
    parameters: {
      action: { type: 'string', enum: ['status', 'resume', 'unblock'], description: 'status=查看统计（默认）; resume=恢复被停用的账号; unblock=解除收件地址永久黑名单（不填 email 则清空全部）' },
      email: { type: 'string', description: 'resume=要恢复的账号邮箱；unblock=要解除黑名单的收件地址' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          total: { type: 'number' },
          byCategory: { type: 'object', additionalProperties: true },
          byAction: { type: 'object', additionalProperties: true },
          haltedAccounts: { type: 'array', items: { type: 'object', additionalProperties: true } },
          recentErrors: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message }];
      },
    },
    async execute(args) {
      if (args.action === 'resume') {
        if (!args.email) return { ok: false, message: 'resume 需要提email 参数' };
        const done = scheduler.resumeAccount(args.email);
        return { ok: done, message: done ? `已恢复账${args.email}（可继续发送）` : `账号 ${args.email} 不在停用列表或无需恢复` };
      }
      if (args.action === 'unblock') {
        const n = scheduler.unblock(args.email || '');
        await scheduler.saveBlocklist();
        return {
          ok: true,
          message: args.email ? `已解除黑名单：${args.email}` : `已清空全部黑名单（${n} 个地址）`,
        };
      }
      const st = scheduler.status();
      const es = st.errorSummary || { total: 0, byCategory: {}, byAction: {} };
      const halted = st.accountHealth || [];
      const recent = (scheduler.errorLog || []).slice(-10).reverse().map((e) => ({
        account: e.account, to: e.to, category: e.category, action: e.action, advice: e.advice, error: String(e.error).slice(0, 160),
      }));
      const catLine = Object.entries(es.byCategory || {}).map(([k, v]) => `${k}×${v}`).join(', ') || '无';
      const haltLine = halted.map((h) => `\n  ${h.email}: ${h.category} ${h.advice}`).join('') || '\n  无';
      const circuits = (st.activeDomainCircuits || []).map((c) => `\n  ${c.domain}: 熔断中，${c.minutesLeft} 分钟后解除`).join('') || '\n  无';
      return {
        ok: true,
        message: `失败统计: ${es.total || 0} | 按类别 ${catLine}\n停用账号:${haltLine}\n域名熔断:${circuits}\n永久黑名单 ${st.blocklistSize || 0} 个地址 | 本次跳过: 冷却 ${st.cooldownSkipped || 0} / 熔断 ${st.domainCircuitSkipped || 0} / 黑名单 ${st.blocklistSkipped || 0}\n（恢复账号用 action=resume email=账号；解除黑名单用 action=unblock email=地址）`,
        total: es.total || 0,
        byCategory: es.byCategory || {},
        byAction: es.byAction || {},
        haltedAccounts: halted,
        recentErrors: recent,
      };
    },
  }));

  // --- S9: 发送前垃圾词自检（本地打分，block 级不发）---
  const disposeSpamCheck = reg(defineTool({
    name: 'email_blaster_spam_check',
    description: '发送前垃圾词自检：检查主正文/当前队列的风险分（词+ 结构特征），返回 pass/warn/block 与命中项。可用于单封试写，也可传 queue=true 体检整个待发队列。',
    parameters: {
      subject: { type: 'string', description: '主题（单封检查时用）' },
      text: { type: 'string', description: '纯文本正文（单封检查时用）' },
      html: { type: 'string', description: 'HTML 正文（单封检查时用）' },
      queue: { type: 'boolean', description: 'true=体检当前队列里所有待发邮件（忽略 subject/text/html）' },
      limit: { type: 'number', description: '体检队列时的抽样上限（默认 200）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          score: { type: 'number' },
          level: { type: 'string' },
          hits: { type: 'array', items: { type: 'object', additionalProperties: true } },
          batch: { type: 'object', additionalProperties: true },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message }];
      },
    },
    async execute(args) {
      if (args.queue) {
        const limit = Math.max(1, Number(args.limit) || 200);
        const mails = [];
        for (const a of scheduler.accounts || []) {
          const q = scheduler.queues[a.email] || [];
          const start = scheduler.cursors[a.email] || 0;
          for (let i = start; i < q.length && mails.length < limit; i++) {
            const it = q[i];
            mails.push({ to: it.to, subject: it.subject, text: it.text, html: it.html });
          }
        }
        if (mails.length === 0) return { ok: false, message: '队列为空（先 build 队列或已发完）' };
        const b = checkBatch(mails, { blockThreshold: spamCfg.blockThreshold, warnThreshold: spamCfg.warnThreshold });
        const samples = [...(b.blockedSamples || []), ...(b.warnedSamples || [])].slice(0, 5)
          .map((s) => `  [${s.level}] ${s.to} ${s.hits.slice(0, 3).map((h) => h.term).join('、')}`).join('\n');
        return {
          ok: true,
          message: `队列体检 ${b.total} 封：通过 ${b.passed} / 警告 ${b.warned} / 拦截 ${b.blocked}\n${samples || '  无风险项'}`,
          score: b.blocked ? b.blockedSamples[0]?.score ?? 0 : 0,
          level: b.blocked ? 'block' : b.warned ? 'warn' : 'pass',
          hits: [],
          batch: { total: b.total, passed: b.passed, warned: b.warned, blocked: b.blocked },
        };
      }
      const r = checkEmail({ subject: args.subject || '', text: args.text || '', html: args.html || '' },
        { blockThreshold: spamCfg.blockThreshold, warnThreshold: spamCfg.warnThreshold });
      const hitLines = r.hits.slice(0, 8).map((h) => `  ${h.term} (+${h.weight}${h.field === 'template' ? ' 模板硬伤' : ''})`).join('\n');
      return {
        ok: true,
        message: `${r.level.toUpperCase()} | ${r.advice}${hitLines ? `\n命中:\n${hitLines}` : ''}`,
        score: r.score,
        level: r.level,
        hits: r.hits,
      };
    },
  }));

  // --- S9: 退/ 退订自动回收（IMAP 扫描 / 本地 .eml 导入--
  const disposeRecycle = reg(defineTool({
    name: 'email_blaster_recycle',
    description: '退退订自动回收：IMAP 邮箱或本.eml 文件识别退信（软）与退订请求，把硬退信与退订地址写进永久黑名单，避免继续发（SES 退信率8% 会停发）。',
    parameters: {
      action: { type: 'string', enum: ['scan', 'import', 'status', 'save-password'], description: 'scan=IMAP 拉未读并回收; import=从本地文文件原文回收; status=查看黑名单来源统 save-password=保存 IMAP 密码到凭据保险箱' },
      user: { type: 'string', description: 'save-password 时的 IMAP 用户名（通常就是邮箱地址）' },
      password: { type: 'string', description: 'save-password 时的 IMAP 密码/授权码（只写不读）' },
      filePath: { type: 'string', description: 'import：单.eml 文件路径' },
      folder: { type: 'string', description: 'importeml 文件夹路径（最多读 200 个）' },
      raw: { type: 'string', description: 'import：直接贴一.eml 原文' },
      mailbox: { type: 'string', description: 'scan：邮箱文件夹（默认用配置，INBOX）' },
      maxMessages: { type: 'number', description: 'scan：本次最多处理多少封未读（默认配置值）' },
      dryRun: { type: 'boolean', description: 'true=只分析不写黑名单（默认 false）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          scanned: { type: 'number' },
          hardBounces: { type: 'array', items: { type: 'object', additionalProperties: true } },
          softBounces: { type: 'array', items: { type: 'object', additionalProperties: true } },
          unsubscribes: { type: 'array', items: { type: 'object', additionalProperties: true } },
          blocked: { type: 'array', items: { type: 'object', additionalProperties: true } },
          ignored: { type: 'number' },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: value.message }];
      },
    },
    async execute(args) {
      const action = args.action || 'status';
      const ownAddresses = (config.accounts || []).map((a) => a.email);

      if (action === 'save-password') {
        if (!args.user || !args.password) return { ok: false, message: 'save-password 需user password' };
        await saveImapPassword(ctx, args.user, args.password);
        return { ok: true, message: `已保存 IMAP 密码：${args.user}（凭据保险箱，不入配置）` };
      }

      if (action === 'status') {
        const bl = scheduler.blocklist || {};
        const byCode = {};
        for (const v of Object.values(bl)) {
          const k = v?.sesCode || 'unknown';
          byCode[k] = (byCode[k] || 0) + 1;
        }
        const parts = Object.entries(byCode).map(([k, v]) => `${k}×${v}`).join(', ') || '无';
        const rec = config.recycling || {};
        const hasPw = rec.user ? await hasImapPassword(ctx, rec.user) : false;
        return {
          ok: true,
          message: `永久黑名单 ${Object.keys(bl).length} 个地址（${parts}）\n收信通道: ${rec.host ? `${rec.user || '?'}@${rec.host}:${rec.port || 993}/${rec.mailbox || 'INBOX'}` : '未配置'}` +
            `${rec.host ? (hasPw ? ' | 密码已保存' : ' | 密码未保存（action=save-password）') : ''}`,
          scanned: 0,
          hardBounces: [],
          softBounces: [],
          unsubscribes: [],
          blocked: [],
          ignored: 0,
        };
      }

      // 收集待分析的信件
      let messages = [];
      let source = '';
      if (action === 'scan') {
        const rec = config.recycling || {};
        if (!rec.host || !rec.user) return { ok: false, message: '未配recycling.host / recycling.user（先在配置里填写 IMAP 服务器与账号' };
        const password = await readImapPassword(ctx, rec.user);
        if (!password) return { ok: false, message: `IMAP 密码未保存：${rec.user}（先 action=save-password）` };
        let client;
        try {
          client = await ImapClient.connect({ host: rec.host, port: rec.port || 993, user: rec.user, pass: password });
          const got = await fetchUnseenMessages(client, {
            mailbox: args.mailbox || rec.mailbox || 'INBOX',
            maxMessages: Number(args.maxMessages) || rec.maxMessages || 50,
            markSeen: rec.markSeen === true,
          });
          messages = got.messages;
          source = `IMAP ${rec.host}/${args.mailbox || rec.mailbox || 'INBOX'} 未读 ${got.total} 封，${messages.length} 封`;
          if (got.errors.length) source += `（${got.errors.length} 封拉取失败）`;
        } catch (err) {
          return { ok: false, message: `IMAP 扫描失败{err?.message || err}` };
        } finally {
          try { await client?.logout(); } catch { /* 忽略 */ }
        }
      } else {
        // import
        // 允许用户直接粘贴退信正文（没有邮件头）。缺头时按「手工导入的退信」补一个头
    // 这样粘贴一`550 5.1.1 <a@b.com>: user unknown` 也能被识别并拉黑
    const BOUNCE_HINT = /(55[0-4]\b|4\d{2}\s+\d\.\d\.\d|undeliver|delivery status|user unknown|recipient not found|拒绝接收|拒收|不存在|退信|投递失败|无法投递)/i;
        const asMessage = (text) => {
          const head = String(text).slice(0, 800);
          const hasHeaders = /^\s*(from|to|subject|date|return-path|mime-version|content-type):/im.test(head);
          return parseEml(hasHeaders || !BOUNCE_HINT.test(text)
            ? text
            : `From: MAILER-DAEMON <postmaster@import.local>\nSubject: 手工导入的退信通知\n\n${text}`);
        };
        const files = [];
        if (args.raw) messages.push(asMessage(args.raw));
        if (args.filePath) files.push(args.filePath);
        if (args.folder) {
          let names = [];
          try { names = readdirSync(args.folder).filter((n) => /\.(eml|txt)$/i.test(n)).slice(0, 200); } catch (err) {
            return { ok: false, message: `读取文件夹失败：${err?.message || err}` };
          }
          for (const n of names) files.push(join(args.folder, n));
        }
        for (const f of files) {
          try { messages.push(asMessage(readFileSync(f, 'utf8'))); } catch { /* 跳过坏文*/ }
        }
        if (messages.length === 0) return { ok: false, message: '没有可分析的信件（给 filePath / folder / raw 之一）' };
        source = `本地文件 ${messages.length} 封`;
      }

      const report = await recycleMessages(messages, {
        scheduler,
        ownAddresses,
        dryRun: args.dryRun === true,
      });
      const line = (arr) => arr.slice(0, 8).map((e) => `  ${e.addresses.join(', ') || '(未取到地址)'} ${e.reason}`).join('\n');
      const blockedLines = report.blocked.slice(0, 10).map((b) => `  ${b.email} ${b.reason}`).join('\n');
      const msg = [
        `回收 ${source}：硬退${report.hardBounces.length} / 软退${report.softBounces.length} / 退${report.unsubscribes.length} / 无关 ${report.ignored}`,
        report.blocked.length ? `新增黑名${report.blocked.length} 个：\n${blockedLines}` : (args.dryRun ? '（dryRun，未写黑名单）' : '无新增黑名单'),
        report.hardBounces.length ? `硬退信：\n${line(report.hardBounces)}` : '',
        report.unsubscribes.length ? `退订：\n${line(report.unsubscribes)}` : '',
        report.softBounces.length ? `软退信（保留，稍后重试）：\n${line(report.softBounces)}` : '',
      ].filter(Boolean).join('\n');
      return {
        ok: true,
        message: msg,
        scanned: report.scanned,
        hardBounces: report.hardBounces,
        softBounces: report.softBounces,
        unsubscribes: report.unsubscribes,
        blocked: report.blocked,
        ignored: report.ignored,
      };
    },
  }));

  // ===== S10: 可视化面Host API =====
  // 浏览器同fetch（profile Host 侧插件都这么做）；路由受浏览器认证把关
    const sendJson = (res, status, value) => {
    try {
      const body = JSON.stringify(value);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(body);
    } catch { try { res.end(); } catch { /* ignore */ } }
  };
  const readJsonBody = (req) => new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 8 * 1024 * 1024) { req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });

  const callTool = async (name, args) => {
    const def = toolDefs.get(name);
    if (!def || typeof def.execute !== 'function') throw new Error(`工具未注 ${name}`);
    const value = await def.execute(args || {}, undefined);
    return value && typeof value === 'object' ? value : { ok: true, value };
  };

  const saveSettingsPatch = async (patch = {}) => {
    const entry = ctx.fiber?.entry;
    const editor = ctx.get('configEditor');
    if (entry === undefined || editor === undefined) return { ok: false, message: '此环境无配置编辑器' };
    await editor.edit(entry, (current) => {
      const next = { ...current };
      if (patch.scheduling) next.scheduling = { ...(current.scheduling || {}), ...patch.scheduling };
      if (patch.spamCheck) next.spamCheck = { ...(current.spamCheck || {}), ...patch.spamCheck };
      if (patch.recycling) next.recycling = { ...(current.recycling || {}), ...patch.recycling };
      for (const k of ['replyTo', 'listUnsubscribe', 'signatureHtml', 'signatureText']) {
        if (patch[k] !== undefined) next[k] = String(patch[k] || '');
      }
      return next;
    });
    return { ok: true, message: '设置已保存，插件重载后生效' };
  };

  // 发送前图片体检：逐张 HEAD 检查正文里的 <img src>，打不开的当场报出来。
  // 背景：外链图片可能是「只有你自己浏览器能打开」的私链（如 QQ 空间相册），
  // 发出去收件人看到的是空白，而发送不可撤销，所以在预览/测试阶段就要暴露。
  const extractImgSrcs = (html) => {
    const out = [];
    const re = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const u = String(m[1] ?? m[2] ?? '').trim();
      if (u && out.indexOf(u) < 0) out.push(u);
    }
    return out;
  };
  const checkImages = async (urls) => {
    const list = (urls || []).slice(0, 8);
    if (!list.length) return [];
    return Promise.all(list.map(async (url) => {
      if (/^data:/i.test(url) || /^cid:/i.test(url)) return { url, ok: true, status: 0, type: 'inline' };
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      try {
        const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctl.signal, headers: { Range: 'bytes=0-1024' } });
        const type = String(res.headers.get('content-type') || '');
        const ok = res.ok && (/^image\//i.test(type) || !type);
        return { url, ok, status: res.status, type };
      } catch (err) {
        return { url, ok: false, status: 0, type: '', error: String(err.message || err) };
      } finally {
        clearTimeout(timer);
      }
    }));
  };

  // ===== 编辑页底部「发送栏」：工作分组 选人，勾选账号建队列 =====
  const resolveEditorTpl = (p) => {
    let subject = String(p.subject || '');
    let html = String(p.html || '');
    let templateId = '';
    let templateName = '';
    if (p.templateId) {
      const t = readTemplates().find((x) => x.id === String(p.templateId));
      if (!t) throw new Error('模板不存在（可能已被删除）');
      if (!html.trim()) html = String(t.html || '');
      if (!subject.trim()) subject = String(t.subject || '');
      templateId = t.id;
      templateName = String(t.name || '');
    }
    return { subject: subject.trim() || '%Title%', html, templateId, templateName };
  };
  const panelPreviewBatch = async (p) => {
    let tpl;
    try { tpl = resolveEditorTpl(p); } catch (err) { return { ok: false, error: err.message }; }
    if (!String(tpl.html || '').trim()) return { ok: false, error: '正文是空的：先在编辑器里写内容' };
    const wb = recipStore.workbooks.find((w) => w.id === String(p.workbookId || ''))
      || recipStore.workbooks.find((w) => w.id === recipStore.active.workbookId)
      || recipStore.workbooks[0] || null;
    if (!wb) return { ok: false, error: '还没有导入名单：先到「收件名单」页导入 Excel/CSV' };
    const groups = Array.isArray(p.groups) ? p.groups.map(String).filter(Boolean) : [];
    const recips = groups.length ? wb.list.filter((r) => groups.indexOf(groupNameOf(r)) >= 0) : wb.list.slice();
    if (!recips.length) return { ok: false, error: '选中的分组里没有收件人' };
    const wanted = Math.max(1, Math.min(50, Number(p.count) || 20));
    const n = Math.min(wanted, recips.length);
    const named = activeNamedMacros();
    const mails = [];
    for (let i = 0; i < n; i += 1) {
      const r = recips[i];
      const vars = {
        ...(r.extra || {}),
        ...r,
        name: String(r.name ?? r.fullname ?? '').trim(),
        fullname: String(r.fullname ?? r.name ?? '').trim(),
      };
      const mail = assembleEmail({}, vars, {
        subjectTemplate: tpl.subject,
        bodyTemplate: tpl.html,
        signatureHtml: config.signatureHtml,
        signatureText: config.signatureText,
        namedMacros: named,
      });
      mails.push({
        index: i + 1,
        to: String(r.email || ''),
        name: vars.name,
        company: String(r.company || ''),
        country: String(r.country || ''),
        group: groupNameOf(r),
        subject: mail.subject,
        html: mail.html,
        text: String(mail.text || ''),
      });
    }
    const leftover = Array.from(new Set(mails.flatMap((m) => [...String(m.html || '').matchAll(MACRO_TAG_RE), ...String(m.subject || '').matchAll(MACRO_TAG_RE)]).map((x) => x[1])));
    const dupSubjects = mails.length - new Set(mails.map((m) => m.subject.trim())).size;
    return {
      ok: true,
      count: mails.length,
      total: recips.length,
      workbook: wb.name,
      groups,
      mails,
      leftover,
      dupSubjects,
      message: `已渲染前 ${mails.length} 封（名单里命中 ${recips.length} 人）`
        + (leftover.length ? `；⚠ ${leftover.length} 个占位符没被替换、会原样发出：${leftover.slice(0, 5).map((x) => '%' + x + '%').join('、')}` : '')
        + (dupSubjects > 0 ? `；有 ${dupSubjects} 封主题与前面重复` : ''),
    };
  };

  const panelEditorSend = async (p, commit) => {
    let tpl;
    try { tpl = resolveEditorTpl(p); } catch (err) { return { ok: false, error: err.message }; }
    if (!tpl.html.trim()) return { ok: false, error: '正文是空的：先在设计视图里写内容，或先保存模板' };
    // 收件人：两种来源——「当前筛选」（收件名单页正在看的那份，自动跟随）/ 指定工作簿+分组
    const groups = Array.isArray(p.groups) ? p.groups.map(String).filter(Boolean) : [];
    const useView = p.source === 'view' || String(p.workbookId || '') === '__view';
    let wb = null;
    let recips = [];
    if (useView) {
      const v = recipientView;
      if (!v || !v.count) {
        return { ok: false, error: '收件名单页还没有筛选结果：先去那页筛一下，或在下面的下拉里选一本工作簿' };
      }
      const vwb = recipStore.workbooks.find((w) => w.id === v.workbookId) || null;
      if (!vwb) return { ok: false, error: '「当前筛选」对应的地址簿已不存在（可能被删了）：回收件名单页重新筛一次' };
      recips = recipFilterList(vwb.list, { filters: v.filters, q: v.q, group: v.group });
      if (!recips.length) return { ok: false, error: '「当前筛选」没有命中任何收件人' };
    } else {
      wb = recipStore.workbooks.find((w) => w.id === String(p.workbookId || ''))
        || recipStore.workbooks.find((w) => w.id === recipStore.active.workbookId)
        || recipStore.workbooks[0] || null;
      if (!wb) return { ok: false, error: '还没有导入名单：先到「收件名单」页导入 Excel/CSV' };
      recips = groups.length ? wb.list.filter((r) => groups.indexOf(groupNameOf(r)) >= 0) : wb.list.slice();
    }
    const limit = Number(p.limit) || 0;
    if (limit > 0) recips = recips.slice(0, limit);
    if (!recips.length) return { ok: false, error: '选中的分组里没有收件人' };
    const wanted = Array.isArray(p.accountEmails) ? p.accountEmails.map(String).filter(Boolean) : [];
    const accounts = (config.accounts || []).filter((a) => a.enabled !== false && (wanted.length === 0 || wanted.indexOf(String(a.email)) >= 0));
    if (!accounts.length) return { ok: false, error: '请至少勾选一个发件账号' };
    if (scheduler.running) {
      return { ok: false, error: '已有群发任务在运行中：先到「发送队列」暂停或停止，再来发新批次（避免覆盖队列）', running: true };
    }
    await scheduler.buildQueues(recips, slotPool || {}, accounts, {
      subjectTemplate: tpl.subject,
      bodyTemplate: tpl.html,
      signatureHtml: config.signatureHtml,
      signatureText: config.signatureText,
      namedMacros: activeNamedMacros(),
    }, false, { keepOthers: true, taskId });
    const st = scheduler.status();
    let taskQueued = 0;
    for (const a of usable) taskQueued += (scheduler.queues[a.email] || []).length;
    // 抽样：各账号队头最3 封（正文是各封独立随机出来的，正好用来核对宏
    const samples = [];
    for (const a of usable) {
      const q = scheduler.queues[a.email] || [];
      for (let i = 0; i < q.length && samples.length < 3; i++) {
        if (samples.some((s) => s.to === q[i].to)) continue;
        samples.push({
          to: q[i].to, account: q[i].account, subject: q[i].subject,
          html: q[i].html, text: String(q[i].text || '').slice(0, 600),
          vars: q[i].vars,
        });
      }
      if (samples.length >= 3) break;
    }
    // 发送后仍残留的宏（宏库里没有这个标识）——直接报出来，别%xxx% 原样发出
    const leftover = Array.from(new Set(
      samples.flatMap((s) => [...String(s.html || '').matchAll(MACRO_TAG_RE), ...String(s.subject || '').matchAll(MACRO_TAG_RE)]
        .map((m) => m[1])),
    ));
    // 变量检查：模板{{xxx}} 但名单里没有这一发出去是空的，先报出
    const tplVars = Array.from(new Set([...varKeysOf(tpl.subject || ''), ...varKeysOf(tpl.html || '')]));
    const knownVars = new Set(['name', 'fullname', 'company', 'country', 'email']);
    for (const r of recips.slice(0, 50)) for (const k of Object.keys(r.extra || {})) knownVars.add(k);
    const leftoverVars = tplVars.filter((k) => !knownVars.has(k));
    // 图片体检：外链图如果是私链（如 QQ 空间），收件人只能看到空白
    const imgCheck = await checkImages(extractImgSrcs(tpl.html));
    const badImgs = imgCheck.filter((x) => !x.ok);
    const imgNote = badImgs.length
      ? `\n⚠ 正文 ${badImgs.length} 张图片链接打不开，收件人会看到空白：${badImgs.slice(0, 3).map((x) => x.url.slice(0, 50)).join(' , ')}`
      : '';
    const batchLines = (st.deferredBatches || []).map((b) => {
      const d = new Date(b.dueAt);
      return `  ${d.getMonth() + 1}-${d.getDate()} 起：${b.count} 封`;
    }).join('\n');
    const batchNote = st.pendingBatchTotal
      ? `\n同公司分批（每域${st.domainMaxPerWindow} / ${st.domainWindowHours} 小时）：今日 ${st.totalQueued} 封，后续 ${st.pendingBatchTotal} 封\n${batchLines}`
      : '';
    if (!commit) {
      return {
        ok: true,
        queued: st.totalQueued,
        deferred: st.pendingBatchTotal || 0,
        batchPlan: st.deferredBatches || [],
        accounts: accounts.length,
        selectedRecipients: recips.length,
        workbook: wb
          ? workbookSummary(wb)
          : { id: '__view', name: (recipientView && recipientView.label) || '当前筛选', total: recips.length, valid: recips.length, groups: [] },
        groups,
        source: useView ? 'view' : 'workbook',
        template: { id: tpl.templateId, name: tpl.templateName, subject: tpl.subject },
        samples,
        leftover,
        leftoverVars,
        images: imgCheck,
        badImages: badImgs.length,
        started: false,
        message: `队列已构${st.totalQueued} 封（${accounts.length} 个账号，选中 ${recips.length} 人）${batchNote}`
          + (leftover.length ? `\n⚠ ${leftover.length} 个占位符没被替换、会原样发出：${leftover.slice(0, 5).map((x) => '%' + x + '%').join('、')}` : '')
          + (leftoverVars.length ? `\n模板里的变量 ${leftoverVars.slice(0, 5).map((k) => `{{${k}}}`).join(' ')} 在名单里找不到，会发成空白` : '')
          + imgNote,
      };
    }
    scheduler.start();
    beginBatch(st.totalQueued, {
      subject: tpl.subject,
      templateId: tpl.templateId,
      templateName: tpl.templateName,
    });
    return {
      ok: true,
      queued: st.totalQueued,
      deferred: st.pendingBatchTotal || 0,
      batchPlan: st.deferredBatches || [],
      accounts: accounts.length,
      samples,
      leftover,
      leftoverVars,
      started: true,
      message: `已确认放行：队列 ${st.totalQueued} 封，${accounts.length} 个账号，后台开始发{batchNote}`,
    };
  };

  const panelState = async () => {
    const st = scheduler.status();
    const accountsCfg = Array.isArray(config.accounts) ? config.accounts : [];
    const accounts = [];
    for (const a of accountsCfg) {
      const email = String(a.email || '');
      accounts.push({
        email,
        zone: a.zone === 'hk' ? 'hk' : 'gz',
        dailyLimit: Number(a.dailyLimit) || 1000,
        smtpPort: Number(a.smtpPort) || 465,
        enabled: a.enabled !== false,
        hasPassword: await hasSmtpPassword(ctx, email),
        sentToday: dailySentByAccount[email] || 0,
        health: (st.accountHealth || []).find((x) => x.email === email) || null,
      });
    }
    const macroCounts = slotPool
      ? Object.fromEntries(Object.entries(slotPool).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0]))
      : null;
    const blockEntries = Object.entries(scheduler.blocklist || {});
    return {
      ok: true,
      version: '0.5.0',
      workDir,
      accounts,
      settings: {
        replyTo: config.replyTo || '',
        listUnsubscribe: config.listUnsubscribe || '',
        hasSignature: Boolean(config.signatureHtml || config.signatureText),
        signatureText: config.signatureText || '',
        signatureHtml: config.signatureHtml || '',
        scheduling: config.scheduling || {},
        spamCheck: config.spamCheck || {},
        recycling: config.recycling || {},
      },
      macros: {
        loaded: Boolean(slotPool),
        counts: macroCounts,
        slots: slotPool ? Object.keys(slotPool) : [],
        files: listMacroFiles(),
      },
      recipients: {
        count: recipientList.length,
        stats: importStats,
        samples: recipientList.slice(0, 20),
        workbooks: recipStore.workbooks.map(workbookSummary),
        active: recipStore.active,
        fields: loadFieldsNow(),
        view: recipientView
          ? { ...recipientView, optionText: viewOptionText(recipientView) }
          : null,
      },
      queue: st,
      tasks: taskStore.list().map(taskRow),
      tasksLeft: taskStore.list().reduce((n, t) => n + taskCounts(t).left, 0),
      tasksActive: taskStore.list().filter((t) => t.status === TASK_STATUS.RUNNING).length,
      freeAccounts: freeAccounts().map((a) => ({ email: a.email, zone: a.zone, dailyLimit: a.dailyLimit })),
      errors: {
        total: (st.errorSummary || {}).total || 0,
        byCategory: (st.errorSummary || {}).byCategory || {},
        byAction: (st.errorSummary || {}).byAction || {},
        recent: (scheduler.errorLog || []).slice(-30).reverse().map((e) => ({
          account: e.account, to: e.to, category: e.category, action: e.action,
          advice: e.advice, error: String(e.error || '').slice(0, 220), at: e.at || '',
        })),
      },
      blocklist: blockEntries.slice(0, 300).map(([email, v]) => ({
        email, code: (v && v.sesCode) || '', reason: (v && v.reason) || '', at: (v && v.at) || '',
      })),
      blocklistSize: blockEntries.length,
      dailySent: { ...dailySentByAccount },
      activeTemplate: (() => {
        const tpl = activeTemplate();
        return tpl ? { id: tpl.id, name: tpl.name || '', subject: tpl.subject || '', images: (String(tpl.html || '').match(/<img\b/gi) || []).length } : null;
      })(),
      activeBatch: activeBatch ? { id: activeBatch.id, sent: activeBatch.sent, failed: activeBatch.failed, total: activeBatch.total, startedAt: activeBatch.startedAt } : null,
      pendingStart: pendingStartAt && pendingStartAt > Date.now()
        ? { at: new Date(pendingStartAt).toISOString(), inSec: Math.round((pendingStartAt - Date.now()) / 1000) }
        : null,
      filter: recipientSnapshot ? { applied: true, total: recipientList.length, savedAt: '' } : { applied: false, total: recipientList.length },
    };
  };

  // ---- 收件人视图：字段取值 / 筛选 / 排序（名单页与发送共用） ----
  const fieldKeyOf = (f) => (f.builtin === 'fullname' ? 'name' : (f.builtin || f.key));
  const fieldValueOf = (r, key) => {
    const k = String(key || '');
    if (!k) return '';
    if (k === 'name') return String(r.fullname || r.name || '');
    if (k === 'email') return String(r.email || '');
    const defs = loadFieldsNow();
    const spec = defs.find((f) => fieldKeyOf(f) === k);
    if (spec && spec.builtin) {
        if (spec.builtin === 'group') return groupNameOf(r);
        if (spec.builtin === 'industry') return Array.isArray(r.industry) ? r.industry.join('/') : String(r.industry || '');
      return String(r[spec.builtin] || '');
    }
    const extra = r.extra || {};
    if (extra[k] != null && extra[k] !== '') return String(extra[k]);
    const byName = defs.find((f) => f.name === k);
    if (byName) {
      const v = byName.builtin ? r[byName.builtin] : extra[byName.key];
      return Array.isArray(v) ? v.join('/') : String(v || '');
    }
    return '';
  };
  const recipFilterList = (list, p = {}) => {
    let src = Array.isArray(list) ? list.slice() : [];
    const group = String(p.group || '');
    if (group) src = src.filter((r) => groupNameOf(r) === group);
    const q = String(p.q || '').trim().toLowerCase();
    if (q) {
      src = src.filter((r) => [r.email, r.fullname, r.name, r.company, r.country, Array.isArray(r.industry) ? r.industry.join(' ') : r.industry || '', JSON.stringify(r.extra || {})]
        .join(' ').toLowerCase().includes(q));
    }
    const filters = p.filters && typeof p.filters === 'object' ? p.filters : {};
    for (const [key, raw] of Object.entries(filters)) {
      const want = (Array.isArray(raw) ? raw : [raw]).map((x) => String(x));
      if (!want.length) continue;
      const wantEmpty = want.some((w) => w === '(空)' || w === '');
      const vals = want.filter((w) => w !== '(空)' && w !== '');
      src = src.filter((r) => {
        const v = fieldValueOf(r, key);
        if (!v) return wantEmpty;
        return vals.includes(v);
      });
    }
    const sortKey = String(p.sortKey || '');
    if (sortKey) {
      const dir = String(p.sortDir || 'asc') === 'desc' ? -1 : 1;
      src.sort((a, b) => fieldValueOf(a, sortKey).localeCompare(fieldValueOf(b, sortKey), 'zh') * dir || String(a.email).localeCompare(String(b.email)));
    }
    return src;
  };
  const workbookOf = (id) => {
    const wbId = String(id || '');
    if (wbId) {
      const found = recipStore.workbooks.find((w) => w.id === wbId);
      if (found) return found;
    }
    return recipStore.workbooks.find((w) => w.id === recipStore.active.workbookId) || recipStore.workbooks[0] || null;
  };


  const panelApi = {
    async state() { return panelState(); },

    async accountsSave(p) {
      return callTool('email_blaster_config_accounts', { accounts: p.accounts || [], passwords: p.passwords || [] });
    },
    async accountsPasswordSave(p) {
      return callTool('email_blaster_accounts', { action: 'save', email: p.email, password: p.password });
    },
    async accountsPasswordDelete(p) {
      return callTool('email_blaster_accounts', { action: 'delete', email: p.email });
    },
    async accountsTest(p) {
      return callTool('email_blaster_test_send', { email: p.email, to: p.to, subject: p.subject, body: p.body });
    },

    async recipientsImport(p) {
      recipientSnapshot = null;
      return callTool('email_blaster_import_recipients', {
        filePath: p.filePath,
        blacklistFile: p.blacklistFile || undefined,
        sentFile: p.sentFile || undefined,
        industryQuery: Array.isArray(p.industryQuery) && p.industryQuery.length ? p.industryQuery : undefined,
      });
    },
    async recipientsIndustries() {
      const map = new Map();
      for (const r of recipientList) {
        const inds = Array.isArray(r.industry)
          ? r.industry
          : String(r.industry || '').split(/[,，；\/|\s]+/).map((s) => s.trim()).filter(Boolean);
        for (const k of inds) map.set(k, (map.get(k) || 0) + 1);
      }
      const industries = Array.from(map.entries())
        .sort((a, b) => b[1] - a[1]).slice(0, 80)
        .map(([name, count]) => ({ name, count }));
      return { ok: true, total: recipientList.length, industries, filtered: Boolean(recipientSnapshot), baseTotal: recipientSnapshot ? recipientSnapshot.length : recipientList.length };
    },
    async recipientsFilterPreview(p) {
      const qs = parseQueries(p.queries);
      if (!qs.length) return { ok: false, error: '请先选择至少一个领域' };
      const { matched } = filterByIndustry(recipientList, qs);
      return { ok: true, queries: qs, matched: matched.length, total: recipientList.length, samples: matched.slice(0, 5).map(recipientBrief) };
    },
    async recipientsFilterApply(p) {
      const qs = parseQueries(p.queries);
      if (!qs.length) return { ok: false, error: '请先选择至少一个领域' };
      if (!recipientSnapshot) recipientSnapshot = recipientList.slice();
      const { matched } = filterByIndustry(recipientList, qs);
      recipientList = matched;
      persistRecipients();
      return { ok: true, message: `已按领域（${qs.join('、')}）筛选：${recipientList.length} / ${recipientSnapshot.length} 人`, total: recipientList.length, of: recipientSnapshot.length };
    },
    async recipientsFilterReset() {
      if (recipientSnapshot) {
        recipientList = recipientSnapshot;
        recipientSnapshot = null;
        persistRecipients();
      }
      return { ok: true, message: `已还原全量名单：${recipientList.length} 人`, total: recipientList.length };
    },
    async recipientsPage(p) {
      const offset = Math.max(0, Number(p.offset) || 0);
      const limit = Math.min(200, Math.max(1, Number(p.limit) || 50));
      const wb = workbookOf(p && p.workbookId);
      const wbId = wb ? wb.id : '';
      const src = recipFilterList(wb ? wb.list : recipientList, p || {});
      const fields = loadFieldsNow().filter((f) => f.show);
      // 记下「用户正在看什么」：邮件编辑页据此把「当前筛选」作为默认收件来源
      if (wb) {
        const filters = (p && p.filters) || {};
        const group = String((p && p.group) || '');
        const q = String((p && p.q) || '');
        recipientView = {
          workbookId: wb.id,
          group,
          filters,
          q,
          count: src.length,
          label: viewLabel({
            workbookName: wb.name,
            group,
            filters,
            nameOf: (k) => {
              const f = loadFieldsNow().find((x) => fieldKeyOf(x) === k);
              return f ? f.name : k;
            },
          }),
          filtered: hasFilter(filters) || Boolean(q.trim()),
          at: Date.now(),
        };
      }
      return {
        ok: true,
        total: src.length,
        offset,
        group: String((p && p.group) || ''),
        workbookId: wbId,
        fields: fields.map((f) => ({ key: fieldKeyOf(f), label: f.name, id: f.key })),
        rows: src.slice(offset, offset + limit).map((r) => ({
          email: r.email, fullname: r.fullname, company: r.company,
          country: r.country, group: groupNameOf(r),
          industry: Array.isArray(r.industry) ? r.industry.join('/') : String(r.industry || ''),
          extra: r.extra || {},
          values: Object.fromEntries(fields.map((f) => [fieldKeyOf(f), fieldValueOf(r, fieldKeyOf(f))])),
        })),
      };
    },
    // 字段取值分布（画筛选 chip 用）
    async recipientsFacets(p) {
      const wb = workbookOf(p && p.workbookId);
      const base = wb ? wb.list : recipientList;
      const src = recipFilterList(base, { group: p && p.group });
      // 长文本字段（姓名/公司/网址/简称）不做快筛，用上面的搜索框查就够了：
      // 它们的取值几乎一人一个，做成 chip 只会刷屏。
      const fields = loadFieldsNow().filter((f) => f.show && fieldKeyOf(f) !== 'email'
        && !SEARCH_ONLY_FIELD_KEYS.has(String(fieldKeyOf(f)).toLowerCase()));
      const facets = fields.map((f) => {
        const key = fieldKeyOf(f);
        const counts = new Map();
        let empty = 0;
        for (const r of src) {
          const v = fieldValueOf(r, key);
          if (!v) { empty++; continue; }
          counts.set(v, (counts.get(v) || 0) + 1);
        }
        const values = [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
        return { key, label: f.name, id: f.key, values: values.slice(0, 120), distinct: values.length, empty };
      });
      return { ok: true, total: src.length, facets };
    },
    // 把当前筛选结果固化成一个分组（这些人会从原分组移入新分组）
    async recipientsSaveFilterAsGroup(p) {
      const wb = workbookOf(p && p.workbookId);
      if (!wb) return { ok: false, error: '没有可用的工作簿' };
      const name = String((p && p.name) || '').trim();
      if (!name) return { ok: false, error: '分组名不能为空' };
      if (name.length > 40) return { ok: false, error: '分组名最多 40 个字' };
      const matched = recipFilterList(wb.list, { filters: p && p.filters, q: p && p.q, sortKey: '', group: '' });
      if (!matched.length) return { ok: false, error: '当前筛选没有命中任何收件人' };
      const emails = new Set(matched.map((r) => String(r.email)));
      let moved = 0;
      for (const r of wb.list) {
        if (emails.has(String(r.email)) && groupNameOf(r) !== name) { r.group = name; moved++; }
      }
      wb.groups = groupsOf(wb);
      wb.updatedAt = new Date().toISOString();
      applySelection();
      persistRecipients();
      return { ok: true, group: name, count: matched.length, moved, message: `已固化分组「${name}」：${matched.length} 人（其中 ${moved} 人从原分组移入）` };
    },
    async recipientsClear() {
      recipStore.workbooks = [];
      recipStore.active = { workbookId: '', groups: [] };
      recipientSnapshot = null;
      recipientView = null;
      applySelection();
      persistRecipients();
      return { ok: true, message: '名单已清空（所有工作簿）' };
    },
    async recipientsWorkbooks() {
      return {
        ok: true,
        workbooks: recipStore.workbooks.map(workbookSummary),
        active: recipStore.active,
        selected: recipientList.length,
        view: recipientView ? { ...recipientView, optionText: viewOptionText(recipientView) } : null,
      };
    },
    async recipientsSelect(p) {
      const wb = recipStore.workbooks.find((w) => w.id === String((p && p.workbookId) || ''));
      if (!wb) return { ok: false, error: '工作簿不存在（可能已清空）' };
      recipStore.active = {
        workbookId: wb.id,
        groups: Array.isArray(p && p.groups) ? p.groups.map(String).filter(Boolean) : [],
      };
      recipientSnapshot = null;
      applySelection();
      persistRecipients();
      return {
        ok: true,
        workbook: workbookSummary(wb),
        active: recipStore.active,
        selected: recipientList.length,
        groups: wb.groups,
      };
    },

    async recipientsRenameWorkbook(p) {
      const wb = recipStore.workbooks.find((w) => w.id === String((p && p.workbookId) || ''));
      const name = String((p && p.name) || '').trim();
      if (!wb) return { ok: false, error: '工作簿不存在（可能已删除）' };
      if (!name) return { ok: false, error: '名字不能为空' };
      if (name.length > 80) return { ok: false, error: '名字太长（最80 个字符）' };
      if (recipStore.workbooks.some((w) => w.id !== wb.id && w.name === name)) {
        return { ok: false, error: `已经有同名工作簿{name}」了` };
      }
      const old = wb.name;
      wb.name = name;
      persistRecipients();
      return { ok: true, message: `工作簿已重命名：${old} ${name}`, workbook: workbookSummary(wb) };
    },
    async recipientsDeleteWorkbook(p) {
      const id = String((p && p.workbookId) || '');
      const idx = recipStore.workbooks.findIndex((w) => w.id === id);
      if (idx < 0) return { ok: false, error: '工作簿不存在（可能已删除）' };
      const [gone] = recipStore.workbooks.splice(idx, 1);
      if (recipStore.active.workbookId === id || !recipStore.workbooks.some((w) => w.id === recipStore.active.workbookId)) {
        recipStore.active = { workbookId: (recipStore.workbooks[0] || {}).id || '', groups: [] };
      }
      recipientSnapshot = null;
      applySelection();
      persistRecipients();
      return { ok: true, message: `已删除工作簿「${gone.name}」（${gone.valid || 0} 人）`, active: recipStore.active };
    },
    async recipientsRenameGroup(p) {
      const wb = recipStore.workbooks.find((w) => w.id === String((p && p.workbookId) || ''));
      if (!wb) return { ok: false, error: '工作簿不存在（可能已删除）' };
      const from = String((p && p.from) || '').trim();
      const to = String((p && p.to) || '').trim();
      if (!from) return { ok: false, error: '要重命名的分组为空' };
      if (!to) return { ok: false, error: '新组名不能为空' };
      if (to.length > 40) return { ok: false, error: '组名太长（最40 个字符）' };
      if (from === to) return { ok: true, message: '组名没变', workbook: workbookSummary(wb) };
      let moved = 0;
      for (const r of wb.list) {
        if (groupNameOf(r) === from) { r.group = to; moved += 1; }
      }
      if (!moved) return { ok: false, error: `工作簿里没有分组{from}」` };
      wb.groups = groupCounts(wb.list);
      recipStore.active.groups = (recipStore.active.groups || [])
        .map((g) => (g === from ? to : g))
        .filter((g, i, arr) => arr.indexOf(g) === i);
      recipientSnapshot = null;
      applySelection();
      persistRecipients();
      const merged = (wb.groups.find((g) => g.name === to) || {}).count || 0;
      return {
        ok: true,
        message: `分组已重命名（${from} → ${to}，${moved} 人）` + (merged > moved ? '，与已有同名组合并' : ''),
        workbook: workbookSummary(wb), groups: wb.groups, active: recipStore.active,
      };
    },

    async macrosImport(p) {
      return callTool('email_blaster_import_macros', { filePath: p.filePath, slotOrder: p.slotOrder || undefined });
    },
    async macrosGenerate(p) {
      return callTool('email_blaster_generate_macros', p);
    },
    async macrosPreview(p) {
      return callTool('email_blaster_compose', { count: p.count, recipients: p.recipients });
    },
    async macrosSlots() {
      return { ok: true, loaded: Boolean(slotPool), slots: slotPool || null };
    },
    async macrosSave(p) {
      const incoming = p.slots && typeof p.slots === 'object' ? p.slots : {};
      const next = {};
      let total = 0;
      for (const key of ['title', 'opening', 'line1', 'line2', 'line3', 'line4', 'closing']) {
        const arr = Array.isArray(incoming[key])
          ? incoming[key].map((x) => String(x ?? '').trim()).filter(Boolean)
          : String(incoming[key] || '').split('\n').map((x) => x.trim()).filter(Boolean);
        next[key] = arr;
        total += arr.length;
      }
      if (total === 0) return { ok: false, message: '所有槽位都是空的，未保存' };
      slotPool = next;
      persistMacroPool();
      return { ok: true, message: `素材已保存（${total} 条变体）`, counts: Object.fromEntries(Object.entries(next).map(([k, v]) => [k, v.length])) };
    },
    // 单句编辑：index 越界或未追加；remove=true 删除该句
    async macrosSlotUpdate(p) {
      if (!slotPool) return { ok: false, error: '素材未加载，请先导入或生成素材' };
      const key = String((p && p.slot) || '');
      const arr = Array.isArray(slotPool[key]) ? slotPool[key].slice() : [];
      const idx = Number(p && p.index);
      const text = String((p && p.text) == null ? '' : p.text).trim();
      if (p && p.remove) {
        if (!Number.isFinite(idx) || idx < 0 || idx >= arr.length) return { ok: false, error: '要删除的句子不存在' };
        arr.splice(idx, 1);
      } else if (Number.isFinite(idx) && idx >= 0 && idx < arr.length) {
        if (!text) return { ok: false, error: '句子内容不能为空' };
        arr[idx] = text;
      } else {
        if (!text) return { ok: false, error: '句子内容不能为空' };
        arr.push(text);
      }
      slotPool[key] = arr;
      persistMacroPool();
      return { ok: true, slots: slotPool, counts: Object.fromEntries(Object.entries(slotPool).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0])) };
    },
    // 整槽重命名：from 槽的所有句子并to
    async macrosSlotRename(p) {
      if (!slotPool) return { ok: false, error: '素材未加载' };
      const from = String((p && p.from) || '').trim();
      const to = String((p && p.to) || '').trim();
      if (!from || !to) return { ok: false, error: '槽位标识不能为空' };
      if (from === to) return { ok: true, slots: slotPool };
      const moved = Array.isArray(slotPool[from]) ? slotPool[from] : [];
      delete slotPool[from];
      slotPool[to] = (Array.isArray(slotPool[to]) ? slotPool[to] : []).concat(moved);
      persistMacroPool();
      return { ok: true, slots: slotPool };
    },

    async templatesList() {
      return { ok: true, templates: readTemplates().map(templateSummary) };
    },
    async templateGet(p) {
      const t = readTemplates().find((x) => x.id === p.id);
      return t ? { ok: true, template: { ...templateSummary(t), html: String(t.html || '') } } : { ok: false, error: '模板不存在' };
    },
    async templateSave(p) {
      const name = String(p.name || '').trim();
      const html = String(p.html || '');
      if (!name) return { ok: false, error: '模板名不能为空' };
      if (!html.trim()) return { ok: false, error: '正文是空的，没有可保存的内容' };
      const list = readTemplates();
      const id = String(p.id || '').trim() || 'tpl-' + Date.now().toString(36);
      const idx = list.findIndex((x) => x.id === id);
      const prev = idx >= 0 ? list[idx] : null;
      const now = new Date().toISOString();
      const rec = {
        id,
        name,
        subject: String(p.subject || ''),
        group: String(p.group != null ? p.group : (prev && prev.group) || ''),
        html,
        createdAt: (prev && prev.createdAt) || now,
        updatedAt: now,
      };
      if (idx >= 0) list[idx] = rec; else list.unshift(rec);
      writeTemplates(list.slice(0, 500));
      return { ok: true, id, message: idx >= 0 ? '模板已更' : '模板已保存', templates: list.map(templateSummary) };
    },
    async templateDuplicate(p) {
      const list = readTemplates();
      const src = list.find((x) => x.id === p.id);
      if (!src) return { ok: false, error: '模板不存在' };
      const now = new Date().toISOString();
      const rec = {
        ...src,
        id: 'tpl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        name: String(src.name || '未命名模板') + ' 副本',
        createdAt: now,
        updatedAt: now,
      };
      list.unshift(rec);
      writeTemplates(list.slice(0, 500));
      return { ok: true, id: rec.id, message: '模板已复制', templates: list.map(templateSummary) };
    },
    async templateDelete(p) {
      const list = readTemplates().filter((x) => x.id !== p.id);
      writeTemplates(list);
      return { ok: true, message: '模板已删除', templates: list.map(templateSummary) };
    },
    // 模板分组：空字符= 未分
    async templateSetGroup(p) {
      const id = String((p && p.id) || '');
      const group = String((p && p.group) || '').trim();
      const list = readTemplates();
      const t = list.find((x) => x.id === id);
      if (!t) return { ok: false, error: '模板不存在' };
      t.group = group;
      t.updatedAt = new Date().toISOString();
      writeTemplates(list);
      return { ok: true, templates: list.map(templateSummary), message: group ? `已归入分组「${group}」` : '已移出分组' };
    },
    async editorSample() {
      const macros = {};
      for (const key of DEFAULT_SLOTS) macros[key] = pickSample(key);
      const r = recipientList[0] || null;
      const recipient = r
        ? {
          name: String(r.name || r.contact || r.fullname || 'John Smith'),
          company: String(r.company || 'ACME Corp'),
          country: String(r.country || 'USA'),
          email: String(r.email || 'buyer@example.com'),
        }
        : { name: 'John Smith', company: 'ACME Corp', country: 'USA', email: 'buyer@example.com' };
      // 宏库里的命名宏（%Greeting-50% 之类）：给编辑器「插入宏」下拉与预览抽样
    const namedMeta = (() => {
        try {
          const lib = loadMacroLib();
          return lib.macros
            .filter((m) => !m.hidden && Array.isArray(m.rows) && m.rows.length)
            .sort((a, b) => (a.order || 0) - (b.order || 0))
            .map((m) => ({
              id: m.id,
              name: m.name,
              type: m.type,
              rows: m.rows.length,
              sample: String(m.rows[Math.floor(Math.random() * m.rows.length)] || ''),
            }));
        } catch (e) {
          return [];
        }
      })();
      return {
        ok: true,
        namedMeta,
        macros,
        macroLabels: SLOT_LABELS,
        hasPool: Boolean(slotPool),
        slotCounts: Object.fromEntries(DEFAULT_SLOTS.map((k) => [k, slotPool && Array.isArray(slotPool[k]) ? slotPool[k].length : 0])),
        recipient,
        // 可用变量（对1&1 的字段标识）：固3 + 名单里除固定字段外的列（网址/职位/层级/客户类型…）
        varMeta: (() => {
          const base = [
            { key: 'name', label: '姓名' },
            { key: 'company', label: '公司' },
            { key: 'country', label: '国家' },
          ];
          const seen = new Set(base.map((b) => b.key));
          for (const k of Object.keys((recipientList[0] || {}).extra || {})) {
            if (!seen.has(k)) { seen.add(k); base.push({ key: k, label: k }); }
          }
          return base;
        })(),
        sampleVars: (() => {
          const r0 = recipientList[0] || {};
          const v = { ...(r0.extra || {}), name: r0.fullname || '', company: r0.company || '', country: r0.country || '', email: r0.email || '' };
          for (const f of loadFieldsNow()) {
            if (f.show && f.builtin && v[f.builtin] == null) v[f.builtin] = r0[f.builtin] || '';
            if (f.show && !f.builtin && v[f.key] == null) v[f.key] = (r0.extra || {})[f.key] ?? (r0.extra || {})[f.name] ?? '';
          }
          return v;
        })(),
        recipientCount: recipientList.length,
        signatureHtml: config.signatureHtml || '',
        signatureText: config.signatureText || '',
        subjectTemplate: config.subjectTemplate || '%Title%',
      };
    },

    // ---- 1&1 风格命名宏库（页面用，与会话里的 email_blaster_macros 同一份数据）----
    async macroLibList(p) {
      const lib = loadMacroLib();
      const q = String((p && p.q) || '').trim().toLowerCase();
      const items = [...lib.macros]
        .sort((a, b) => (a.order || 0) - (b.order || 0))
        .filter((m) => !q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q))
        .map((m) => ({ id: m.id, name: m.name, type: m.type, hidden: m.hidden, order: m.order, rows: m.rows.length, first: m.rows[0] || '' }));
      return { ok: true, total: items.length, items, path: MACRO_LIB_FILE };
    },
    async macroLibGet(p) {
      const lib = loadMacroLib();
      const m = lib.macros.find((x) => x.id === p.id);
      if (!m) return { ok: false, error: `没有标识${p.id} 的宏` };
      return { ok: true, macro: m, path: MACRO_LIB_FILE };
    },
    async macroLibSave(p) {
      const lib = loadMacroLib();
      const id = String(p.id || '').trim();
      if (!id) return { ok: false, error: '宏标识不能为空' };
      const lines = String(p.text ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
      if (!lines.length) return { ok: false, error: '内容不能为空（一行一句）' };
      if (p.origId && p.origId !== id && !lib.macros.some((x) => x.id === p.origId)) return { ok: false, error: `原宏 ${p.origId} 不存在` };
      const old = lib.macros.find((x) => x.id === id) || lib.macros.find((x) => x.id === p.origId);
      if (p.origId && p.origId !== id) removeMacro(lib, p.origId);
      const m = normalizeMacro({ id, name: p.name || (old && old.name) || id, type: 'random', hidden: p.hidden === true, order: old ? old.order : 0, rows: lines });
      const check = validateMacros([...lib.macros.filter((x) => x.id !== id), m]);
      if (!check.ok) return { ok: false, error: check.errors.join('；'), errors: check.errors };
      upsert(lib, m);
      saveLibrary(MACRO_LIB_FILE, lib);
      return { ok: true, message: `已保存宏 ${m.id}（${m.rows.length} 句）`, warnings: check.warnings };
    },
    async macroLibDelete(p) {
      const lib = loadMacroLib();
      const done = removeMacro(lib, p.id);
      if (!done) return { ok: false, error: `没有标识${p.id} 的宏` };
      saveLibrary(MACRO_LIB_FILE, lib);
      return { ok: true, message: `已删除宏 ${p.id}` };
    },
    async macroLibReorder(p) {
      const lib = loadMacroLib();
      const n = reorder(lib, Array.isArray(p.ids) ? p.ids : []);
      saveLibrary(MACRO_LIB_FILE, lib);
      return { ok: true, message: `已按新顺序保存 ${n} 个宏` };
    },
    async macroLibValidate() {
      const lib = loadMacroLib();
      const check = validateMacros(lib.macros);
      return { ok: check.ok, total: lib.macros.length, errors: check.errors, warnings: check.warnings, path: MACRO_LIB_FILE };
    },
    async macroLibExport() {
      const lib = loadMacroLib();
      const rows = toRows(lib);
      return { ok: true, rows, total: rows.length, path: MACRO_LIB_FILE };
    },
    async macrosToLibrary(p) {
      const pool = slotPool || ((readJsonFile(MACRO_POOL_FILE, null) || {}).slots) || {};
      const defs = [
        ['title', 'Slot-Title', '主题'],
        ['opening', 'Slot-Opening', '开头'],
        ['line1', 'Slot-Line1', '正文1'],
        ['line2', 'Slot-Line2', '正文2'],
        ['line3', 'Slot-Line3', '正文3'],
        ['line4', 'Slot-Line4', '正文4'],
        ['closing', 'Slot-Closing', '结尾'],
      ];
      const lib = loadMacroLib();
      const imported = [];
      for (const [key, id, name] of defs) {
        const rows = (Array.isArray(pool[key]) ? pool[key] : []).map((s) => String(s ?? '').trim()).filter(Boolean);
        if (!rows.length) continue;
        upsert(lib, { id, name, type: 'random', hidden: false, rows });
        imported.push(name + '(' + rows.length + ')');
      }
      if (imported.length) saveLibrary(MACRO_LIB_FILE, lib);
      return {
        ok: true,
        imported,
        message: imported.length
          ? ('已导入宏库：' + imported.join('、') + '；邮件编辑里用 %Slot-Title% / %Slot-Opening% 这样引用')
          : '7 个槽都是空的，没有可导入的素材。',
      };
    },
    async macroLibImport(p) {
      const text = p && p.data ? String(p.data) : (p && p.filePath ? readFileSync(String(p.filePath), 'utf8') : '');
      if (!text.trim()) return { ok: false, error: '没有内容可导入' };
      let parsed;
      try { parsed = JSON.parse(text); } catch { return { ok: false, error: '不是合法 JSON' }; }
      const list = Array.isArray(parsed) ? parsed : parsed.macros;
      const macros = (list || []).map(normalizeMacro);
      const check = validateMacros(macros);
      if (!check.ok) return { ok: false, error: check.errors.join('；'), errors: check.errors };
      saveLibrary(MACRO_LIB_FILE, { version: 1, macros });
      return { ok: true, message: `已导入 ${macros.length} 个宏（覆盖）`, warnings: check.warnings };
    },

    async queuePreview(p) {
      return callTool('email_blaster_send', {
        limit: p.limit ? Number(p.limit) : undefined,
        append: Boolean(p.append),
        preview: true,
      });
    },
    // 逐封定制发送（VIP 精发）：emails = [{email, fullname, company, country, subject, bodyText, bodyHtml?}]
    async sendCustom(p) {
      return callTool('email_blaster_send_custom', {
        emails: Array.isArray(p && p.emails) ? p.emails : [],
        preview: p && p.preview !== false,
        confirm: p && p.confirm === true,
      });
    },
    async editorPreviewBatch(p) {
      return panelPreviewBatch(p || {});
    },
    async editorSendPreview(p) {
      return panelEditorSend(p || {}, false);
    },
    async editorSendStart(p) {
      return panelEditorSend(p || {}, true);
    },
    async queueStart(p) {
      const tpl = activeTemplate();
      const r = await callTool('email_blaster_send', {
        limit: p.limit ? Number(p.limit) : undefined,
        append: Boolean(p.append),
        preview: false,
        confirm: true,
        sendAt: p.sendAt || undefined,
      });
      if (r && r.ok && r.started) {
        beginBatch(r.queued, {
          subject: tpl ? String(tpl.subject || '') : '',
          templateId: tpl ? tpl.id : '',
          templateName: tpl ? String(tpl.name || '') : '',
        });
      } else if (r && r.ok && r.scheduled) {
        // 定时发送：到点tick 补记批次
        writePrefs({
          pendingBatchMeta: {
            subject: tpl ? String(tpl.subject || '') : '',
            templateId: tpl ? tpl.id : '',
            templateName: tpl ? String(tpl.name || '') : '',
          },
        });
      }
      return r;
    },
    async pendingCancel() {
      pendingStartAt = 0;
      writePrefs({ pendingStartAt: 0, pendingBatchMeta: null });
      return { ok: true, message: '已取消定时发送（队列保留，可手动放行）' };
    },
    async recipientsCreateWorkbook(p) {
      const name = String((p && p.name) || '').trim();
      if (!name) return { ok: false, error: '地址簿名字不能为空' };
      if (name.length > 80) return { ok: false, error: '名字太长（最多 80 个字符）' };
      if (recipStore.workbooks.some((w) => w.name === name)) return { ok: false, error: `已经有同名地址簿「${name}」了` };
      const wb = makeWorkbook(name);
      if (recipStore.workbooks.length >= 20) return { ok: false, error: '地址簿最多 20 本，先删一本旧的' };
      recipStore.workbooks = [wb, ...recipStore.workbooks].slice(0, 20);
      if (!recipStore.active.workbookId) recipStore.active = { workbookId: wb.id, groups: [] };
      recipientSnapshot = null;
      applySelection();
      persistRecipients();
      return { ok: true, message: `已新建空地址簿「${name}」（0 人，可导入或从别处移人进来）`, workbook: workbookSummary(wb), workbooks: recipStore.workbooks.map(workbookSummary) };
    },

    async recipientsCreateGroup(p) {
      const wb = recipStore.workbooks.find((w) => w.id === String((p && p.workbookId) || ''));
      if (!wb) return { ok: false, error: '工作簿不存在（可能已删除）' };
      const r = createGroup(wb, (p && p.name) || '');
      if (!r.ok) return r;
      persistRecipients();
      return { ok: true, message: `已新增分组「${r.name}」（0 人，可把收件人移进来）`, workbook: workbookSummary(wb), groups: wb.groups };
    },

    async recipientsDeleteGroup(p) {
      const wb = recipStore.workbooks.find((w) => w.id === String((p && p.workbookId) || ''));
      if (!wb) return { ok: false, error: '工作簿不存在（可能已删除）' };
      const name = String((p && p.name) || '').trim();
      const mode = (p && p.mode) === 'delete' ? 'delete' : 'move';
      const r = deleteGroup(wb, name, mode);
      if (!r.ok) return r;
      recipStore.active.groups = (recipStore.active.groups || []).filter((g) => g !== name);
      recipientSnapshot = null;
      applySelection();
      persistRecipients();
      const tail = r.members
        ? (mode === 'delete' ? `，删除了 ${r.members} 个收件人` : `，${r.members} 人已移到「${DEFAULT_GROUP}」`)
        : '';
      return { ok: true, message: `已删除分组「${name}」${tail}`, workbook: workbookSummary(wb), groups: wb.groups, active: recipStore.active };
    },

    async recipientsMoveCopy(p) {
      const srcId = String((p && p.workbookId) || '');
      const src = recipStore.workbooks.find((w) => w.id === srcId);
      if (!src) return { ok: false, error: '源工作簿不存在（可能已删除）' };
      const dstId = String((p && p.toWorkbookId) || '') || src.id;
      const dst = recipStore.workbooks.find((w) => w.id === dstId);
      if (!dst) return { ok: false, error: '目标工作簿不存在（可能已删除）' };
      const mode = (p && p.mode) === 'copy' ? 'copy' : 'move';
      const r = moveCopy(src, dst, {
        toGroup: (p && p.toGroup) || '',
        mode,
        emails: Array.isArray(p && p.emails) ? p.emails : [],
        fromGroup: String((p && p.fromGroup) || '').trim(),
      });
      if (!r.ok) return r;
      recipientSnapshot = null;
      applySelection();
      persistRecipients();
      const verb = mode === 'copy' ? '复制' : '移动';
      const where = dst.id === src.id ? `分组「${r.toGroup}」` : `工作簿「${dst.name}」的分组「${r.toGroup}」`;
      return {
        ok: true,
        message: `已${verb} ${r.handled} 人到${where}` + (r.skipped ? `，跳过 ${r.skipped} 个（目标组里已有）` : ''),
        workbook: workbookSummary(src),
        target: workbookSummary(dst),
        active: recipStore.active,
      };
    },

    async tasksList() {
      return { ok: true, tasks: taskStore.list().map(taskRow) };
    },
    async tasksClearFinished() {
      const n = taskStore.clearFinished();
      return { ok: true, removed: n || 0, message: `已清掉 ${n || 0} 条已结束的任务记录（发送记录保留）` };
    },
    async fieldsList() {
      return { ok: true, fields: loadFieldsNow(), path: FIELDS_FILE, maxFields: 18 };
    },
    async fieldsReset() {
      const saved = saveFields(FIELDS_FILE, defaultFields());
      fieldsCache = null;
      return { ok: true, fields: saved, message: '已恢复默认字段表' };
    },
    async fieldsSave(p) {
      const list = normalizeFields(Array.isArray(p && p.fields) ? p.fields : []);
      const check = validateFields(list);
      if (!check.ok) return { ok: false, errors: check.errors, fields: loadFieldsNow() };
      const saved = saveFields(FIELDS_FILE, list);
      fieldsCache = null;
      return { ok: true, fields: saved, message: `字段表已保存（${saved.length} 个字段）` };
    },

    async editorPreviewBatch(p) {
      return panelPreviewBatch(p || {});
    },

    async editorTestSend(p) {
      const opts = p || {};
      let tpl;
      try { tpl = resolveEditorTpl(opts); } catch (err) { return { ok: false, error: err.message }; }
      if (!String(tpl.html || '').trim()) return { ok: false, error: '正文是空的：先在编辑器里写内容' };
      const to = String(opts.to || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { ok: false, error: '测试邮箱格式不对' };
      const accounts = (config.accounts || []).filter((a) => a.enabled !== false);
      const pick = String(opts.account || '').toLowerCase()
        || (Array.isArray(opts.accountEmails) ? String(opts.accountEmails[0] || '').toLowerCase() : '');
      const account = (pick ? accounts.find((a) => String(a.email).toLowerCase() === pick) : null) || accounts[0];
      if (!account) return { ok: false, error: '配置里没有可用的发件账号' };
      const password = await readSmtpPassword(ctx, account.email);
      if (!password) return { ok: false, error: `账号 ${account.email} 未保存 SMTP 密码` };
      // 用当前工作簿的第一个收件人做样本，测试信里的宏与变量都是真实形态
      const wb = recipStore.workbooks.find((w) => w.id === String(opts.workbookId || ''))
        || recipStore.workbooks.find((w) => w.id === recipStore.active.workbookId)
        || recipStore.workbooks[0] || null;
      const groups = Array.isArray(opts.groups) ? opts.groups.map(String).filter(Boolean) : [];
      const pool = wb ? (groups.length ? wb.list.filter((r) => groups.indexOf(groupNameOf(r)) >= 0) : wb.list) : [];
      const sample = pool[0] || {};
      const vars = {
        ...(sample.extra || {}),
        ...sample,
        name: String(sample.name ?? sample.fullname ?? 'Tom'),
        fullname: String(sample.fullname ?? sample.name ?? 'Tom'),
        company: String(sample.company || 'ABC Hydraulic Co., Ltd.'),
        country: String(sample.country || 'Poland'),
      };
      const mail = assembleEmail({}, vars, {
        subjectTemplate: tpl.subject,
        bodyTemplate: tpl.html,
        signatureHtml: config.signatureHtml,
        signatureText: config.signatureText,
        namedMacros: activeNamedMacros(),
      });
      const subject = `[测试] ${String(mail.subject || '').trim()}`.slice(0, 200);
      // 把这次真正发出去的 HTML 落盘，便于「收件端看不到图」时对照排查
      const htmlFile = join(workDir, 'last-test.html');
      try { writeFileSync(htmlFile, String(mail.html || ''), 'utf8'); } catch (err) { /* 落盘失败不影响发送 */ }
      let images = [];
      try { images = await checkImages(extractImgSrcs(mail.html)); } catch (err) { images = []; }
      const badImgs = images.filter((x) => !x.ok);
      const result = await sendEmail({
        host: smtpHostForZone(account.zone),
        port: SMTP_PORT,
        user: account.email,
        password,
        replyTo: config.replyTo || '',
        listUnsubscribe: config.listUnsubscribe || '',
        to,
        subject,
        text: String(mail.text || ''),
        html: String(mail.html || ''),
      });
      if (!result.ok) {
        try {
          appendFileSync(join(workDir, 'send-debug.log'),
            `${new Date().toISOString()} FAILED account=${account.email} to=${to} err=${String(result.error || '').slice(0, 400)}\n`, 'utf8');
        } catch (err) { /* ignore */ }
        return { ok: false, error: `发送失败：${result.error || '未知错误'}` };
      }
      try {
        appendFileSync(join(workDir, 'send-debug.log'),
          `${new Date().toISOString()} OK account=${account.email} to=${to} msgid=${String(result.messageId || result.response || '').slice(0, 120)}\n`, 'utf8');
      } catch (err) { /* ignore */ }
      const imgNote = !images.length
        ? ''
        : badImgs.length
          ? `\n⚠ 正文有 ${badImgs.length}/${images.length} 张图片链接打不开，收件人会看到空白：${badImgs.map((x) => x.url.slice(0, 60)).join(' , ')}`
          : `\n正文 ${images.length} 张图片链接均可访问`;
      return {
        ok: true,
        message: `已从 ${account.email} 发到 ${to}（样本收件人：${vars.name}${vars.company ? ' · ' + vars.company : ''}）${imgNote}`,
        subject,
        images,
        badImages: badImgs.length,
        htmlFile,
      };
    },

    async taskControl(p) {
      const id = String((p && p.id) || '');
      const action = String((p && p.action) || '').toLowerCase();
      const task = taskStore.get(id);
      if (!task) return { ok: false, error: '任务不存在' };
      const emails = task.accounts || [];
      if (action === 'pause') {
        scheduler.setTaskState(id, { paused: true, stopped: false });
        taskStore.patch(id, { status: TASK_STATUS.PAUSED });
        return { ok: true, message: `任务「${task.name}」已暂停（其它任务照常发）`, task: taskRow(taskStore.get(id)) };
      }
      if (action === 'resume') {
        scheduler.setTaskState(id, { paused: false, stopped: false });
        scheduler.attachTask(id, emails);
        scheduler.start();
        taskStore.patch(id, { status: TASK_STATUS.RUNNING, startedAt: task.startedAt || new Date().toISOString() });
        return { ok: true, message: `任务「${task.name}」已继续`, task: taskRow(taskStore.get(id)) };
      }
      if (action === 'start') {
        if (!taskCounts(task).left) return { ok: false, error: '这个任务的队列已经发完了' };
        scheduler.attachTask(id, emails);
        scheduler.setTaskState(id, { paused: false, stopped: false });
        scheduler.start();
        taskStore.patch(id, { status: TASK_STATUS.RUNNING, startedAt: task.startedAt || new Date().toISOString() });
        return { ok: true, message: `任务「${task.name}」已开始`, task: taskRow(taskStore.get(id)) };
      }
      if (action === 'stop') {
        scheduler.setTaskState(id, { paused: true, stopped: true });
        taskStore.patch(id, { status: TASK_STATUS.STOPPED, stoppedAt: new Date().toISOString() });
        return { ok: true, message: `任务「${task.name}」已停止（未发的留在队列里，已发的记录保留）`, task: taskRow(taskStore.get(id)) };
      }
      if (action === 'delete') {
        scheduler.setTaskState(id, { paused: true, stopped: true });
        // 把这个任务的队列一起清掉，否则重启会被当成「历史队列」又接管回来
        const legacy = String(id).startsWith('legacy-');
        for (const e of emails) {
          const q = scheduler.queues[e] || [];
          const kept = q.filter((it) => {
            const tid = it && it.taskId ? it.taskId : '';
            if (tid === id) return false;
            if (legacy && !tid) return false;
            return true;
          });
          scheduler.queues[e] = kept;
          scheduler.cursors[e] = 0;
        }
        await scheduler.save();
        taskStore.remove(id);
        return { ok: true, message: '任务已删除，未发的队列也一并清掉了（发送记录仍保留在「记录与回收」）' };
      }
      if (action === 'rename') {
        const name = String((p && p.name) || '').trim().slice(0, 40);
        if (!name) return { ok: false, error: '任务名不能为空' };
        taskStore.patch(id, { name });
        return { ok: true, message: '已改名', task: taskRow(taskStore.get(id)) };
      }
      return { ok: false, error: '未知操作：' + action };
    },

    async queueControl(p) {
      const action = String((p && p.action) || '').toLowerCase();
      if (action === 'start') {
        if (!scheduler.status().totalQueued) return { ok: false, error: '队列是空的，先去构建队列' };
        scheduler.start();
        return { ok: true, message: '已继续放行（不重建队列，从上次停下的位置接着发）', status: scheduler.status() };
      }
      if (action === 'clear') {
        scheduler.stop();
        for (const a of scheduler.accounts) {
          scheduler.queues[a.email] = [];
          scheduler.cursors[a.email] = 0;
        }
        scheduler.cooldownSkipped = 0;
        scheduler.domainCircuitSkipped = 0;
        scheduler.blocklistSkipped = 0;
        scheduler.contactedSkipped = 0;
        scheduler.spamBlocked = 0;
        await scheduler.save();
        return { ok: true, message: '已停止并清空当前队列；已发与失败记录仍保留在「记录与回收」', status: scheduler.status() };
      }
      const r = await callTool('email_blaster_send_control', { action });
      return Object.assign({}, r, { status: scheduler.status() });
    },

    async queueDetail(p) {
      const kind = String((p && p.kind) || 'pending');
      const taskId = String((p && p.taskId) || '');
      const taskSel = taskId ? taskStore.get(taskId) : null;
      const onlyAccounts = taskSel ? new Set(taskSel.accounts || []) : null;
      const offset = Math.max(0, Number((p && p.offset) || 0));
      const limit = Math.min(200, Math.max(1, Number((p && p.limit) || 50)));
      const q = String((p && p.q) || '').trim().toLowerCase();
      if (kind === 'pending') {
        const all = [];
        for (const a of scheduler.accounts) {
          if (onlyAccounts && !onlyAccounts.has(a.email)) continue;
          const list = scheduler.queues[a.email] || [];
          const cur = Math.max(0, scheduler.cursors[a.email] ?? 0);
          for (let i = cur; i < list.length; i += 1) {
            const it = list[i] || {};
            all.push({
              account: a.email, zone: a.zone, to: it.to || '',
              company: it.company || '', group: it.group || '', batch: (Number(it.batch) || 0) + 1,
              subject: it.subject || '', status: 'pending',
            });
          }
        }
        const rows = q ? all.filter((r) => `${r.to} ${r.company} ${r.account} ${r.group}`.toLowerCase().includes(q)) : all;
        return { ok: true, kind, total: rows.length, offset, limit, rows: rows.slice(offset, offset + limit) };
      }
      const file = kind === 'failed' ? 'failed.ndjson' : 'sent.ndjson';
      const rows = readNdjson(file, 50000)
        .filter((r) => {
          if (onlyAccounts && !onlyAccounts.has(String(r.account || ''))) return false;
          if (taskId && r.taskId && r.taskId !== taskId) return false;
          if (!q) return true;
          return `${r.to || ''} ${r.subject || ''} ${r.error || ''} ${r.reason || ''} ${r.account || ''}`.toLowerCase().includes(q);
        })
        .reverse();
      return {
        ok: true, kind, total: rows.length, offset, limit,
        rows: rows.slice(offset, offset + limit).map((r) => ({
          at: Number(r.sentAt || r.failedAt || r.skippedAt || 0),
          account: r.account || '', to: r.to || '', subject: r.subject || '',
          status: r.status || kind, category: r.category || '',
          error: String(r.error || r.reason || '').slice(0, 260),
        })),
      };
    },

    async control(p) {
      return callTool('email_blaster_send_control', { action: p.action });
    },
    async spamCheck(p) {
      return callTool('email_blaster_spam_check', {
        subject: p.subject, text: p.text, html: p.html,
        queue: Boolean(p.queue), limit: p.limit ? Number(p.limit) : undefined,
      });
    },

    async errorsStatus() {
      return callTool('email_blaster_errors', { action: 'status' });
    },
    async errorsResume(p) {
      return callTool('email_blaster_errors', { action: 'resume', email: p.email });
    },
    async blocklistUnblock(p) {
      return callTool('email_blaster_errors', { action: 'unblock', email: p.email });
    },

    async recycle(p) {
      return callTool('email_blaster_recycle', p || {});
    },

    async settingsSave(p) {
      return saveSettingsPatch(p || {});
    },

    // ===== S12: 批次历史 =====
    async batchesList(p) {
      const limit = Math.min(200, Math.max(1, Number((p && p.limit) || 50)));
      return { ok: true, batches: readBatches().slice(0, limit), active: activeBatch };
    },
    async batchClear() {
      const kept = readBatches().filter((b) => b.status === 'running');
      writeBatches(kept);
      return { ok: true, message: '已清空已完成的批次记录', batches: kept };
    },
    // 导出：kind = sent | failed | batches；format = csv | xlsx
    async exportRecords(p) {
      const kind = String((p && p.kind) || 'sent');
      const format = String((p && p.format) || 'csv').toLowerCase() === 'xlsx' ? 'xlsx' : 'csv';
      const cols = kind === 'batches'
        ? ['id', 'startedAt', 'finishedAt', 'status', 'subject', 'templateName', 'total', 'sent', 'failed']
        : ['to', 'account', 'subject', 'sentAt', 'error', 'category'];
      const rows = kind === 'batches'
        ? readBatches()
        : readNdjson(kind === 'failed' ? 'failed.ndjson' : 'sent.ndjson', 20000);
      if (!rows.length) return { ok: false, error: '没有可导出的记录' };
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const dir = join(workDir, 'exports');
      mkdirSync(dir, { recursive: true });
      const fileName = `${kind}-${stamp}.${format}`;
      const outPath = join(dir, fileName);
      if (format === 'xlsx') {
        const tmpJson = join(dir, `${kind}-${stamp}.rows.json`);
        writeFileSync(tmpJson, JSON.stringify({ cols, rows: rows.map((r) => cols.map((c) => (r && r[c] != null ? String(r[c]) : ''))) }), 'utf8');
        let res;
        try {
          res = await runPython(EXPORT_SCRIPT, [tmpJson, outPath, fileName.replace(/\.xlsx$/, '')]);
        } finally {
          try { writeFileSync(tmpJson, ''); } catch { /* ignore */ }
        }
        const parsed = (() => { try { return JSON.parse(String(res || '{}')); } catch { return {}; } })();
        if (parsed.error) return { ok: false, error: '生成 Excel 失败：' + parsed.error };
      } else {
        const esc = (v) => {
          const s = String(v == null ? '' : v);
          return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        };
        const lines = ['\ufeff' + cols.join(',')];
        for (const r of rows) lines.push(cols.map((c) => esc(r && r[c])).join(','));
        writeFileSync(outPath, lines.join('\r\n'), 'utf8');
      }
      return { ok: true, message: `已导入 ${fileName}（${rows.length} 行）`, path: outPath, file: fileName, rows: rows.length };
    },

    // ===== S14: 域名限流/ 账号健康 / 地址体检 / 日志检/ 趋势 =====
    async domainConsole() {
      const now = Date.now();
      const winMs = scheduler.domainWindowHours * 3600000;
      const rows = Object.entries(scheduler.domainSends || {}).map(([domain, list]) => {
        const inWin = (list || []).filter((ts) => now - ts < winMs);
        const until = scheduler.domainCircuit[domain] || 0;
        return {
          domain,
          count: inWin.length,
          cap: scheduler.domainMaxPerWindow,
          windowHours: scheduler.domainWindowHours,
          throttled: inWin.length >= scheduler.domainMaxPerWindow,
          circuitMinutes: until > now ? Math.ceil((until - now) / 60000) : 0,
          lastAt: inWin.length ? inWin[inWin.length - 1] : null,
        };
      }).sort((a, b) => b.count - a.count);
      return { ok: true, rows, cap: scheduler.domainMaxPerWindow, windowHours: scheduler.domainWindowHours, blocked: [] };
    },
    async domainReset(p) {
      const domain = String((p && p.domain) || '').trim().toLowerCase();
      if (domain) {
        delete scheduler.domainCircuit[domain];
        delete scheduler.domainSends[domain];
        return { ok: true, message: `已重${domain} 的熔断与窗口计数` };
      }
      const n = Object.keys(scheduler.domainCircuit || {}).length;
      scheduler.domainCircuit = {};
      scheduler.domainSends = {};
      return { ok: true, message: `已重置全部域名熔断（${n} 个）` };
    },
    async accountHealthPage() {
      const rows = (config.accounts || []).map((a) => {
        const email = String(a.email || '');
        const h = scheduler.accountHealth[email] || null;
        return {
          email,
          zone: a.zone === 'hk' ? 'hk' : 'gz',
          enabled: a.enabled !== false,
          dailyLimit: Number(a.dailyLimit) || 1000,
          sentToday: dailySentByAccount[email] || 0,
          lastSentAt: scheduler.lastSentAt[email] || null,
          halted: Boolean(h && h.halted),
          category: h ? h.category || '' : '',
          advice: h ? h.advice || '' : '',
          since: h && h.since ? h.since : null,
          slowed: Boolean(h && h.slowed),
        };
      });
      const recentErrors = (scheduler.errorLog || []).slice(-40).reverse().map((e) => ({
        at: e.at || 0, account: e.account || '', to: e.to || '', category: e.category || '',
        advice: e.advice || '', error: String(e.error || '').slice(0, 300),
      }));
      return { ok: true, rows, byCategory: scheduler.errorCounts || {}, recentErrors };
    },
    async addressCheck(p) {
      const email = String((p && p.email) || '').trim().toLowerCase();
      if (!email || !email.includes('@')) return { ok: false, error: '请输入完整的邮箱地址' };
      const now = Date.now();
      const contactedAt = scheduler.contacted[email] || null;
      const blocked = scheduler.blocklist[email] || null;
      const lastSent = scheduler.recipientCooldown[email] || null;
      const cooldownHours = Number((config.scheduling || {}).cooldownHours) || 24;
      const coolingUntil = lastSent ? lastSent + cooldownHours * 3600000 : 0;
      const domain = email.slice(email.lastIndexOf('@') + 1);
      const until = scheduler.domainCircuit[domain] || 0;
      const winMs = scheduler.domainWindowHours * 3600000;
      const domainCount = (scheduler.domainSends[domain] || []).filter((ts) => now - ts < winMs).length;
      return {
        ok: true,
        email,
        domain,
        contactedAt,
        blocked,
        lastSent,
        cooldownHours,
        coolingMinutes: coolingUntil > now ? Math.ceil((coolingUntil - now) / 60000) : 0,
        circuitMinutes: until > now ? Math.ceil((until - now) / 60000) : 0,
        domainCount,
        domainCap: scheduler.domainMaxPerWindow,
        windowHours: scheduler.domainWindowHours,
        verdict: blocked ? 'blocked' : (until > now ? 'circuit' : (coolingUntil > now ? 'cooling' : (contactedAt ? 'contacted' : 'ok'))),
      };
    },
    async logQuery(p) {
      const kind = String((p && p.kind) || 'sent') === 'failed' ? 'failed' : 'sent';
      const limit = Math.min(1000, Math.max(1, Number((p && p.limit) || 200)));
      const q = String((p && p.q) || '').trim().toLowerCase();
      const account = String((p && p.account) || '').trim().toLowerCase();
      const from = (p && p.from) ? Date.parse(p.from) : 0;
      const to = (p && p.to) ? Date.parse(p.to) + 86400000 : 0;
      const file = kind === 'failed' ? 'failed.ndjson' : 'sent.ndjson';
      const rows = readNdjson(file, 50000).filter((r) => {
        const at = Number(r.sentAt || r.failedAt || r.skippedAt || 0);
        if (from && at < from) return false;
        if (to && at > to) return false;
        if (account && String(r.account || '').toLowerCase() !== account) return false;
        if (q) {
          const hay = `${r.to || ''} ${r.subject || ''} ${r.error || ''} ${r.reason || ''} ${r.category || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return {
        ok: true, kind, total: rows.length,
        rows: rows.slice(-limit).reverse().map((r) => ({
          at: Number(r.sentAt || r.failedAt || r.skippedAt || 0),
          to: r.to || '', account: r.account || '', subject: r.subject || '',
          status: r.status || (kind === 'sent' ? 'sent' : 'failed'),
          category: r.category || '', error: String(r.error || r.reason || '').slice(0, 300),
        })),
      };
    },
    async trendStats(p) {
      const days = Math.min(120, Math.max(7, Number((p && p.days) || 30)));
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      start.setDate(start.getDate() - days + 1);
      const map = {};
      const dayOf = (ms) => {
        const d = new Date(ms);
        const q = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${q(d.getMonth() + 1)}-${q(d.getDate())}`;
      };
      for (let i = 0; i < days; i += 1) {
        const d = new Date(start.getTime() + i * 86400000);
        const q = (n) => String(n).padStart(2, '0');
        map[`${d.getFullYear()}-${q(d.getMonth() + 1)}-${q(d.getDate())}`] = { day: null, sent: 0, failed: 0 };
      }
      for (const r of readNdjson('sent.ndjson', 50000)) {
        const t = Number(r.sentAt || 0);
        if (t < start.getTime()) continue;
        const k = dayOf(t);
        if (map[k]) map[k].sent += 1;
      }
      for (const r of readNdjson('failed.ndjson', 50000)) {
        const t = Number(r.failedAt || r.skippedAt || 0);
        if (t < start.getTime()) continue;
        const k = dayOf(t);
        if (map[k]) map[k].failed += 1;
      }
      const rows = Object.entries(map).map(([k, v]) => ({ day: k, ...v })).sort((a, b) => a.day.localeCompare(b.day));
      const totals = rows.reduce((acc, r) => ({ sent: acc.sent + r.sent, failed: acc.failed + r.failed }), { sent: 0, failed: 0 });
      return { ok: true, days, rows, totals };
    },

    // ===== S12: 发送模板选择 =====
    async templateActivate(p) {
      const id = String((p && p.id) || '');
      if (id) {
        const t = readTemplates().find((x) => x.id === id);
        if (!t) return { ok: false, error: '模板不存在' };
      }
      writePrefs({ activeTemplateId: id });
      const tpl = activeTemplate();
      return {
        ok: true,
        message: tpl ? `已设为发送模板：${tpl.name}` : '已取消发送模板，改用内置纯文本版。',
        activeTemplate: tpl ? { id: tpl.id, name: tpl.name || '', subject: tpl.subject || '' } : null,
      };
    },

    // ===== S12: 发送前体检 =====
    async preflight() {
      const items = [];
      const st = scheduler.status();
      const accounts = (config.accounts || []).filter((a) => a.enabled !== false);
      if (!accounts.length) {
        items.push({ level: 'block', code: 'accounts', text: '没有启用的发件账号，先到「发件账号」页配置' });
      } else {
        let noPwd = 0;
        for (const a of accounts) {
          try { if (!(await hasSmtpPassword(ctx, String(a.email || '')))) noPwd += 1; } catch { noPwd += 1; }
        }
        items.push(noPwd
          ? { level: 'block', code: 'accounts', text: `${noPwd}/${accounts.length} 个账号没SMTP 密码，发送会失败` }
          : { level: 'pass', code: 'accounts', text: `发件账号 ${accounts.length} 个，SMTP 密码齐全` });
      }

      if (!recipientList.length) {
        items.push({ level: 'block', code: 'recipients', text: '还没导入收件人名单' });
      } else {
        const bad = recipientList.filter((r) => !r || !String(r.email || '').includes('@')).length;
        let blocked = 0;
        let cooling = 0;
        for (const r of recipientList) {
          const email = String((r && r.email) || '').toLowerCase();
          if (!email) continue;
          try { if (scheduler.isBlocked && scheduler.isBlocked(email)) blocked += 1; } catch { /* ignore */ }
          try { if (scheduler.isRecipientCoolingDown && scheduler.isRecipientCoolingDown(email)) cooling += 1; } catch { /* ignore */ }
        }
        items.push(bad
          ? { level: 'warn', code: 'recipients', text: `收件${recipientList.length} 条，其中 ${bad} 条缺邮箱地址` }
          : { level: 'pass', code: 'recipients', text: `收件${recipientList.length} 条，邮箱格式都正常` });
        if (blocked) items.push({ level: 'warn', code: 'recipients', text: `${blocked} 个地址在黑名单里，发送时会被跳过` });
        if (cooling) items.push({ level: 'warn', code: 'recipients', text: `${cooling} 个地址还在冷却期，发送时会被跳过` });
      }

      if (!slotPool) {
        items.push({ level: 'block', code: 'slots', text: '素材池还没导入，正文会全是空白' });
      } else {
        const empty = DEFAULT_SLOTS.filter((k) => !Array.isArray(slotPool[k]) || slotPool[k].length === 0);
        items.push(empty.length
          ? { level: 'warn', code: 'slots', text: `这些槽位没有素材（${empty.join('、')}，对应 % 会留空）` }
          : { level: 'pass', code: 'slots', text: `素材池已就绪（${DEFAULT_SLOTS.map((k) => k + ' ' + slotPool[k].length).join(' · ')}` });
      }

      const tpl = activeTemplate();
      if (!tpl) {
        items.push({ level: 'warn', code: 'template', text: '没有指定「发送模板」，将用内置纯文本版式（推荐到「邮件模板」页选一个）' });
      } else {
        const html = String(tpl.html || '');
        const meta = collectTags(html);
        if (!html.trim()) items.push({ level: 'block', code: 'template', text: `发送模板「${tpl.name}」正文是空的` });
        else items.push({ level: 'pass', code: 'template', text: `发送模板：${tpl.name}（正${meta.images} 张图片）` });
        const knownVars = new Set(['name', 'fullname', 'company', 'country', 'email']);
        const badVars = meta.vars.filter((v) => !knownVars.has(String(v).replace(/[{}]/g, '')));
        if (badVars.length) items.push({ level: 'warn', code: 'template', text: `模板里有不认识的变量：${badVars.slice(0, 4).join(' ')}（发送时会原样保留）` });
        const badMacros = meta.macros.filter((m) => !/^%(Title|Opening|Line1|Line2|Line3|Line4|Closing)%$/i.test(m));
        if (badMacros.length) items.push({ level: 'warn', code: 'template', text: `模板里有不认识的宏：${badMacros.slice(0, 4).join(' ')}` });
        if (meta.images > 1) items.push({ level: 'warn', code: 'template', text: `模板里有 ${meta.images} 张图片，建议控制1 张以内` });

        const subj = String(tpl.subject || '');
        if (!subj.trim()) {
          items.push({ level: 'warn', code: 'subject', text: '模板没填主题行，发送时会用 %Title% 兜底' });
        } else {
          const plain = subj.replace(/%[A-Za-z0-9]+%/g, '').trim();
          const spammy = /[!！]{2,}|FREE|100%|保证|暴利/i.test(plain) || (plain.match(/\b[A-Z]{4,}\b/g) || []).length >= 2;
          items.push(spammy
            ? { level: 'warn', code: 'subject', text: `主题行有垃圾词特征：${plain.slice(0, 40)}` }
            : { level: 'pass', code: 'subject', text: `主题行：${subj.slice(0, 60)}（${plain.length} 字符）` });
        }
      }

      const hasSig = Boolean(String(config.signatureHtml || '').trim() || String(config.signatureText || '').trim());
      items.push(hasSig
        ? { level: 'pass', code: 'signature', text: '签名已配置，发送时自动追加' }
        : { level: 'warn', code: 'signature', text: '签名没配置（建议带姓名/公司/网站）' });
      items.push(String(config.listUnsubscribe || '').trim()
        ? { level: 'pass', code: 'unsub', text: '已配置一键退订' }
        : { level: 'warn', code: 'unsub', text: '没配一键退订（Gmail/Yahoo 批量要求，缺了更容易进垃圾箱）' });

      if (st.running) items.push({ level: 'warn', code: 'scheduler', text: `已有任务在运行，剩余 ${st.remaining} 封；再点放行会按「追加」续发` });
      else if (st.remaining > 0) items.push({ level: 'warn', code: 'scheduler', text: `队列里还${st.remaining} 封没发完，放行会继续发` });
      else items.push({ level: 'pass', code: 'scheduler', text: '当前没有未完成的任务' });

      const sch = config.scheduling || {};
      items.push({ level: 'pass', code: 'pace', text: `节奏：随机间隔 ${sch.minDelaySec ?? 30}~${sch.maxDelaySec ?? 90}s，每账号日上限 ${accounts.map((a) => Number(a.dailyLimit) || 1000).join('/') || '默认'}` });

      const count = (level) => items.filter((i) => i.level === level).length;
      return {
        ok: true,
        items,
        summary: { block: count('block'), warn: count('warn'), pass: count('pass') },
        activeTemplate: tpl ? { id: tpl.id, name: tpl.name || '', subject: tpl.subject || '' } : null,
      };
    },
  };

  // 诊断用：直接调用面板同一套实现，确认「邮件编辑」拿到的宏/变量/收件人是否正常
  const disposeProbe = reg(defineTool({
    name: 'email_blaster_editor_probe',
    description: '诊断：返回「邮件编辑」页初始化时拿到的数据（宏库宏数量、变量、样本收件人）。页面显示「宏库是空的」时用它判断是数据问题还是界面问题。',
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(args, value) { return [{ type: 'text', text: JSON.stringify(value, null, 1) }]; },
    },
    async execute() {
      try {
        const smp = await panelApi.editorSample();
        const list = await panelApi.templatesList();
        const ids = ((list && list.templates) || []).map((t) => t.id);
        const first = ids.length ? await panelApi.templateGet({ id: ids[0] }) : null;
        const tplInfo = first && first.ok ? {
          id: first.template.id,
          name: first.template.name,
          subject: first.template.subject,
          macros: first.template.macros,
          vars: first.template.vars,
          htmlHead: String(first.template.html || '').slice(0, 120),
        } : (list && list.ok ? { templates: ids } : { listError: (list && list.error) || 'no list' });
        const libs = (smp && smp.namedMeta) || [];
        const out = {
          ok: true,
          macroCount: libs.length,
          firstMacros: libs.slice(0, 5).map((m) => m.id + ' / ' + m.name + ' / ' + m.rows + '句'),
          sampleGreeting: (libs.find((m) => m.id === 'Greeting-50') || {}).sample || '',
          hasPool: smp.hasPool,
          slotCounts: smp.slotCounts,
          varMeta: (smp.varMeta || []).map((v) => v.key),
          recipientCount: smp.recipientCount,
          template: tplInfo,
          previewSample: await (async () => {
            if (!first || !first.ok) return null;
            const r = await panelApi.editorPreviewBatch({
              templateId: first.template.id,
              subject: first.template.subject,
              html: first.template.html,
              count: 3,
            });
            if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'preview failed' };
            return {
              ok: true,
              count: r.count,
              leftover: r.leftover,
              dupSubjects: r.dupSubjects,
              subjects: (r.mails || []).map((m) => m.subject),
              firstBody: String(((r.mails || [])[0] || {}).html || '').slice(0, 240),
            };
          })(),
          recipient: smp.recipient,
        };
        return JSON.parse(JSON.stringify(out));
      } catch (err) {
        return { ok: false, error: (err && err.message) || String(err), stack: String((err && err.stack) || '').slice(0, 1200) };
      }
    },
  }));

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/email-blaster-api',
    handler: async (req, res) => {
      const conn = ctx.connection;
      let allowed = true;
      try {
        if (conn && typeof conn.requestRejection === 'function') allowed = conn.requestRejection.call(conn, req) === undefined;
        else if (conn && typeof conn.admit === 'function') allowed = !!conn.admit.call(conn, req);
      } catch { allowed = false; }
      if (!allowed) return sendJson(res, 403, { ok: false, error: 'forbidden' });
      const url = new URL(req.url || '/', 'http://dsh.internal');
      const method = url.searchParams.get('method') || url.pathname.split('/').pop();
      if (!Object.hasOwn(panelApi, method)) return sendJson(res, 404, { ok: false, error: `unknown method: ${method}` });
      try {
        const payload = req.method === 'POST' ? await readJsonBody(req) : Object.fromEntries(url.searchParams);
        const value = await panelApi[method](payload);
        return sendJson(res, 200, value && typeof value === 'object' ? value : { ok: true, value });
      } catch (err) {
        return sendJson(res, 200, { ok: false, error: (err && err.message) || String(err) });
      }
    },
  }), 'email-blaster: panel api');

  return () => {
    disposeTool?.();
    disposeErrors?.();
    disposeSpamCheck?.();
    disposeRecycle?.();
    disposeImport?.();
    disposeCompose?.();
    disposeRecipients?.();
    disposeFilter?.();
    disposeGenerate?.();
    disposeCustom?.();
    disposeAccounts?.();
    disposeTestSend?.();
    disposeProbe?.();
    disposeSend?.();
    disposeTasks?.();
    disposeSendStatus?.();
    disposeSendControl?.();
    logger?.info?.('[email-blaster] skeleton disposed');
  };
}