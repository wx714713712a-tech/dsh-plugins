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

export const inject = ['webServer', 'sessions', 'connection'];

export function apply(ctx) {
  // Reuse the host's own request trust decision (same as /api).
  const fence = (req) => {
    const conn = ctx.connection;
    try {
      if (conn && typeof conn.requestRejection === 'function') {
        return conn.requestRejection.call(conn, req) === undefined;
      }
      if (conn && typeof conn.admit === 'function') {
        return !!conn.admit.call(conn, req);
      }
    } catch {
      return false;
    }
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

  // Files we never want to clutter the curator list. Includes browser-profile
  // caches (monitor/chrome-prof) that hold thousands of PNG/TXT fragments.
  const SKIP = new Set([
    'node_modules', '.git', '.svn', '.hg', '.dsh-file-curator',
    'dist', 'build', '.cache', '__pycache__', '.venv', 'venv', '.next', '.turbo',
    'monitor', 'chrome-prof', 'chrome_profile', 'browser-profile',
    // Agent working / plugin directories — never user deliverables.
    'bundles', 'tools', 'vendor', 'asar_extract', 'batch-task-harness',
    'dsh-our-free-model', '.dsh-created-plugins', 'repro', 'src', 'lib',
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
  // Pull the files a session actually touched: AI-produced files come from the
  // authoritative `workspace/changes` summaries; user inputs come from
  // `user/message` attachments; file-tool calls are a fallback source. Works
  // for both live sessions (snapshotEvents) and cold ones (sessionPersistence),
  // so we never need to decode the zstd log ourselves.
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
  // --- Authoring tools -------------------------------------------------------
  // Only tools that CREATED or MODIFIED a file prove authorship. Read-only
  // tools (read/glob/grep/ls) and pwsh mention incidental files from other
  // windows, past sessions, and even system paths — folding those in is the
  // cross-window leak the old note below warned about.
  //
  // This is also the only hope for forked sessions: `workspace/changes` carries
  // just `{turn}`, so `workspaceChanges.summary(sessionId, seq)` cannot resolve
  // an INHERITED seq (that derived state was not copied along with the seed
  // events). But `tool/call` events ARE copied verbatim, arguments included —
  // so the path is right there in the log.
  const AUTHORING_TOOLS = {
    write: (a) => (a && typeof a.file_path === 'string' ? [a.file_path] : []),
    edit: (a) => (a && typeof a.file_path === 'string' ? [a.file_path] : []),
    present: (a) => (Array.isArray(a && a.files)
      ? a.files.map((f) => f && f.path).filter((p) => typeof p === 'string')
      : []),
  };
  function authoredPaths(data) {
    if (!data || typeof data.name !== 'string') return [];
    const pick = AUTHORING_TOOLS[data.name];
    if (!pick) return [];
    let args = data.arguments;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { return []; }
    }
    if (!args || typeof args !== 'object') return [];
    try { return pick(args); } catch { return []; }
  }

  async function sessionPaths(sessionId, cwd) {
    const out = new Map(); // rel path -> source ('ai' | 'input' | 'tool')
    const external = []; // attachments living outside the workspace, in place
    const events = await sessionEvents(sessionId);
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
    for (const ev of events) {
      if (ev.type === 'workspace/changes') {
        if (wc && typeof wc.summary === 'function') {
          try {
            const s = wc.summary(sessionId, ev.seq);
            if (s && Array.isArray(s.files)) for (const f of s.files) add(f && f.path, 'ai');
          } catch { /* summary unavailable */ }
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
      } else if (ev.type === 'tool/call') {
        // Authorship from write/edit/present calls. Works for forked sessions
        // too: the seed copy carries these events with their arguments intact,
        // unlike `workspace/changes`, whose per-turn file list must be derived
        // through summary() and is therefore unavailable for inherited seqs.
        for (const raw of authoredPaths(ev.data)) add(raw, 'ai');
      }
      // NOTE: we still refuse to mine `tool/*` RESULTS for paths — results of
      // glob/ls/grep/read mention incidental files from other windows and past
      // sessions. Only `tool/call` of the AUTHORING tools above counts, because
      // a write/edit/present call names exactly the file this session produced.
      // That is what rescues forked sessions, whose inherited
      // `workspace/changes` seqs cannot be resolved through summary().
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
    'scratchGet': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      let text = '';
      try { text = await fs.readFile(scratchPath(cwd), 'utf8'); } catch { /* no file yet */ }
      return { ok: true, text };
    },
    'scratchSet': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const text = String(p.text ?? '').slice(0, 100000);
      await ensureDir(path.dirname(scratchPath(cwd)));
      await fs.writeFile(scratchPath(cwd), text, 'utf8');
      return { ok: true, bytes: Buffer.byteLength(text, 'utf8') };
    },
    // Append a selected piece of conversation text to the scratchpad (used by
    // the selection toolbar's "Save to scratchpad" action).
    'scratchAppend': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const chunk = String(p.text ?? '').slice(0, 20000);
      if (!chunk.trim()) return { ok: false, error: 'empty' };
      let prev = '';
      try { prev = await fs.readFile(scratchPath(cwd), 'utf8'); } catch { /* no file yet */ }
      const next = (prev && !/\s$/.test(prev) ? prev + '\n' : prev) + chunk;
      await ensureDir(path.dirname(scratchPath(cwd)));
      await fs.writeFile(scratchPath(cwd), next.slice(0, 100000), 'utf8');
      return { ok: true, bytes: Buffer.byteLength(next, 'utf8') };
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
    // Bulk claim: register every listed workspace file under this session.
    // Automatic attribution covers write/edit/present calls; this is the manual
    // fallback for files produced before the fix, or by unusual means.
    // Only workspace-relative paths are accepted (safeRel rejects the rest);
    // external inputs keep using 'claim'.
    'claimAll': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const meta = await loadMeta(cwd);
      let added = 0;
      for (const raw of Array.isArray(p.paths) ? p.paths : []) {
        let rel;
        try { rel = safeRel(raw); } catch { continue; }
        const cur = meta.files[rel] || {};
        const arr = Array.isArray(cur.producedBy) ? cur.producedBy : [];
        if (arr.includes(p.sessionId)) continue;
        meta.files[rel] = { ...cur, producedBy: arr.concat(p.sessionId) };
        added += 1;
      }
      if (added) await writeJson(metaPath(cwd), meta);
      return { ok: true, added };
    },
    'delete': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const rel = safeRel(p.path);
      const src = path.join(cwd, rel);
      const st = await fs.stat(src).catch(() => null);
      if (!st) throw new Error('file not found');
      const rd = recycleDir(cwd);
      await ensureDir(rd);
      const idx = await readJson(recycleIndexPath(cwd), { items: [] });
      const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
      const stored = id + (path.extname(rel) || '');
      await fs.rename(src, path.join(rd, stored));
      idx.items = Array.isArray(idx.items) ? idx.items : [];
      idx.items.unshift({ id, path: rel, stored, deletedAt: Date.now(), isDir: st.isDirectory() });
      await writeJson(recycleIndexPath(cwd), idx);
      return { ok: true, id };
    },
    'recycle': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const idx = await readJson(recycleIndexPath(cwd), { items: [] });
      return { ok: true, items: Array.isArray(idx.items) ? idx.items : [] };
    },
    'restore': async (p) => {
      const cwd = await cwdOf(p.sessionId);
      const idx = await readJson(recycleIndexPath(cwd), { items: [] });
      const i = (idx.items || []).findIndex((x) => x.id === p.id);
      if (i < 0) throw new Error('item not in recycle bin');
      const item = idx.items[i];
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
      await fs.rm(path.join(recycleDir(cwd), item.stored), { recursive: true, force: true });
      idx.items.splice(i, 1);
      await writeJson(recycleIndexPath(cwd), idx);
      return { ok: true };
    },
  };

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/wfc-api',
    handler: async (req, res) => {
      if (!fence(req)) return send(res, 403, { ok: false, error: 'forbidden' });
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
