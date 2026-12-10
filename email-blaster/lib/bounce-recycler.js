/**
 * 退信 / 退订自动回收（bounce & unsubscribe recycler）。
 *
 * 来源：1&1/双翼的「退信和退订的回收」机制（EDM Business.ENU 里
 * `Keywords to identify bounced in emails` / `Keywords to identify unsubscribes`
 * / `ImportBounces` / `ImportUnsubscribes` / `Bounce default settings`）。
 *
 * 为什么必须有：SES 的退信率一旦超过 8% 会直接停发；而退订不处理等于继续
 * 骚扰，投诉（complaint）比退信更快让你失去发信权。这两类地址必须自动进
 * 永久黑名单，而不是靠人翻邮箱。
 *
 * 三种输入都支持：IMAP 邮箱（imap-client.js）、本地 .eml 文件夹、直接贴原文。
 * 纯解析函数无副作用，便于测试。
 */
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';

const EMAIL_RE = /[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const IGNORE_MAILBOXES = /^(postmaster|mailer-daemon|mail-daemon|no-?reply|donotreply|bounce[sd]?|abuse)@/i;

const BOUNCE_FROM = /(mailer-daemon|postmaster|mail-daemon|bounce[sd]?[-._]?|returned)/i;
const BOUNCE_SUBJECT = /(undeliverable|undelivered|delivery status|delivery (has )?failed|delivery failure|failure notice|returned mail|mail delivery (failed|failure)|退信|退回|投递失败|未能投递|无法投递|退件|发送失败)/i;
const HARD_HINTS = /(5\.\d\.\d|\b550\b|\b551\b|\b552\b|\b553\b|\b554\b|does not exist|user unknown|no such user|unknown (user|recipient)|recipient (address )?not found|invalid recipient|mailbox unavailable|address (rejected|not found)|no mailbox|account (has been )?(disabled|closed)|域名不存在|用户不存在|邮箱不存在|地址不存在|收件人不存在|不存在该(用户|邮箱|地址)|拒绝接收|被拒收)/i;
const SOFT_HINTS = /(4\.\d\.\d|\b450\b|\b451\b|\b452\b|mailbox (is )?full|over quota|quota exceeded|temporarily|try again|greylist|deferred|延时|延迟|邮箱已满|空间已满|稍后重试)/i;
const UNSUB_STRONG = /(unsubscribe me|remove me|take me off|stop (emailing|sending|contacting)|do not (email|contact|send)|don'?t (email|contact|send)|opt[- ]?out|退订|取消订阅|不要再发|别再发|不要发邮件|删除我的邮箱|请停止发送)/i;
const UNSUB_WEAK = /(unsubscribe|opt[- ]?out|退订)/i;

/** RFC 2047 编码字（=?utf-8?B?xxx?=）解码。 */
export function decodeRfc2047(str = '') {
  return String(str).replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (all, charset, enc, data) => {
    try {
      if (/^[Bb]$/.test(enc)) return Buffer.from(data, 'base64').toString('utf8');
      const bytes = data.replace(/_/g, ' ').replace(/=([A-Fa-f0-9]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
      return Buffer.from(bytes, 'latin1').toString('utf8');
    } catch {
      return all;
    }
  });
}

/** quoted-printable 解码（用于退信正文里的中文/长行）。 */
export function decodeQuotedPrintable(str = '') {
  const unfolded = String(str).replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < unfolded.length; i += 1) {
    const ch = unfolded[i];
    if (ch === '=' && /^[A-Fa-f0-9]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unfolded.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function parseHeaderBlock(block = '') {
  const headers = {};
  const lines = String(block).split(/\r?\n/);
  let current = null;
  for (const line of lines) {
    if (/^[ \t]/.test(line) && current) {
      headers[current] += ` ${line.trim()}`;
      continue;
    }
    const m = /^([!-9;-~]+):\s?(.*)$/.exec(line);
    if (m) {
      current = m[1].toLowerCase();
      headers[current] = m[2];
    }
  }
  return headers;
}

function decodeTransfer(headers, body) {
  const enc = String(headers['content-transfer-encoding'] || '').toLowerCase().replace(/\s+/g, '');
  if (enc === 'base64') {
    try { return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8'); } catch { return body; }
  }
  if (enc === 'quoted-printable') return decodeQuotedPrintable(body);
  return body;
}

/** HTML → 纯文本（退信正文里常是 HTML 表格）。 */
export function stripHtml(html = '') {
  return String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 取某个 content-type 的 boundary。 */
function boundaryOf(headers) {
  const ct = String(headers['content-type'] || '');
  const m = /boundary="?([^";]+)"?/i.exec(ct);
  return m ? m[1] : null;
}

/** 递归解析 MIME，收集可读文本（优先 text/plain）。 */
function collectText(headers, body, depth = 0, acc = { plain: [], html: [] }) {
  if (depth > 4) return acc;
  const ct = String(headers['content-type'] || 'text/plain').toLowerCase();
  const boundary = boundaryOf(headers);
  if (ct.startsWith('multipart/') && boundary) {
    const chunks = String(body).split(`--${boundary}`);
    for (const chunk of chunks) {
      if (!chunk || /^--/.test(chunk.trim())) continue;
      const trimmed = chunk.replace(/^\r?\n/, '');
      const sep = trimmed.search(/\r?\n\r?\n/);
      const head = sep >= 0 ? trimmed.slice(0, sep) : trimmed;
      const rest = sep >= 0 ? trimmed.slice(sep).replace(/^\r?\n\r?\n/, '') : '';
      collectText(parseHeaderBlock(head), rest, depth + 1, acc);
    }
    return acc;
  }
  const decoded = decodeTransfer(headers, body);
  if (ct.startsWith('text/html')) acc.html.push(decoded);
  else if (ct.startsWith('message/rfc822')) {
    // 被转发的原始退信：继续往里拆
    const sep = decoded.search(/\r?\n\r?\n/);
    const head = sep >= 0 ? decoded.slice(0, sep) : '';
    const rest = sep >= 0 ? decoded.slice(sep + 2) : decoded;
    const inner = parseHeaderBlock(head);
    if (inner['content-type']) collectText(inner, rest, depth + 1, acc);
    else acc.plain.push(decoded);
  } else acc.plain.push(decoded);
  return acc;
}

/**
 * 解析一封 .eml 原文。
 * @returns {{from:string,to:string,subject:string,date:string,text:string,html:string}}
 */
export function parseEml(raw = '') {
  const normalized = String(raw).replace(/\r\n/g, '\n');
  const match = /\n\n/.exec(normalized);
  const headBlock = match ? normalized.slice(0, match.index) : normalized;
  const bodyBlock = match ? normalized.slice(match.index + 2) : '';
  const headers = parseHeaderBlock(headBlock);
  const acc = collectText(headers, bodyBlock);
  return {
    from: decodeRfc2047(String(headers.from || '')).trim(),
    to: decodeRfc2047(String(headers.to || '')).trim(),
    subject: decodeRfc2047(String(headers.subject || '')).trim(),
    date: String(headers.date || '').trim(),
    text: [...acc.plain, stripHtml(acc.html.join('\n'))].join('\n').trim(),
    html: acc.html.join('\n'),
    headers,
  };
}

/** 从 From 头里取地址（"Name <a@b.com>" → a@b.com）。 */
export function addressOf(value = '') {
  const m = /<([^<>@\s]+@[^<>@\s]+)>/.exec(String(value)) || /([A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i.exec(String(value));
  return m ? m[1].toLowerCase() : '';
}

/** 正文里出现的所有邮箱地址（去重、小写）。 */
export function extractAddresses(text = '') {
  const out = new Set();
  for (const m of String(text).matchAll(EMAIL_RE)) {
    const addr = m[0].toLowerCase().replace(/[.,;:)]+$/, '');
    if (addr.length > 5) out.add(addr);
  }
  return [...out];
}

/**
 * 判定一封信属于：退信（硬/软）、退订、还是无关。
 * @param {{from?:string, subject?:string, text?:string, html?:string}} mail
 * @param {{ownAddresses?:string[], extraEmails?:string[]}} [opts]
 */
export function classifyMessage(mail = {}, opts = {}) {
  const own = new Set((opts.ownAddresses || []).map((a) => String(a).toLowerCase()));
  const fromAddr = addressOf(mail.from || '');
  const subject = String(mail.subject || '');
  const text = `${subject}\n${mail.text || ''}`;
  const html = String(mail.html || '');
  const isBounce = BOUNCE_FROM.test(mail.from || '') || BOUNCE_SUBJECT.test(subject);

  if (isBounce) {
    const hard = HARD_HINTS.test(text);
    const soft = !hard && SOFT_HINTS.test(text);
    const headers = mail.headers || {};
    const headerText = Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\n');
    // 优先用结构化字段：Final-Recipient / Original-Recipient / X-Failed-Recipients（含邮件头）
    const structured = [
      /final-recipient:\s*(?:rfc822\s*;\s*)?([^\s;<>]+@[^\s;<>]+)/i,
      /original-recipient:\s*(?:rfc822\s*;\s*)?([^\s;<>]+@[^\s;<>]+)/i,
      /x-failed-recipients:\s*([^\s,;]+@[^\s,;]+)/i,
    ];
    const haystack = `${text}\n${headerText}`;
    const direct = structured.map((re) => re.exec(haystack)).filter(Boolean).map((m) => m[1].toLowerCase());
    let candidates = direct;
    if (candidates.length === 0) {
      // DSN 正文里常见两类写法：`<addr>: host ... said: 550 ...` 和 `addr@dom: 550 ...`
      const dsnInline = [
        ...text.matchAll(/<([^\s<>@]+@[^\s<>]+)>\s*:/g),
        ...text.matchAll(/([^\s<>@,;:]+@[^\s<>@,;:]+\.[a-z]{2,})\s*:\s*(?:host|mx|smtp|mail)\b/gi),
      ].map((m) => m[1].toLowerCase());
      const robotSender = IGNORE_MAILBOXES.test(fromAddr);
      const fromDomain = robotSender ? (fromAddr.split('@')[1] || '').toLowerCase() : '';
      const makeClean = (useDomain) => (a) =>
        a &&
        !own.has(a) &&
        a !== fromAddr &&
        !IGNORE_MAILBOXES.test(a) &&
        !(useDomain && fromDomain && a.endsWith(`@${fromDomain}`));
      const pick = (list) => {
        const strict = list.filter(makeClean(true));
        return (strict.length ? strict : list.filter(makeClean(false)));
      };
      candidates = pick(dsnInline);
      if (candidates.length === 0) {
        candidates = pick(extractAddresses(`${text}\n${stripHtml(html)}`));
      }
      candidates = [...new Set(candidates)].slice(0, 10);
    }
    const evidence = (text.split('\n').find((l) => HARD_HINTS.test(l) || SOFT_HINTS.test(l)) || subject).slice(0, 200);
    return {
      kind: 'bounce',
      hard,
      soft,
      addresses: [...new Set(candidates)].filter((a) => !own.has(a)),
      reason: hard ? '硬退信（地址不存在/被拒）' : soft ? '软退信（临时失败/邮箱满）' : '退信（未判定硬软）',
      evidence,
      from: fromAddr,
    };
  }

  // 退订：多为真人回复原信
  const strong = UNSUB_STRONG.test(text);
  const weak = UNSUB_WEAK.test(text);
  const looksReply = /^re[:\s]/i.test(subject);
  const short = String(mail.text || '').length < 800;
  if (strong || (weak && looksReply && short)) {
    const addr = fromAddr && !own.has(fromAddr) && !IGNORE_MAILBOXES.test(fromAddr) ? fromAddr : '';
    return {
      kind: 'unsubscribe',
      hard: false,
      soft: false,
      addresses: addr ? [addr] : [],
      reason: '收件人要求退订/停止联系',
      evidence: (String(mail.text || '').split('\n').find((l) => UNSUB_STRONG.test(l) || UNSUB_WEAK.test(l)) || subject).slice(0, 200),
      from: fromAddr,
    };
  }

  return { kind: 'none', hard: false, soft: false, addresses: [], reason: '', evidence: '', from: fromAddr };
}

/**
 * 把一批信件跑一遍分类，并把硬退信/退订写进调度器永久黑名单。
 * @param {Array} messages [{from,subject,text,html}]
 * @param {{scheduler:object, ownAddresses?:string[], dryRun?:boolean}} opts
 */
export async function recycleMessages(messages = [], opts = {}) {
  const scheduler = opts.scheduler;
  const dryRun = Boolean(opts.dryRun);
  const report = {
    scanned: messages.length,
    hardBounces: [],
    softBounces: [],
    unsubscribes: [],
    ignored: 0,
    blocked: [],
    dryRun,
  };
  const logLines = [];
  for (const mail of messages) {
    const c = classifyMessage(mail, { ownAddresses: opts.ownAddresses });
    if (c.kind === 'none') {
      report.ignored += 1;
      continue;
    }
    const entry = { addresses: c.addresses, reason: c.reason, evidence: c.evidence, subject: mail.subject || '' };
    if (c.kind === 'bounce') {
      if (c.hard) report.hardBounces.push(entry);
      else report.softBounces.push(entry);
    } else {
      report.unsubscribes.push(entry);
    }
    if (dryRun || !scheduler) continue;
    const sesCode = c.kind === 'unsubscribe' ? 'unsubscribe' : c.hard ? 'bounce-hard' : 'bounce-soft';
    // 只有硬退信和退订才永久拉黑；软退信留着下次再试
    if (sesCode === 'bounce-soft') continue;
    for (const addr of c.addresses) {
      scheduler.blockAddress(addr, { advice: c.reason, sesCode });
      report.blocked.push({ email: addr, reason: c.reason, sesCode });
      logLines.push(JSON.stringify({ at: Date.now(), email: addr, sesCode, reason: c.reason, evidence: c.evidence }));
    }
  }
  if (!dryRun && scheduler && report.blocked.length) {
    await scheduler.saveBlocklist();
    try {
      await appendFile(join(scheduler.workDir, 'bounce-log.ndjson'), `${logLines.join('\n')}\n`, 'utf8');
    } catch { /* 日志写失败不影响拉黑 */ }
  }
  return report;
}

/** 从 IMAP 拉未读邮件并解析（markSeen=false 时不改已读状态）。 */
export async function fetchUnseenMessages(client, { mailbox = 'INBOX', maxMessages = 50, markSeen = false } = {}) {
  await client.select(mailbox);
  const uids = await client.searchUnseen();
  const picked = uids.slice(-Math.max(1, Math.min(maxMessages, 500))); // 取最新的一批
  const messages = [];
  const errors = [];
  for (const uid of picked) {
    try {
      const raw = await client.fetchFull(uid);
      if (!raw) continue;
      const parsed = parseEml(raw);
      messages.push({ ...parsed, uid });
      if (markSeen) await client.markSeen(uid);
    } catch (err) {
      errors.push({ uid, error: String(err?.message || err) });
    }
  }
  return { messages, errors, total: uids.length };
}

export { BOUNCE_SUBJECT, BOUNCE_FROM, UNSUB_STRONG };
