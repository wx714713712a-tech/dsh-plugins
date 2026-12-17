/**
 * Host half of Workspace File Curator.
 *
 * Registers a small authenticated HTTP API on the DSH host. All state lives
 * inside the session's workspace under `.dsh-file-curator/`, so it travels with
 * the workspace and survives restarts:
 *   - meta.json          : per-file category / audience / pin / important / note
 *   - recycle/ + index   : recoverable recycle bin
 *   - scratch.md         : the "scratchpad" — quick notes, injectable into chat
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  isWindows,
  sendToSystemBin,
  restoreFromSystemBin,
  binRecordStatus,
  binSize,
} from './recycle-win.js';

// Open a path with the OS default handler. On Windows explorer.exe opens a
// file with its associated app and a folder in File Explorer; macOS `open`,
// Linux `xdg-open`. Detached so the host process is not held open.
//
// Windows needs a native spelling: `explorer.exe` silently falls back to the
// user's Documents folder when handed forward slashes or a `/`-joined path,
// which is exactly how the tree reports workspace files. Hand it backslashes.
function nativePath(target) {
  return process.platform === 'win32' ? String(target).replace(/\//g, '\\') : String(target);
}
function openWithSystem(target) {
  try {
    const file = nativePath(target);
    let child;
    if (process.platform === 'win32') child = spawn('explorer.exe', [file], { detached: true, stdio: 'ignore' });
    else if (process.platform === 'darwin') child = spawn('open', [file], { detached: true, stdio: 'ignore' });
    else child = spawn('xdg-open', [file], { detached: true, stdio: 'ignore' });
    if (child) child.unref();
    return true;
  } catch {
    return false;
  }
}

const META_DIR = '.dsh-file-curator';
const META_FILE = 'meta.json';
const RECYCLE_DIR = 'recycle';
const RECYCLE_INDEX = 'recycle-index.json';
const SCRATCH_FILE = 'scratch.md';
const SCRATCH_BACKUP_DIR = 'scratch-backup';
const SCRATCH_BACKUP_KEEP = 20;

// Scratchpad scope: 'workspace' is the shared pad every window sees; 'session'
// is a pad private to the current conversation window, stored under a per-session
// subfolder so it never leaks into other windows. Anything that is not exactly
// 'session' falls back to the shared pad — migration-safe, old data untouched.
const SCRATCH_SESSION_DIR = 'sessions';
const SCRATCH_AI_FILE = 'scratch-ai.md';
// Write-time separator stamped before each discrete scratch entry, so the
// pad reads as a dated log: entry boundaries stay visible at a glance and
// the AI pass can split on them. Format: —— YYYY-MM-DD HH:mm:ss ——
function scratchStamp(d) {
  const t = d instanceof Date ? d : new Date();
  const p = (n) => String(n).padStart(2, '0');
  return '—— ' + t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate())
    + ' ' + p(t.getHours()) + ':' + p(t.getMinutes()) + ':' + p(t.getSeconds()) + ' ——';
}
const SCRATCH_STAMP_LINE = /^——\s*\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?\s*——$/;
function scratchScope(info) {
  const s = info && info.scope === 'session' ? 'session' : 'workspace';
  const raw = info && info.sessionId != null ? String(info.sessionId) : '';
  // The session id becomes the pad's folder name, so be strict: anything with a
  // path separator or a leading dot, and any id made only of dots ('' or '..'),
  // is rejected — it must never be able to climb out of sessions/<id>/.
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 128);
  const noDots = /^[._-]+$/.test(cleaned);
  const usable = /^[A-Za-z0-9]/.test(cleaned) && !noDots && !cleaned.includes('..');
  const sid = usable ? cleaned : '';
  return { scope: s, sid, hasSid: s === 'session' && !!sid };
}

// --- Scratchpad organizer -------------------------------------------------
// A scratchpad grows into a pile of pasted fragments. This pass makes it
// readable again WITHOUT rewriting what the user wrote: it parses the text into
// blocks (headings, bullets, paragraphs, code fences), drops exact duplicates,
// groups the rest under the nearest heading, and emits tidy markdown. Wording is
// never reworded — only ordering, grouping and de-duplication change.
const SCRATCH_HEADING_MAX = 60;
function scratchNormKey(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。、；：！？,.;:!?"'“”‘’（）()\[\]【】《》<>~`|]/g, '');
}
function organizeScratchText(raw, opts) {
  const o = opts || {};
  const norm = String(raw || '').replace(/\r\n?/g, '\n');
  const lines = norm.split('\n');
  const isBulletLine = (t) => /^([-*•·]|\d{1,2}[.)])\s+/.test(t);
  const isHeadingLine = (t) => /^#{1,6}\s+/.test(t)
    || (/^([一二三四五六七八九十百]+[、.]|\d{1,2}[.、)]\s*)/.test(t)
      && t.length <= SCRATCH_HEADING_MAX && !/[。；;]$/.test(t));
  // Tables, ASCII diagrams and indented code must survive verbatim: joining
  // their lines with spaces destroys the alignment that carries the meaning.
  const isPreformattedLine = (raw) => /^\s{2,}\S/.test(raw)
    || /[│┌└├┤┬┴┼─━╭╮╯╰|]/.test(raw)
    || /\t/.test(raw)
    || /^\s*[+][-+]{3,}/.test(raw);
  const isPreformattedBlock = (lines) => {
    const body = lines.filter((l) => l.trim());
    if (body.length < 2) return false;
    const hits = body.filter((l) => isPreformattedLine(l)).length;
    return hits >= Math.ceil(body.length * 0.5);
  };

  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t) { i++; continue; }
    if (t.startsWith('```')) {
      const buf = [lines[i]];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) { buf.push(lines[i]); i++; }
      if (i < lines.length) { buf.push(lines[i]); i++; }
      blocks.push({ kind: 'code', text: buf.join('\n') });
      continue;
    }
    // A run of preformatted lines (table / diagram / indented snippet) is kept
    // as one verbatim block, before any prose merging can flatten it.
    if (isPreformattedLine(lines[i])) {
      const buf = [lines[i]];
      i++;
      while (i < lines.length && lines[i].trim() && isPreformattedLine(lines[i])) { buf.push(lines[i]); i++; }
      blocks.push({ kind: 'code', text: buf.join('\n') });
      continue;
    }
    if (/^#{1,6}\s+/.test(t)) {
      blocks.push({ kind: 'heading', text: t.replace(/^#{1,6}\s+/, '').trim() });
      i++; continue;
    }
    // Write-time separators become section headings, so the tidy pass keeps
    // each stamped entry under its own time heading instead of a bullet.
    if (SCRATCH_STAMP_LINE.test(t)) {
      blocks.push({ kind: 'heading', text: t });
      i++; continue;
    }
    if (isBulletLine(t)) {
      blocks.push({ kind: 'bullet', text: t.replace(/^([-*•·]|\d{1,2}[.)])\s+/, '').trim() });
      i++; continue;
    }
    if (isHeadingLine(t)) {
      blocks.push({ kind: 'heading', text: t.replace(/^([一二三四五六七八九十百]+[、.]|\d{1,2}[.、)]\s*)/, '').trim() || t });
      i++; continue;
    }
    // Collect a prose paragraph. Only genuinely prose-like lines are merged, and
    // the signal is the line ENDING mid-sentence (a trailing comma / enumeration
    // mark). A run of short notes — repeated reminders, one-line TODOs — never
    // ends that way, so each stays its own item and de-duplication can see the
    // repeats instead of finding one glued sentence.
    const proseLike = (s) => s.length >= 12 && /[，,、]$/.test(s);
    const buf = [t];
    i++;
    if (proseLike(t)) {
      while (i < lines.length) {
        // Keep absorbing only while the line we just took ends mid-sentence.
        if (!proseLike(buf[buf.length - 1])) break;
        const n = lines[i].trim();
        if (!n) break;
        if (isPreformattedLine(lines[i])) break;
        if (n.startsWith('```') || /^#{1,6}\s+/.test(n) || isBulletLine(n) || isHeadingLine(n)) break;
        buf.push(n); i++;
      }
    }
    if (buf.length > 1 && isPreformattedBlock(buf)) {
      blocks.push({ kind: 'code', text: buf.join('\n') });
    } else {
      blocks.push({ kind: 'para', text: buf.join(' ') });
    }
  }

  const UNTITLED = o.untitled || '未归类';
  const seen = new Set();
  const sections = [];
  let cur = null;
  let dropped = 0;
  const take = (kind, text) => {
    const key = scratchNormKey(text);
    if (!key) return;
    if (seen.has(key)) { dropped++; return; }
    seen.add(key);
    if (!cur) { cur = { title: UNTITLED, items: [] }; sections.push(cur); }
    cur.items.push({ kind, text });
  };
  for (const b of blocks) {
    if (b.kind === 'heading') {
      const key = scratchNormKey(b.text);
      if (seen.has(key)) { dropped++; continue; }
      seen.add(key);
      cur = { title: b.text, items: [] };
      sections.push(cur);
      continue;
    }
    take(b.kind, b.text);
  }

  // Drop sections left empty by de-duplication: a heading with nothing under it
  // is noise, and the whole point of this pass is a readable page.
  const kept = sections.filter((s) => s.items.length > 0);
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const out = ['# 速记（整理版 ' + stamp + '）'];
  let itemCount = 0;
  for (const s of kept) {
    out.push('', '## ' + s.title);
    for (const it of s.items) {
      itemCount++;
      if (it.kind === 'code') { out.push('', it.text, ''); continue; }
      if (it.text.length > 300) { out.push('', it.text, ''); continue; }
      out.push('- ' + it.text);
    }
  }
  const text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  return {
    text,
    stats: {
      beforeChars: String(raw || '').length,
      afterChars: text.length,
      sections: kept.length,
      items: itemCount,
      dropped,
    },
  };
}

export const inject = ['webServer', 'sessions', 'connection'];

export function apply(ctx) {
  // Reuse the host's own request trust decision (same as /api).
  //
  // `connection.admit(request)` takes a ConnectionTrustRequest —
  // `{ headers, method, url, socket, signal }` — NOT the raw HTTP request
  // object. Passing `req` itself leaves `headers` undefined and admit()
  // rejects everything: that was the "forbidden" bug (every /wfc-api call
  // 403'd, and the selection "write to scratch" failed the same way). It
  // returns a PeerAdmission — `{ peer: PeerScope }` when admitted,
  // `{ rejection: 401|403|503 }` when not — NEVER a boolean, so judge by
  // the presence of `peer`, not truthiness. Fail closed on any doubt:
  // admit() itself performs the Host/Origin checks before credentials, so
  // a loopback shortcut here would re-open a DNS-rebinding hole.
  const fence = (req, peer) => {
    // The route declares auth: 'required', so the host has already admitted a
    // credentialled peer and hands it to the handler — that is the trust
    // decision, no re-check needed.
    if (peer) return true;
    const conn = ctx.connection;
    try {
      if (conn && typeof conn.admit === 'function') {
        const admission = conn.admit.call(conn, {
          headers: req.headers,
          method: req.method,
          url: req.url,
          socket: req.socket,
          signal: req.signal,
        });
        return !!(admission && admission.peer);
      }
    } catch {
      return false;
    }
    // No connection service available (should not happen: 'connection' is in
    // inject, so apply() would not even run without it). Stay permissive only
    // in that degenerate case — there is no trust decision to defer to.
    return true;
  };

  async function cwdOf(sessionId) {
    const session = ctx.sessions && ctx.sessions.get(sessionId);
    if (!session) throw Object.assign(new Error('session not found'), { code: 'no-session' });
    const wd = ctx.get('workingDirectory');
    const cwd = (wd && wd.get(session)) || (session.header && session.header.cwd);
    if (!cwd) throw Object.assign(new Error('workspace directory unavailable'), { code: 'no-cwd' });
    return cwd;
  }

  const metaDir = (cwd) => path.join(cwd, META_DIR);
  const metaPath = (cwd) => path.join(metaDir(cwd), META_FILE);
  const recycleDir = (cwd) => path.join(metaDir(cwd), RECYCLE_DIR);
  const recycleIndexPath = (cwd) => path.join(metaDir(cwd), RECYCLE_INDEX);
  const scratchPath = (cwd) => path.join(metaDir(cwd), SCRATCH_FILE);
  // Scope-aware scratch locations. Workspace scope keeps the historical paths
  // (scratch.md / scratch-backup/ at the meta root); session scope lives under
  // sessions/<id>/ so one window's pad never shows up in another.
  const scratchDirFor = (cwd, sc) => sc.hasSid
    ? path.join(metaDir(cwd), SCRATCH_SESSION_DIR, sc.sid)
    : metaDir(cwd);
  const scratchPathFor = (cwd, sc) => path.join(scratchDirFor(cwd, sc), SCRATCH_FILE);
  const scratchAiPathFor = (cwd, sc) => path.join(scratchDirFor(cwd, sc), SCRATCH_AI_FILE);
  const scratchBackupDirFor = (cwd, sc) => sc.hasSid
    ? path.join(scratchDirFor(cwd, sc), SCRATCH_BACKUP_DIR)
    : path.join(metaDir(cwd), SCRATCH_BACKUP_DIR);

  async function ensureDir(d) { await fs.mkdir(d, { recursive: true }); }
  async function readJson(p, fallback) {
    try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return fallback; }
  }
  async function writeJson(p, v) {
    await ensureDir(path.dirname(p));
    await fs.writeFile(p, JSON.stringify(v, null, 2), 'utf8');
  }
  async function loadMeta(cwd) {
    const m = await readJson(metaPath(cwd), null);
    if (m && typeof m === 'object' && m.files && typeof m.files === 'object') return m;
    return { version: 1, files: {} };
  }

  // --- Plugin-internal AI organize ------------------------------------------
  // The old path injected a prompt into the chat draft and waited for the user
  // to send it, then watched scratch-ai.md land (up to 3 minutes of polling).
  // Instead the host calls the current session's model directly via the `llm`
  // service and writes scratch-ai.md itself. `llm`/`agentDefaultModel` are
  // fetched through the generic locator (not hard-injected) so the panel still
  // loads on a host without them — the handler then reports unavailable
  // instead of the whole plugin failing to apply. Pure text transform: no
  // tools, and the model never touches the filesystem.
  // Default pass = summarize, don't reformat: walk the raw pad in its
  // original (chronological) order and write one SHORT record per topic,
  // topic order taken from the raw pad. This is a real summary (rewritten,
  // roughly a third of the length), NOT a line-by-line copy with numbers —
  // the earlier "preserve every fact, don't merge" wording made the model
  // copy verbatim. Facts to keep are narrowed to the load-bearing ones.
  const SCRATCH_AI_DEFAULT_INSTRUCTIONS = [
    '你是速记板总结助手。把用户给出的速记原文总结成一份简短的记录，',
    '而不是把原文换个形式再抄一遍：',
    '严格禁止逐行照抄原文、只给每行加个编号、按原文换行拆条；',
    '用自己的话重写，合并同一主题下的多句或多段为一条简短记录，',
    '整篇长度约为原文的三分之一（原文越长压缩越多），删掉铺陈、',
    '寒暄和可省略的细节，但必须改写，不能复制原句。',
    '按原文从先到后的顺序组织：第一个主题在前、第二个在后，',
    '不要按重要程度重新排序，不要把后面的主题提前；',
    '只合并同一主题内部的内容，不要跨主题搬运合并。',
    '每条记录单独成段、一句话讲清要点，不要加「1. 2. 3.」序号，',
    '不要用项目符号，时间本身（或原文顺序）已表明先后；',
    '主题多时可以用原文的一级标题作小标题分组，标题下各条仍不编号。',
    '保留真正关键的信息：URL、端口、数字、日期、代码标识符（如字段名、',
    '函数名）、已确定的结论和下一步建议；可以舍弃次要枚举细节、',
    '举例说明和重复表述。原文明示了时间就写出时间，',
    '没有写时间的不要编造，靠原文顺序体现先后；',
    '不要新增原文没有的条目，不要给每条硬凑「前因后果」。',
    '原文若有「—— 年-月-日 时:分:秒 ——」式的时间分隔线，它是条目边界：',
    '把分隔线原样保留在每条总结的开头当条头，下面写总结段落，',
    '不要把时间改成编号、不要删掉时间，',
    '不要把不同时间条目的内容合并到一起；没有时间分隔线的旧内容',
    '按原顺序正常总结即可，不要为它编造时间，也不要加序号。',
    '表格和示意图若承载关键信息则原样保留并放在对应条目的位置，',
    '若太长无法内嵌只标注其位置。保持与原文相同的语言，',
    '只输出总结后的 Markdown，不要加额外解释，不要用代码围栏包裹整篇。',
  ].join('');
  const SCRATCH_AI_TIMEOUT_MS = 180000;
  function cleanAiText(s) {
    let t = String(s || '').trim();
    // Models sometimes wrap the whole answer in a markdown fence; unwrap it.
    const m = t.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i);
    if (m) t = m[1].trim();
    return t;
  }
  // Back up the raw pad before an AI pass (same History behaviour as the
  // local organizer and scratchAiSet): keep the newest SCRATCH_BACKUP_KEEP.
  async function backupScratchRaw(cwd, sc, raw) {
    if (!raw || !raw.trim()) return null;
    const bdir = scratchBackupDirFor(cwd, sc);
    await ensureDir(bdir);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = stamp + '.md';
    await fs.writeFile(path.join(bdir, name), raw, 'utf8');
    try {
      const all = (await fs.readdir(bdir)).filter((n) => n.endsWith('.md')).sort();
      for (const old of all.slice(0, Math.max(0, all.length - SCRATCH_BACKUP_KEEP))) {
        await fs.rm(path.join(bdir, old), { force: true });
      }
    } catch { /* pruning is best-effort */ }
    return name;
  }
  function modelFromSelection(sel) {
    if (!sel || typeof sel !== 'object') return null;
    const provider = sel.provider || sel.providerId || sel.provider_id;
    const model = sel.model || sel.modelId || sel.model_id;
    if (provider && model) return { provider: String(provider), model: String(model) };
    if (sel.selection && typeof sel.selection === 'object') return modelFromSelection(sel.selection);
    return null;
  }
  function providerIdOf(el) {
    if (typeof el === 'string') return el || null;
    if (el && typeof el === 'object') return el.id || el.provider || el.name || null;
    return null;
  }
  function modelIdOf(m) {
    if (typeof m === 'string') return m || null;
    if (m && typeof m === 'object') return m.id || m.model || m.modelId || m.name || null;
    return null;
  }
  function modelFromProviderList(list) {
    const arr = Array.isArray(list) ? list : (list && Array.isArray(list.providers) ? list.providers : []);
    for (const el of arr) {
      const provider = providerIdOf(el);
      if (!provider || typeof el !== 'object') continue;
      const models = Array.isArray(el.models) ? el.models : (Array.isArray(el.modelIds) ? el.modelIds : []);
      for (const m of models) {
        const mid = modelIdOf(m);
        if (mid) return { provider: String(provider), model: String(mid) };
      }
    }
    return null;
  }
  // Resolve the model the current session is actually running on. Prefer the
  // session's own header/context; fall back to the agent default selection,
  // then to the first configured provider's first model. Throws when nothing
  // usable exists, so the caller can report unavailable instead of guessing.
  async function resolveScratchAiModel(sessionId) {
    const llm = typeof ctx.get === 'function' ? ctx.get('llm') : undefined;
    if (!llm || typeof llm.stream !== 'function') throw new Error('llm service unavailable');
    const session = ctx.sessions && typeof ctx.sessions.get === 'function' ? ctx.sessions.get(sessionId) : undefined;
    if (session) {
      try {
        const h = typeof session.requestHeader === 'function' ? session.requestHeader() : undefined;
        if (h && h.config && h.config.provider && h.config.model) {
          return { provider: String(h.config.provider), model: String(h.config.model) };
        }
      } catch { /* try the next source */ }
      try {
        const rc = typeof session.requestContext === 'function' ? session.requestContext() : undefined;
        if (rc && rc.provider && rc.model) return { provider: String(rc.provider), model: String(rc.model) };
      } catch { /* try the next source */ }
    }
    try {
      const adm = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : undefined;
      if (adm && typeof adm.currentSelection === 'function') {
        const m = modelFromSelection(await adm.currentSelection());
        if (m) return m;
      }
    } catch { /* try the next source */ }
    if (typeof llm.listProviders === 'function') {
      try {
        const list = await llm.listProviders();
        const m = modelFromProviderList(list);
        if (m) return m;
        // Provider ids without an embedded model list: ask for its models.
        const arr = Array.isArray(list) ? list : (list && Array.isArray(list.providers) ? list.providers : []);
        if (typeof llm.listModels === 'function') {
          for (const el of arr) {
            const pid = providerIdOf(el);
            if (!pid) continue;
            try {
              const ms = await llm.listModels(pid);
              const marr = Array.isArray(ms) ? ms : (ms && Array.isArray(ms.models) ? ms.models : []);
              for (const mm of marr) {
                const mid = modelIdOf(mm);
                if (mid) return { provider: String(pid), model: String(mid) };
              }
            } catch { /* try the next provider */ }
          }
        }
      } catch { /* nothing usable */ }
    }
    throw new Error('no model available (current session has no model header and no fallback provider/model found)');
  }
  // Collect a full text completion from llm.stream. Text arrives as
  // text-delta chunks; block-end carries the same text whole, so it is only
  // used when no deltas were seen. A finish reason of error/aborted fails.
  async function collectScratchAiText(options) {
    const llm = typeof ctx.get === 'function' ? ctx.get('llm') : undefined;
    if (!llm || typeof llm.stream !== 'function') throw new Error('llm service unavailable');
    const ac = new AbortController();
    const timer = setTimeout(() => { try { ac.abort(); } catch { /* ignore */ } }, SCRATCH_AI_TIMEOUT_MS);
    let out = '';
    let gotDelta = false;
    try {
      const stream = llm.stream({ ...options, signal: ac.signal });
      for await (const chunk of stream) {
        if (!chunk || typeof chunk !== 'object') continue;
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
          out += chunk.text;
          gotDelta = true;
        } else if (chunk.type === 'block-end' && !gotDelta && chunk.block && chunk.block.type === 'text' && typeof chunk.block.text === 'string') {
          out = chunk.block.text;
        } else if (chunk.type === 'finish' && chunk.reason) {
          if (chunk.reason.kind === 'error') {
            const e = chunk.reason.error;
            throw new Error(e && e.message ? e.message : 'model error');
          }
          if (chunk.reason.kind === 'aborted') throw new Error('aborted (timeout)');
        }
        if (out.length > 400000) break;
      }
    } finally {
      clearTimeout(timer);
    }
    return out;
  }

  // Files we never want to clutter the curator list. Includes browser-profile
  // caches (monitor/chrome-prof) that hold thousands of PNG/TXT fragments.
  const SKIP = new Set([
    'node_modules', '.git', '.svn', '.hg', '.dsh-file-curator',
    'dist', 'build', '.cache', '__pycache__', '.venv', 'venv', '.next', '.turbo',
    'monitor', 'chrome-prof', 'chrome_profile', 'browser-profile',
    // Agent working / plugin directories — never user deliverables.
    'bundles', 'tools', 'vendor', 'asar_extract', 'batch-task-harness',
    'dsh-our-free-model', '.dsh-created-plugins', 'repro', 'src', 'lib',
    // The project's fixed draft folder: process junk by the user's own
    // convention (scripts/screenshots/temp exports live there, never
    // deliverables). It is cleaned as a whole through the Recycle Bin, so it
    // must not clutter the file list either.
    '.tmp',
  ]);
  // Scratch/debug/boilerplate files that are never a deliverable, anywhere.
  const DENY_FILE = /^(_verify|asar_|tree-paths|wb_nested|wb_skills|_syntax_result|verify_|_out|_err|scan_|probe_|decode_|check_)/i;
  const DENY_NAME = /^(notice|license|licence|readme|authors|contributing|changelog|copying)(\..*)?$/i;
  async function listFiles(dir, base, out, depth) {
    if (depth > 6 || out.length > 4000) return;
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') && e.name !== '.env.example') continue;
      if (SKIP.has(e.name)) continue;
      const full = path.join(dir, e.name);
      const rel = path.relative(base, full).split(path.sep).join('/');
      if (e.isDirectory()) {
        await listFiles(full, base, out, depth + 1);
      } else if (e.isFile()) {
        const top = !rel.includes('/');
        if (DENY_FILE.test(e.name)) continue;
        if (!top && DENY_NAME.test(e.name)) continue;
        let size = 0, mtime = 0;
        try { const st = await fs.stat(full); size = st.size; mtime = st.mtimeMs; } catch { /* gone */ }
        out.push({ path: rel, name: e.name, size, mtime, ext: path.extname(e.name).toLowerCase(), top });
      }
    }
  }

  // --- Smart classification: single source of truth for tree + organize ---
  // Human-readable documents/media — the "final" or "input" material a person reads.
  const HUMAN_EXT = new Set([
    '.doc', '.docx', '.pdf', '.txt', '.text', '.md', '.markdown', '.rtf', '.odt',
    '.xls', '.xlsx', '.csv', '.tsv', '.ppt', '.pptx',
    '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.svg', '.webp', '.ico', '.tif', '.tiff',
    '.html', '.htm', '.mhtml',
    '.mp4', '.webm', '.mov', '.avi', '.mkv', '.mp3', '.wav', '.m4a', '.flac',
    '.epub', '.mobi',
  ]);
  // Code / shell — agent working files.
  const CODE_EXT = new Set([
    '.py', '.pyc', '.pyo', '.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.mts', '.cts',
    '.java', '.c', '.cpp', '.cc', '.h', '.hpp', '.cs', '.go', '.rs', '.rb', '.php',
    '.swift', '.kt', '.scala', '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd', '.sql',
    '.vue', '.svelte', '.lua', '.pl', '.r', '.m', '.dart',
  ]);
  const INPUT_HINT = /(^|\/)(input|inputs|source|sources|原始|输入|上传|upload|materials?|assets?)(\/|$)/i;
  function classifyFile(rel, ext) {
    if (HUMAN_EXT.has(ext)) {
      return { audience: 'human', category: INPUT_HINT.test(rel) ? 'input' : 'deliverable', human: true };
    }
    if (CODE_EXT.has(ext)) {
      return { audience: 'ai', category: 'script', human: false };
    }
    // everything else (.json/.yaml/.log/.tmp/.zip/...) is process output
    return { audience: 'ai', category: 'intermediate', human: false };
  }

  // --- Session-scoped file discovery -----------------------------------------
  // AI-produced files come from the authoritative `workspace/changes`
  // summaries, with two explicit sources as a fallback: successful file-write
  // tools, and deliverables this session actually published (`present` emits
  // `deliverables/presented` with resolved absolute paths). The latter is
  // important for artifacts built by a script or shell command: DSH's change
  // summaries need not contain those files even though the session delivered
  // them. User inputs come from `user/message` attachments. Works for both
  // live sessions (snapshotEvents) and cold ones (sessionPersistence).
  const PATH_RE = /\.[A-Za-z0-9]{1,8}$/;
  function extractPaths(node, depth, out) {
    if (depth > 6 || out.length > 2000) return out;
    if (typeof node === 'string') {
      if (!node || node.length > 4000 || node.includes('\n')) return out;
      for (const c of node.split(/[\s"'<>|;,\)\]]+/)) {
        if (c && c.length < 500 && PATH_RE.test(c)) out.push(c);
      }
    } else if (Array.isArray(node)) {
      for (const x of node) extractPaths(x, depth + 1, out);
    } else if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) extractPaths(node[k], depth + 1, out);
    }
    return out;
  }
  // Only descend into objects that look like real attachment/file references.
  // Keys such as attachment(s), file(s), path, filename, uploads, media are
  // genuine file carriers; free-text keys (text/content/body/query/prompt) are
  // skipped so mentioning a filename in prose never becomes an "input file".
  const ATTACH_KEYS = /attach|file|path|filename|upload|media|ref|document|asset/i;
  const TEXT_KEYS = /^(text|content|body|message|query|prompt|input|question|description)$/i;
  function extractAttachmentPaths(node, key, out) {
    if (out.length > 2000) return out;
    if (typeof node === 'string') {
      // A bare string under a file-ish key: take path-like tokens only.
      if (key && ATTACH_KEYS.test(key) && node.length < 500 && !node.includes('\n')) {
        for (const c of node.split(/[\s"'<>|;,\)\]]+/)) {
          if (c && c.length < 500 && PATH_RE.test(c)) out.push(c);
        }
      }
    } else if (Array.isArray(node)) {
      for (const x of node) extractAttachmentPaths(x, key, out);
    } else if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) {
        if (TEXT_KEYS.test(k)) continue; // skip prose fields
        extractAttachmentPaths(node[k], k, out);
      }
    }
    return out;
  }
  async function sessionEvents(sessionId) {
    const live = ctx.sessions && ctx.sessions.get(sessionId);
    if (live && typeof live.snapshotEvents === 'function') {
      const ev = live.snapshotEvents();
      if (ev && ev.length) return ev;
    }
    const persistence = ctx.get('sessionPersistence');
    if (persistence && typeof persistence.open === 'function') {
      let handle;
      try {
        handle = await persistence.open(sessionId, 'read');
        const r = await handle.read();
        return (r && r.events) || [];
      } catch {
        return [];
      } finally {
        if (handle && typeof handle.close === 'function') {
          try { await handle.close(); } catch { /* ignore */ }
        }
      }
    }
    return [];
  }
  // Walk a user message's content blocks and collect structured `file`
  // attachments. These carry a durable FileAttachmentRef (attachmentId + name)
  // rather than a path, so they must be resolved through the attachment
  // service. `text` is prose and is never descended into.
  function collectFileRefs(node, out) {
    if (out.length > 500) return out;
    if (Array.isArray(node)) {
      for (const x of node) collectFileRefs(x, out);
      return out;
    }
    if (node && typeof node === 'object') {
      if (node.type === 'file' && node.attachment && typeof node.attachment === 'object') {
        out.push(node.attachment);
        return out;
      }
      for (const k of Object.keys(node)) {
        if (k === 'text') continue;
        collectFileRefs(node[k], out);
      }
    }
    return out;
  }
  // The composer's `@` picker inserts a plain-text `@<path>` token, not a
  // structured attachment block — so a file the user deliberately brought into
  // the session that way is invisible to collectFileRefs. Mine those tokens
  // from the typed prose only: a quoted `@"C:\a b\c.md"` or a bare
  // `@C:\a\c.md` / `@D:/a/c.md`. Requires a drive letter or POSIX root so a
  // stray `@someone` mention never becomes a file, and requires a file
  // extension so `@folder` stays out.
  const AT_PATH_RE = /@(?:"([A-Za-z]:[\\/][^"\r\n]+)"|([A-Za-z]:[\\/][^\s"'<>|;,\)\]]+)|\/(?:[^\s"'<>|;,\)\]]+\/)*[^\s"'<>|;,\)\]]+)/g;
  function extractAtPaths(text, out) {
    if (typeof text !== 'string' || !text.includes('@')) return out;
    AT_PATH_RE.lastIndex = 0;
    let m;
    while ((m = AT_PATH_RE.exec(text)) !== null) {
      const raw = m[1] || m[2] || m[3];
      if (!raw) continue;
      const p = raw.replace(/[.,:;]+$/, '');
      if (p.length < 4 || p.length > 500) continue;
      if (!PATH_RE.test(p)) continue;
      out.push(p);
    }
    return out;
  }
  // Walk a user message's text blocks and collect `@path` tokens. Prose is
  // walked here (unlike extractAttachmentPaths) because the token itself IS
  // the structured marker the composer emitted.
  function collectAtPaths(node, out) {
    if (out.length > 500) return out;
    if (typeof node === 'string') return extractAtPaths(node, out);
    if (Array.isArray(node)) {
      for (const x of node) collectAtPaths(x, out);
      return out;
    }
    if (node && typeof node === 'object') {
      if (node.type === 'text' && typeof node.text === 'string') return extractAtPaths(node.text, out);
      for (const k of Object.keys(node)) collectAtPaths(node[k], out);
    }
    return out;
  }
  async function sessionPaths(sessionId, cwd) {
    const out = new Map(); // rel path -> source ('ai' | 'input' | 'tool')
    const external = []; // attachments living outside the workspace, in place
    const events = await sessionEvents(sessionId);
    // File-write tool results carry the resolved path of the file they changed.
    // Index the results first because we walk the events in their original
    // order. Only a *successful* result is evidence of ownership.
    const toolResults = new Map();
    for (const ev of events) {
      if (ev && ev.type === 'tool/result') {
        const id = ev.data && ev.data.message && ev.data.message.toolCallId;
        if (typeof id === 'string' && id) toolResults.set(id, ev);
      }
    }
    const FILE_WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch']);
    // Access through the generic service locator: cordis throws "cannot get
    // property ... without inject" for undeclared direct ctx properties.
    const wc = typeof ctx.get === 'function' ? ctx.get('workspaceChanges') : undefined;
    const attachments = typeof ctx.get === 'function' ? ctx.get('attachments') : undefined;
    const cwdS = String(cwd).replace(/\\/g, '/').replace(/\/$/, '');
    const add = (raw, source) => {
      if (typeof raw !== 'string') return;
      let s = raw.replace(/\\/g, '/').trim().replace(/^file:\/\//i, '');
      if (!s || s.length > 500 || s.includes('\n') || s.includes('..')) return;
      const lower = s.toLowerCase();
      if (lower.startsWith(cwdS.toLowerCase() + '/')) s = s.slice(cwdS.length + 1);
      else if (/^[A-Za-z]:\//.test(s) || s.startsWith('/')) return; // outside workspace
      if (!PATH_RE.test(s)) return;
      if (!out.has(s) || source === 'ai') out.set(s, source);
    };
    const addPresented = (files) => {
      if (!Array.isArray(files)) return;
      for (const item of files) {
        if (typeof item === 'string') add(item, 'ai');
        else if (item && typeof item === 'object') add(item.path || item.file, 'ai');
      }
    };
    for (const ev of events) {
      if (ev.type === 'workspace/changes') {
        if (wc && typeof wc.summary === 'function') {
          try {
            const s = wc.summary(sessionId, ev.seq);
            if (s && Array.isArray(s.files)) for (const f of s.files) add(f && f.path, 'ai');
          } catch { /* summary unavailable */ }
        }
      } else if (ev.type === 'deliverables/presented') {
        // The host's publication record is the strongest evidence that a file
        // is a deliverable of this session. Its paths are already resolved.
        addPresented(ev.data && ev.data.files);
      } else if (ev.type === 'tool/call') {
        const d = ev.data || {};
        let args = null;
        try { args = typeof d.arguments === 'string' ? JSON.parse(d.arguments) : d.arguments; } catch { /* malformed args */ }
        if (d.name === 'present') {
          // Fallback for event streams that have not (or could not) record the
          // host publication event. A failed present merely leaves a nonexistent
          // path, which the disk-backed file list never displays.
          if (args && args.files) addPresented(args.files);
        } else if (FILE_WRITE_TOOLS.has(d.name)) {
          const result = toolResults.get(d.callId);
          const message = result && result.data && result.data.message;
          if (!message || message.isError) continue;
          const meta = (result.data && result.data.meta) || {};
          if (d.name === 'apply_patch') {
            if (Array.isArray(meta.diffs)) for (const diff of meta.diffs) add(diff && diff.path, 'ai');
          } else if (typeof meta.path === 'string') {
            add(meta.path, 'ai');
          } else if (args && typeof args.file_path === 'string') {
            // Compatibility with hosts whose write/edit result metadata is
            // slimmer: a successful result plus the called file is enough.
            add(args.file_path, 'ai');
          }
        }
      } else if (ev.type === 'user/message') {
        // Only look at dedicated attachment fields — NOT the typed prose.
        // Otherwise a filename the user merely mentions in a sentence would be
        // mistaken for an attached input file.
        for (const p of extractAttachmentPaths(ev.data, 0, [])) add(p, 'input');
        // `@`-picker tokens: the composer wrote a literal `@<path>` into the
        // message text, so this is a deliberate bring-in, not prose. Inside the
        // workspace it joins the session list; outside it is listed in place as
        // an external input (never copied), which is what the panel's 「外部输入」
        // section shows. Only genuine typed messages count — system reminders,
        // memory-inject notices and time snapshots carry prose with `@` in it
        // and would otherwise flood the list with junk paths.
        const fromUser = ev.data && ev.data.source && ev.data.source.kind === 'user';
        if (fromUser) {
          for (const p of collectAtPaths(ev.data, [])) {
            const norm = p.replace(/\\/g, '/');
            if (norm.toLowerCase().startsWith(cwdS.toLowerCase() + '/')) { add(norm, 'input'); continue; }
            if (norm.length > 500 || norm.includes('\n') || norm.includes('..')) continue;
            if (!PATH_RE.test(norm)) continue;
            if (!external.some((x) => x.abs === norm)) {
              external.push({ abs: norm, name: path.basename(norm) });
            }
          }
        }
        // Structured `file` content blocks: resolve the durable reference to a
        // real host path. Files outside the workspace are listed in place —
        // never copied — so a single file on disk stays the single source.
        if (attachments && typeof attachments.fileHostPath === 'function') {
          for (const ref of collectFileRefs(ev.data, [])) {
            let abs;
            try { abs = attachments.fileHostPath(ref); } catch { continue; }
            if (typeof abs !== 'string' || !abs) continue;
            const norm = abs.replace(/\\/g, '/');
            if (norm.toLowerCase().startsWith(cwdS.toLowerCase() + '/')) {
              add(norm, 'input');
              continue;
            }
            // Outside the workspace: keep the absolute path, dedup by it.
            if (norm.length > 500 || norm.includes('\n')) continue;
            if (!PATH_RE.test(norm)) continue;
            if (!external.some((x) => x.abs === norm)) {
              external.push({ abs: norm, name: String(ref.name || path.basename(norm)) });
            }
          }
        }
      }
      // NOTE: we deliberately do NOT mine arbitrary `tool/*` paths. Results
      // from glob/ls/grep/read mention incidental files from other windows and
      // past sessions; treating those as "this session's files" leaks
      // cross-window files into the view. The branches above use only explicit
      // ownership evidence: a successful write/edit/patch result, or the
      // host's own publication record for a presented deliverable.
    }
    return { paths: out, external };
  }
  // --- Session ownership ----------------------------------------------------
  // A workspace file can belong to one or more sessions. AI-produced files get
  // tagged automatically the moment we can attribute them (workspace/changes is
  // authoritative); the user can additionally claim any old file to the current
  // session with the ○ button in the panel. Ownership is persisted in meta.json
  // (`producedBy: [sessionId]`) so session scoping survives restarts and cold
  // sessions — it is never re-derived on the fly.
  async function persistOwnership(cwd, sessionId, sp) {
    let meta = await loadMeta(cwd);
    let changed = false;
    for (const [rel, source] of sp.paths) {
      if (source !== 'ai') continue; // user inputs stay inference-based
      const cur = meta.files[rel] || {};
      const arr = Array.isArray(cur.producedBy) ? cur.producedBy : [];
      if (arr.includes(sessionId)) continue;
      meta.files[rel] = { ...cur, producedBy: arr.concat(sessionId) };
      changed = true;
    }
    if (changed) await writeJson(metaPath(cwd), meta);
    return meta;
  }
  async function gatherFiles(cwd, sessionId, scope) {
    const all = [];
    await listFiles(cwd, cwd, all, 0);
    // Attachments the user brought in from outside the workspace are listed in
    // both scopes: they belong to this session, and hiding them behind a scope
    // toggle is exactly what made them look "missing".
    const sp = await sessionPaths(sessionId, cwd);
    const meta = await persistOwnership(cwd, sessionId, sp);
    // Files the user claimed from outside the workspace stay visible even when
    // the cold-session event stream can no longer recall them: their absolute
    // path is keyed in meta.json. Merge them into the external list so they
    // keep showing under 「外部输入」 in this window.
    const externalPaths = new Set(sp.external.map((x) => x.abs.replace(/\\/g, '/')));
    for (const [rel, rec] of Object.entries(meta.files)) {
      if (!Array.isArray(rec.producedBy) || !rec.producedBy.includes(sessionId)) continue;
      if (!/^[A-Za-z]:\//.test(rel) && !rel.startsWith('/')) continue; // only external keys
      if (externalPaths.has(rel)) continue;
      externalPaths.add(rel);
      sp.external.push({ abs: rel, name: path.basename(rel) });
    }
    if (scope === 'workspace') return { files: all, allCount: all.length, external: sp.external };
    // Session view = files this session is known to own (persisted tags) plus
    // anything the live event stream attributes to it (fallback for inputs).
    const owned = new Set(sp.paths.keys());
    for (const [rel, rec] of Object.entries(meta.files)) {
      if (Array.isArray(rec.producedBy) && rec.producedBy.includes(sessionId)) owned.add(rel);
    }
    return {
      files: all.filter((f) => owned.has(f.path)),
      allCount: all.length,
      linked: sp.paths.size,
      external: sp.external,
    };
  }

  function send(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
    res.end(body);
  }
  async function readBody(req) {
    const chunks = [];
    let total = 0;
    for await (const c of req) {
      total += c.length;
      if (total > 2_000_000) throw new Error('request body too large');
      chunks.push(c);
    }
    if (!chunks.length) return {};
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  const safeRel = (rel) => {
    const s = String(rel || '');
    if (!s || s.includes('..') || s.startsWith('/') || /^[A-Za-z]:/.test(s)) throw new Error('invalid path');
    return s;
  };
  // Metadata key for an attachment that lives outside the workspace. Such a
  // file is referenced in place (never copied), so its absolute path is the
  // only stable identity. Stored with forward slashes so the same file maps to
  // the same entry regardless of how the path was spelled.
  const metaKeyExternal = (abs) => {
    const s = String(abs || '').replace(/\\/g, '/');
    if (!s || s.includes('..')) throw new Error('invalid path');
    if (!/^[A-Za-z]:\//.test(s) && !s.startsWith('/')) throw new Error('invalid path');
    return s;
  };

  const handlers = {
    // Scratchpad: a plain-text note kept in the workspace so it survives
    // restarts and travels with the project (mirrors Qoder's "速记板").
    // `scope: 'session'` reads/writes the pad private to that conversation
    // window; omitted or 'workspace' reads/writes the shared pad.
    'scratchGet': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const sc = scratchScope(p);
      let text = '';
      try { text = await fs.readFile(scratchPathFor(cwd, sc), 'utf8'); } catch { /* no file yet */ }
      let aiText = '';
      try { aiText = await fs.readFile(scratchAiPathFor(cwd, sc), 'utf8'); } catch { /* no AI version yet */ }
      return { ok: true, text, aiText, scope: sc.scope, hasSid: sc.hasSid };
    },
    'scratchSet': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const sc = scratchScope(p);
      const text = String(p.text ?? '').slice(0, 100000);
      await ensureDir(scratchDirFor(cwd, sc));
      await fs.writeFile(scratchPathFor(cwd, sc), text, 'utf8');
      return { ok: true, bytes: Buffer.byteLength(text, 'utf8') };
    },
    // Append a selected piece of conversation text to the scratchpad (used by
    // the selection toolbar's "Save to scratchpad" action).
    'scratchAppend': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const sc = scratchScope(p);
      const chunk = String(p.text ?? '').slice(0, 20000);
      if (!chunk.trim()) return { ok: false, error: 'empty' };
      let prev = '';
      try { prev = await fs.readFile(scratchPathFor(cwd, sc), 'utf8'); } catch { /* no file yet */ }
      // Every discrete save starts a new stamped entry: the previous entry
      // ends, a blank line and the write-time separator go in, then the chunk.
      const stamp = scratchStamp();
      const head = prev && prev.trim()
        ? prev.replace(/\n*$/, '') + '\n\n' + stamp + '\n'
        : stamp + '\n';
      const next = head + chunk;
      await ensureDir(scratchDirFor(cwd, sc));
      await fs.writeFile(scratchPathFor(cwd, sc), next.slice(0, 100000), 'utf8');
      return { ok: true, bytes: Buffer.byteLength(next, 'utf8') };
    },
    // Organize the scratchpad: back up the current text, then rewrite it as
    // grouped, de-duplicated markdown. Purely local and deterministic — no
    // model call, no rewriting of the user's own words.
    'scratchOrganize': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const sc = scratchScope(p);
      let raw = '';
      try { raw = await fs.readFile(scratchPathFor(cwd, sc), 'utf8'); } catch { /* no file yet */ }
      if (!raw.trim()) return { ok: false, error: 'empty' };
      const untitled = typeof p.untitled === 'string' && p.untitled ? p.untitled : '未归类';
      const res = organizeScratchText(raw, { untitled });
      // Back up first: the organizer rewrites the file in place, so the previous
      // text must be recoverable from the panel.
      const bdir = scratchBackupDirFor(cwd, sc);
      await ensureDir(bdir);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const backupName = stamp + '.md';
      await fs.writeFile(path.join(bdir, backupName), raw, 'utf8');
      // Keep only the most recent backups so the folder cannot grow forever.
      try {
        const all = (await fs.readdir(bdir)).filter((n) => n.endsWith('.md')).sort();
        for (const old of all.slice(0, Math.max(0, all.length - SCRATCH_BACKUP_KEEP))) {
          await fs.rm(path.join(bdir, old), { force: true });
        }
      } catch { /* pruning is best-effort */ }
      await fs.writeFile(scratchPathFor(cwd, sc), res.text, 'utf8');
      return { ok: true, text: res.text, stats: res.stats, backup: backupName };
    },
    // List and restore scratchpad backups (newest first).
    'scratchBackups': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const sc = scratchScope(p);
      const bdir = scratchBackupDirFor(cwd, sc);
      let names = [];
      try { names = (await fs.readdir(bdir)).filter((n) => n.endsWith('.md')); } catch { /* none yet */ }
      names.sort().reverse();
      return { ok: true, items: names };
    },
    'scratchRestore': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const sc = scratchScope(p);
      const name = String(p.name || '');
      if (!/^[0-9A-Za-z._-]+\.md$/.test(name)) throw new Error('invalid backup name');
      const bdir = scratchBackupDirFor(cwd, sc);
      const src = path.join(bdir, name);
      const text = await fs.readFile(src, 'utf8').catch(() => null);
      if (text === null) throw new Error('backup not found');
      // Back up the current text before restoring, so a restore is reversible.
      let prev = '';
      try { prev = await fs.readFile(scratchPathFor(cwd, sc), 'utf8'); } catch { /* no file yet */ }
      if (prev.trim()) {
        await ensureDir(bdir);
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        await fs.writeFile(path.join(bdir, stamp + '.md'), prev, 'utf8');
      }
      await ensureDir(scratchDirFor(cwd, sc));
      await fs.writeFile(scratchPathFor(cwd, sc), text, 'utf8');
      return { ok: true, text };
    },
    // AI-organized scratchpad version. The agent writes its tidied, categorized
    // version here (scratch-ai.md, next to the raw pad) instead of overwriting
    // the raw notes: the panel shows the AI version as the main view with the
    // raw text folded away, and removing the AI version is a copy-only undo —
    // the raw notes are never touched. Saving requires the raw pad to exist.
    'scratchAiSet': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const sc = scratchScope(p);
      const text = String(p.text ?? '').slice(0, 200000);
      if (!text.trim()) return { ok: false, error: 'empty' };
      const rawPath = scratchPathFor(cwd, sc);
      let raw = '';
      try { raw = await fs.readFile(rawPath, 'utf8'); } catch { /* will check below */ }
      if (!raw.trim()) return { ok: false, error: 'raw-empty' };
      // Back up the raw pad before the AI pass so the pre-AI state is
      // recoverable from History, exactly like the local organizer.
      const bdir = scratchBackupDirFor(cwd, sc);
      await ensureDir(bdir);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      await fs.writeFile(path.join(bdir, stamp + '.md'), raw, 'utf8');
      try {
        const all = (await fs.readdir(bdir)).filter((n) => n.endsWith('.md')).sort();
        for (const old of all.slice(0, Math.max(0, all.length - SCRATCH_BACKUP_KEEP))) {
          await fs.rm(path.join(bdir, old), { force: true });
        }
      } catch { /* pruning is best-effort */ }
      await ensureDir(scratchDirFor(cwd, sc));
      await fs.writeFile(scratchAiPathFor(cwd, sc), text, 'utf8');
      return { ok: true, bytes: Buffer.byteLength(text, 'utf8') };
    },
    'scratchAiGet': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const sc = scratchScope(p);
      let text = '';
      try { text = await fs.readFile(scratchAiPathFor(cwd, sc), 'utf8'); } catch { /* no AI version yet */ }
      return { ok: true, text };
    },
    // Remove the AI version (back to raw-only). Copy-only: the raw pad and its
    // backups are untouched.
    'scratchAiClear': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const sc = scratchScope(p);
      await fs.rm(scratchAiPathFor(cwd, sc), { force: true });
      return { ok: true };
    },
    // Plugin-internal AI organize: call the current session's model directly
    // (host `llm.stream`, plain text in/out, no tools, no chat round-trip) and
    // store the result as scratch-ai.md next to the raw pad — the exact file
    // the panel already renders as the AI version. The raw pad is backed up
    // first (History) and never modified.
    'scratchAiOrganize': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const sc = scratchScope(p);
      let raw = '';
      try { raw = await fs.readFile(scratchPathFor(cwd, sc), 'utf8'); } catch { /* no file yet */ }
      if (!raw.trim()) return { ok: false, error: 'empty' };
      const instructions = typeof p.instructions === 'string' && p.instructions.trim()
        ? p.instructions.slice(0, 4000) : SCRATCH_AI_DEFAULT_INSTRUCTIONS;
      let model;
      try {
        model = await resolveScratchAiModel(p.sessionId);
      } catch (e) {
        return { ok: false, error: 'model-unavailable: ' + (e && e.message ? e.message : String(e)) };
      }
      let text;
      try {
        text = cleanAiText(await collectScratchAiText({
          provider: model.provider,
          model: model.model,
          system: instructions,
          messages: [{ role: 'user', content: [{ type: 'text', text: '速记原文如下：\n\n' + raw }] }],
          sessionId: p.sessionId,
          purpose: 'workspace-file-curator:scratch-ai-organize',
        }));
      } catch (e) {
        return { ok: false, error: 'ai-failed: ' + (e && e.message ? e.message : String(e)) };
      }
      if (!text.trim()) return { ok: false, error: 'empty-result' };
      await backupScratchRaw(cwd, sc, raw);
      await ensureDir(scratchDirFor(cwd, sc));
      await fs.writeFile(scratchAiPathFor(cwd, sc), text.slice(0, 200000), 'utf8');
      return { ok: true, text: text.slice(0, 200000), provider: model.provider, model: model.model };
    },
    // Whole-workspace scratchpad, in two blocks: `self` is the pad the user
    // wrote for the whole workspace (shared, editable from the panel);
    // `session` is the CURRENT window's own pad, surfaced inside the
    // workspace view as a reference block so the workspace view includes this
    // session — without merging the two pads on disk. Other windows' pads
    // are never included.
    'scratchWorkspaceGet': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const read = async (pth) => { try { return await fs.readFile(pth, 'utf8'); } catch { return ''; } };
      const selfSc = { scope: 'workspace', sid: '', hasSid: false };
      const selfText = await read(scratchPathFor(cwd, selfSc));
      const selfAi = await read(scratchAiPathFor(cwd, selfSc));
      const sessSc = scratchScope({ scope: 'session', sessionId: p.sessionId });
      const sessText = await read(scratchPathFor(cwd, sessSc));
      const sessAi = await read(scratchAiPathFor(cwd, sessSc));
      return {
        ok: true,
        self: { text: selfText, aiText: selfAi },
        session: { text: sessText, aiText: sessAi, hasSid: sessSc.hasSid },
      };
    },
    'tree': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const scope = p.scope === 'workspace' ? 'workspace' : 'session';
      const { files, allCount, linked, external } = await gatherFiles(cwd, p.sessionId, scope);
      // gatherFiles may have persisted new ownership tags above — reload fresh.
      const meta = await loadMeta(cwd);
      for (const f of files) {
        const c = classifyFile(f.path, f.ext);
        f.human = c.human;
        f.suggested = { category: c.category, audience: c.audience };
      }
      files.sort((a, b) => a.path.localeCompare(b.path));
      // Attachments that live outside the workspace are listed in place: one
      // file on disk, never copied. They are read-only here (no delete/move).
      // Stat them so the panel shows a real size and date, and so a path the
      // user typed but never actually attached can be dropped when it is gone.
      const extras = [];
      for (const x of external || []) {
        const ext = path.extname(x.name).toLowerCase();
        const c = classifyFile(x.abs, ext);
        let size = 0, mtime = 0, present = false;
        try {
          const st = await fs.stat(x.abs);
          if (st.isFile()) { present = true; size = st.size; mtime = st.mtimeMs; }
        } catch { /* missing on disk: still list it, the row reports on open */ }
        extras.push({
          path: x.abs, name: x.name, size, mtime, ext,
          top: false, external: true, present,
          human: c.human, suggested: { category: 'input', audience: c.audience },
        });
      }
      return {
        ok: true, cwd, scope,
        files: files.concat(extras),
        meta: meta.files,
        allCount,
        linked: linked ?? null,
        externalCount: extras.length,
      };
    },
    'organize': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const scope = p.scope === 'workspace' ? 'workspace' : 'session';
      const { files } = await gatherFiles(cwd, p.sessionId, scope);
      // gatherFiles may have persisted new ownership tags above — reload fresh.
      let meta = await loadMeta(cwd);
      let changed = 0;
      for (const f of files) {
        const cur = meta.files[f.path] || {};
        const c = classifyFile(f.path, f.ext);
        const next = { ...cur };
        // Only fill fields the user has not touched manually (tracked by _manual flags).
        const manual = cur._manual || {};
        if (!manual.category) next.category = c.category;
        if (!manual.audience) next.audience = c.audience;
        if (next.category !== cur.category || next.audience !== cur.audience) changed++;
        next._auto = true;
        meta.files[f.path] = next;
      }
      await writeJson(metaPath(cwd), meta);
      return { ok: true, changed, total: files.length };
    },
    'open': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      // External attachments are referenced by their absolute path, in place.
      if (p.external) {
        const abs = String(p.path || '');
        if (!/^[A-Za-z]:[\\/]|^\//.test(abs) || abs.includes('..')) throw new Error('invalid path');
        const st = await fs.stat(abs).catch(() => null);
        if (!st) throw new Error('file not found');
        const okExt = openWithSystem(abs);
        return { ok: okExt, path: abs };
      }
      const rel = safeRel(p.path);
      const target = path.join(cwd, rel);
      const st = await fs.stat(target).catch(() => null);
      if (!st) throw new Error('file not found');
      const ok = openWithSystem(target);
      return { ok, path: rel };
    },
    'meta': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      // External attachments are keyed by their absolute path (they live
      // outside the workspace and are never copied); workspace files use a
      // safe relative path.
      const rel = p.external ? metaKeyExternal(p.path) : safeRel(p.path);
      const meta = await loadMeta(cwd);
      const cur = meta.files[rel] || {};
      const next = { ...cur };
      const manual = { ...(cur._manual || {}) };
      if (p.category !== undefined) { next.category = String(p.category).slice(0, 64); manual.category = true; }
      if (p.audience !== undefined) { next.audience = String(p.audience).slice(0, 64); manual.audience = true; }
      next._manual = manual;
      if (p.pinned !== undefined) next.pinned = !!p.pinned;
      if (p.important !== undefined) next.important = !!p.important;
      // Archived files leave the normal views entirely and only show under the
      // "Archived" filter — the point is to stop them competing for attention.
      if (p.archived !== undefined) next.archived = !!p.archived;
      if (p.note !== undefined) next.note = String(p.note).slice(0, 2000);
      meta.files[rel] = next;
      await writeJson(metaPath(cwd), meta);
      return { ok: true, meta: next };
    },
    // Claim or unclaim a file as the current session's output. Works for both
    // workspace files (relative path) and external inputs (absolute path). A
    // file may belong to many sessions at once; this only toggles the given one.
    'claim': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const rel = p.external ? metaKeyExternal(p.path) : safeRel(p.path);
      const meta = await loadMeta(cwd);
      const cur = meta.files[rel] || {};
      const arr = Array.isArray(cur.producedBy) ? cur.producedBy.filter((x) => x && x !== p.sessionId) : [];
      if (p.add !== false) arr.push(p.sessionId);
      const next = { ...cur, producedBy: arr };
      meta.files[rel] = next;
      await writeJson(metaPath(cwd), meta);
      return { ok: true, producedBy: arr };
    },
    'delete': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const rel = safeRel(p.path);
      const src = path.join(cwd, rel);
      const st = await fs.stat(src).catch(() => null);
      if (!st) throw new Error('file not found');

      // Windows: hand the file to the SYSTEM Recycle Bin. The user's
      // disk-hygiene rule says every deletion must be recoverable through the
      // real bin (Windows empties it on the 30-day Storage Sense timer),
      // not into a plugin-local folder where the bytes would sit forever.
      if (isWindows) {
        const bin = await sendToSystemBin(src);
        if (bin.ok) {
          const idx = await readJson(recycleIndexPath(cwd), { items: [] });
          const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
          idx.items = Array.isArray(idx.items) ? idx.items : [];
          idx.items.unshift({
            id,
            path: rel,
            stored: null,
            deletedAt: bin.deletedAt || Date.now(),
            isDir: st.isDirectory(),
            system: true,
            origPath: bin.origPath,
            iPath: bin.iPath,
            rPath: bin.rPath,
            size: bin.size || st.size,
            untracked: !!bin.untracked,
          });
          await writeJson(recycleIndexPath(cwd), idx);
          return { ok: true, id, system: true, untracked: !!bin.untracked };
        }
        // The system bin refused (locked file, permission, long path, ...).
        // Fall through to the local bin rather than losing the file: the
        // local bin is recoverable too, just not by Explorer.
      }

      const rd = recycleDir(cwd);
      await ensureDir(rd);
      const idx = await readJson(recycleIndexPath(cwd), { items: [] });
      const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
      const stored = id + (path.extname(rel) || '');
      await fs.rename(src, path.join(rd, stored));
      idx.items = Array.isArray(idx.items) ? idx.items : [];
      idx.items.unshift({ id, path: rel, stored, deletedAt: Date.now(), isDir: st.isDirectory() });
      await writeJson(recycleIndexPath(cwd), idx);
      return { ok: true, id, system: false };
    },
    'recycle': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const idx = await readJson(recycleIndexPath(cwd), { items: [] });
      const items = Array.isArray(idx.items) ? idx.items : [];
      // Report the truth about each row: an item in the system bin whose
      // payload is gone (the bin was emptied by Windows, or by hand) cannot
      // be restored, and the panel must not offer a restore that cannot work.
      for (const it of items) {
        if (!it.system) { it.present = true; continue; }
        const st = await binRecordStatus(it);
        it.present = !!st.present;
        if (!st.present) it.goneReason = 'The Recycle Bin no longer holds this item (it may have been emptied).';
      }
      let sysBytes = 0;
      let sysFiles = 0;
      if (isWindows) {
        const drives = new Set(items.filter((x) => x.system && x.origPath).map((x) => path.parse(x.origPath).root.toUpperCase()));
        for (const d of drives) {
          const s = await binSize(d);
          sysBytes += s.bytes;
          sysFiles += s.files;
        }
      }
      return {
        ok: true,
        items,
        systemBin: { bytes: sysBytes, files: sysFiles },
        note: isWindows
          ? 'Items in the system Recycle Bin stay on the disk until Windows empties the bin (30-day Storage Sense timer).'
          : null,
      };
    },
    'restore': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const idx = await readJson(recycleIndexPath(cwd), { items: [] });
      const i = (idx.items || []).findIndex((x) => x.id === p.id);
      if (i < 0) throw new Error('item not in recycle bin');
      const item = idx.items[i];

      // System-bin item: pull the payload back out of the real bin.
      if (item.system) {
        const r = await restoreFromSystemBin(item);
        if (!r.ok) throw new Error(r.error || 'restore failed');
        idx.items.splice(i, 1);
        await writeJson(recycleIndexPath(cwd), idx);
        return { ok: true, system: true, restored: r.restored };
      }

      const src = path.join(recycleDir(cwd), item.stored);
      const dest = path.join(cwd, safeRel(item.path));
      await ensureDir(path.dirname(dest));
      await fs.rename(src, dest);
      idx.items.splice(i, 1);
      await writeJson(recycleIndexPath(cwd), idx);
      return { ok: true };
    },
    'purge': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const idx = await readJson(recycleIndexPath(cwd), { items: [] });
      const i = (idx.items || []).findIndex((x) => x.id === p.id);
      if (i < 0) throw new Error('item not in recycle bin');
      const item = idx.items[i];

      // A system-bin item cannot be "purged" from here — the file is in
      // Windows' bin and only Windows can empty it. Say so instead of
      // pretending to delete it again.
      if (item.system) {
        throw new Error(
          'This item is in the Windows Recycle Bin. Empty the Recycle Bin there to free the space.'
        );
      }

      await fs.rm(path.join(recycleDir(cwd), item.stored), { recursive: true, force: true });
      idx.items.splice(i, 1);
      await writeJson(recycleIndexPath(cwd), idx);
      return { ok: true };
    },
  };

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/wfc-api',
    // Declare the login requirement on the route itself: without it the host
    // layer can reject the request (403) before the handler ever runs — the
    // panel's "forbidden" was exactly that. With 'required', the host admits
    // credentialled peers and hands the peer to the handler (see fence).
    auth: 'required',
    handler: async (req, res, peer) => {
      if (!fence(req, peer)) return send(res, 403, { ok: false, error: 'forbidden' });
      const url = new URL(req.url || '/', 'http://dsh.internal');
      const method = url.searchParams.get('method') || url.pathname.split('/').pop();
      const fn = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
      if (!fn) return send(res, 404, { ok: false, error: 'unknown method' });
      try {
        const payload = req.method === 'POST' ? await readBody(req) : Object.fromEntries(url.searchParams);
        const result = await fn(payload);
        send(res, 200, result);
      } catch (e) {
        send(res, 200, { ok: false, error: e && e.message ? e.message : String(e) });
      }
    },
  }), 'workspace-file-curator: http api');
}
