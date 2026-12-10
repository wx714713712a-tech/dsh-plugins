// All Transfer · 打包引擎
// 把本机全部插件（含 link/file 自创插件）+ 插件数据 + 账号密钥打包上传到 GitHub 私有仓库。
// 只依赖 Node 内置模块 + 同目录 github.mjs。压缩用 zlib.gzipSync，不用任何外部包。
import { randomUUID, createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { readdir, readFile, writeFile, mkdir, realpath, lstat } from 'node:fs/promises';
import { dirname, join, relative, sep, basename } from 'node:path';
import { homedir, hostname } from 'node:os';
import { GitHubClient } from './github.mjs';

export const HOME = String(process.env.DSH_HOME || join(homedir(), '.dsh'));
export const PROFILE = String(process.env.DSH_PROFILE || 'desktop');
export const PROFILE_DIR = String(process.env.DSH_PROFILE_DIR || join(HOME, 'profiles', PROFILE));
const STATE_DIR = join(HOME, 'all-transfer');
const STATE_PATH = join(STATE_DIR, 'state.json');
const RESTORE_DIR = join(HOME, 'all-transfer-restored');
const TOKEN_REFS = ['ALL_TRANSFER_GITHUB_TOKEN', 'GITHUB_TOKEN'];
const MANIFEST = 'all-transfer.json';
const README = 'README.md';
const MAX_PACK_BYTES = 32 * 1024 * 1024; // 单个压缩 blob 目标上限（未压缩内容分片）
// 合并模式：把同类小包合并成大包，显著减少 GitHub API 调用次数（每包 = 1 次请求）。
// GitHub 单 blob 建议 < 60MB（base64 后膨胀 33%，JSON body 上限 100MB），留足余量。
const MAX_MERGED_BYTES = 45 * 1024 * 1024;
const MERGE_PACKS = true;
const SKIP_DIR_NAMES = new Set(['.git', '.cache', '.DS_Store', 'node_modules']);

// .xdpool 里只同步这几个账号文件（共约 0.5 KB）。
// 不整个目录打包，因为里面有：
//   pre-update/       插件升级前的回退包（几十 MB，换机无意义）
//   login-profiles/   扫码登录的浏览器缓存（实测可达 443 MB）
const XDPOOL_ACCOUNT_FILES = [
  'accounts.json',
  'marvis-accounts.json',
  'monkeycode-accounts.json',
];
// DSH 自带组件随应用（app.asar）分发，不在插件目录里，无需也不应同步。
const isDshBuiltin = (name) => typeof name === 'string' && name.startsWith('@deepseek-ai/');

/**
 * 归一化"选择上传"的 include 参数。
 * include 可为 null/缺省 → 全量。否则 { plugins?: string[], data?: boolean, secrets?: boolean }。
 * plugins 缺省(null) = 全选；data/secrets 缺省 = 包含。
 */
function normalizeInclude(include) {
  if (!include || typeof include !== 'object') return null;
  return {
    plugins: Array.isArray(include.plugins) ? new Set(include.plugins) : null,
    data: include.data !== false,
    secrets: include.secrets !== false,
  };
}

/** include 转可 JSON 序列化形态（plugins 为数组；null = 全量）。 */
function includeToJSON(inc) {
  if (!inc) return null;
  return {
    plugins: inc.plugins ? [...inc.plugins] : null,
    data: inc.data !== false,
    secrets: inc.secrets !== false,
  };
}

/** 可选择的清单：不随 DSH 安装的插件名 + 数据/密钥是否存在。不打包、不联网。 */
export async function availableSelection() {
  const nmDir = join(PROFILE_DIR, 'node_modules');
  const names = [...(await installedPluginNames())].sort();
  const plugins = [];
  for (const name of names) {
    if (isDshBuiltin(name)) continue;
    try {
      const real = await realpath(join(nmDir, name));
      const files = await walkFiles(real);
      if (files.length) plugins.push(name);
    } catch { /* 路径无法解析则跳过 */ }
  }
  const data = (await exists(join(HOME, 'our-free-model')))
    || await exists(join(HOME, 'storages'))
    || await exists(join(PROFILE_DIR, '.dsh-market', 'state.json'));
  const secrets = (await exists(join(HOME, '.credentials.yaml')))
    || await exists(join(HOME, 'web-login'))
    || await exists(join(HOME, 'agy-accounts'));
  return { plugins, data, secrets };
}

export class TransferError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TransferError';
    this.code = code;
  }
}

const err = (code, msg) => new TransferError(code, msg);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const toRel = (s) => String(s).split(sep).join('/');

function safeName(name) {
  return String(name).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
}

async function exists(p) {
  try { await lstat(p); return true; } catch { return false; }
}

/** 递归收集目录下所有普通文件（跳过符号链接与仓库类目录），返回 {abs, rel}。 */
async function walkFiles(dir, relBase = '') {
  const out = [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.') && e.name !== '.credentials.yaml') continue;
    if (SKIP_DIR_NAMES.has(e.name)) continue;
    const abs = join(dir, e.name);
    const rel = relBase ? `${relBase}/${e.name}` : e.name;
    if (e.isDirectory()) {
      out.push(...await walkFiles(abs, rel));
    } else if (e.isFile()) {
      try { out.push({ abs, rel }); } catch { /* ignore */ }
    }
    // 符号链接（如 pnpm 的 node_modules/.pnpm 链接）不跟随，目标端靠在线安装补依赖。
  }
  return out;
}

/** 把若干文件打包成一个 gzip(JSON) blob：{ entries: { 相对HOME路径: base64 } }。 */
async function packBlobs(files, group, prefix) {
  const blobs = [];
  let entries = {};
  let raw = 0;
  const flush = () => {
    if (!Object.keys(entries).length) return;
    const packed = gzipSync(Buffer.from(JSON.stringify({ encoding: 'json+gzip', group, entries })));
    // 文件名用内容哈希：内容不同=不同文件，避免不同范围的上传互相覆盖（只增不删的前提）
    const digest = createHash('sha256').update(packed).digest('hex').slice(0, 16);
    blobs.push({ path: `${group}/pack-${digest}.json.gz`, content: packed, group, bytes: packed.length });
    entries = {};
    raw = 0;
  };
  for (const f of files) {
    let buf;
    try { buf = await readFile(f.abs); } catch { continue; }
    if (buf.length > 24 * 1024 * 1024) continue; // 跳过超大单文件（如引擎运行时 exe），由插件自动重建
    entries[f.rel] = buf.toString('base64');
    raw += buf.length;
    if (raw >= MAX_PACK_BYTES) flush();
  }
  flush();
  return blobs;
}

/**
 * 把同一 group 下的多个小包合并成尽量少的大包。
 * 每个合并包仍是一个 { encoding:'json+gzip', group, entries } 的 gzip，
 * 只是 entries 来自多个源包 —— pull 端逐包解压 entries，格式完全兼容。
 *
 * 效果：plugins 原来 26 包 → 约 2 包；secrets 3 包 → 1 包。
 * 每减少 1 个包，就少 1 次 GitHub API 调用。
 */
function mergeBlobs(blobs) {
  if (!MERGE_PACKS) return blobs;
  // 按 group 分组，保持组内原始顺序
  const groups = new Map();
  for (const b of blobs) {
    const g = b.group || 'blobs';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(b);
  }

  const out = [];
  for (const [group, list] of groups) {
    if (list.length <= 1) { out.push(...list); continue; }

    // 累积合并：每个合并包控制在 MAX_MERGED_BYTES 内
    let accEntries = {};
    let accBytes = 0;
    let accPlugins = new Set();   // 这个合并包含哪些插件（下载端勾选靠它）
    const flushMerged = () => {
      if (!Object.keys(accEntries).length) return;
      const packed = gzipSync(Buffer.from(JSON.stringify({ encoding: 'json+gzip', group, entries: accEntries })));
      // 用内容哈希做文件名：内容不同 = 不同文件，不同范围的上传永远不会互相覆盖。
      // 这是"只增不删"真正成立的关键（固定序号名会让子集上传覆盖全量上传）。
      const digest = createHash('sha256').update(packed).digest('hex').slice(0, 16);
      out.push({
        path: `${group}/pack-${digest}.json.gz`,
        content: packed, group, bytes: packed.length, merged: true,
        plugins: [...accPlugins],              // 包含的插件名列表
        plugin: accPlugins.size === 1 ? [...accPlugins][0] : null,  // 单插件时可直接定位
      });
      accEntries = {};
      accBytes = 0;
      accPlugins = new Set();
    };

    for (const b of list) {
      // 解出这个源包的 entries 再并入
      let payload;
      try { payload = JSON.parse(gunzipSync(b.content).toString('utf8')); } catch { continue; }
      const entries = payload?.entries || {};
      const est = b.bytes;
      if (accBytes > 0 && accBytes + est > MAX_MERGED_BYTES) flushMerged();
      Object.assign(accEntries, entries);
      accBytes += est;
      if (b.plugin) accPlugins.add(b.plugin);
    }
    flushMerged();
  }
  return out;
}

/**
 * 读取 profile 的 package.json，得到"真正安装的插件"集合：
 * dependencies 中声明的包 + dsh.profile.bundles 中的包。
 * node_modules 里其余顶层目录只是依赖传递（jimp/mysql2/…），不应作为插件打包。
 */
async function installedPluginNames() {
  const names = new Set();
  let pkg = {};
  try {
    pkg = JSON.parse(await readFile(join(PROFILE_DIR, 'package.json'), 'utf8'));
  } catch {
    return names;
  }
  for (const n of Object.keys(pkg.dependencies || {})) names.add(n);
  const bundles = pkg?.dsh?.profile?.bundles;
  if (Array.isArray(bundles)) for (const n of bundles) if (typeof n === 'string') names.add(n);
  return names;
}

/** 扫描本机需要同步的内容，返回要上传的 blob 列表 + 摘要。 */
export async function collect(include) {
  const warnings = [];
  const skippedBuiltins = [];
  const allBlobs = [];
  const summary = { plugins: 0, data: 0, secrets: 0, files: 0, bytes: 0 };
  const inc = normalizeInclude(include);

  // ---- 1. 插件：仅 package.json 声明的已安装插件（含 link/file 自创插件），解引用为真实目录 ----
  const nmDir = join(PROFILE_DIR, 'node_modules');
  const pluginNames = [...(await installedPluginNames())].sort();
  if (!pluginNames.length) {
    warnings.push(`无法从 ${toRel(join(PROFILE_DIR, 'package.json'))} 读取已安装插件清单，跳过插件打包`);
  }
  // 勾选插件：null = 全选
  const picked = inc && inc.plugins ? pluginNames.filter((n) => inc.plugins.has(n)) : pluginNames;
  if (inc && inc.plugins && picked.length !== pluginNames.length) {
    warnings.push(`已按勾选上传插件：选中 ${picked.length}/${pluginNames.length}`);
  }
  for (const name of picked) {
    if (isDshBuiltin(name)) { skippedBuiltins.push(name); continue; }
    const linkPath = join(nmDir, name);
    let real;
    try { real = await realpath(linkPath); } catch { warnings.push(`插件 ${name} 路径无法解析，已跳过`); continue; }
    const files = await walkFiles(real);
    if (!files.length) { warnings.push(`插件 ${name} 目录为空或仅含链接，已跳过`); continue; }
    const withRel = files.map((f) => ({ abs: f.abs, rel: `profiles/${PROFILE}/node_modules/${name}/${f.rel}` }));
    const blobs = await packBlobs(withRel, 'plugins', `plugins/${safeName(name)}`);
    for (const b of blobs) { b.group = 'plugins'; b.plugin = name; allBlobs.push(b); }
    summary.plugins += 1;
    summary.files += files.length;
  }

  // ---- 2. 数据：our-free-model 目录 + recall 索引数据库 ----
  if (!inc || inc.data) {
    const dataFiles = [];
    const ofmDir = join(HOME, 'our-free-model');
    if (await exists(ofmDir)) {
      for (const f of await walkFiles(ofmDir)) dataFiles.push({ abs: f.abs, rel: `our-free-model/${f.rel}` });
    }
    const storagesDir = join(HOME, 'storages');
    try {
      for (const e of await readdir(storagesDir, { withFileTypes: true })) {
        if (e.isFile() && e.name.startsWith('recall-index.db')) {
          dataFiles.push({ abs: join(storagesDir, e.name), rel: `storages/${e.name}` });
        }
      }
    } catch { /* 无 storages 目录 */ }
    // 插件市场状态：收藏 / 屏蔽 / 分组 / 停用 / 备注 / 免提醒（都在 .dsh-market/state.json）
    const marketState = join(PROFILE_DIR, '.dsh-market', 'state.json');
    if (await exists(marketState)) {
      dataFiles.push({ abs: marketState, rel: `profiles/${PROFILE}/.dsh-market/state.json` });
    }
    if (dataFiles.length) {
      const blobs = await packBlobs(dataFiles, 'data', 'data/bundle');
      for (const b of blobs) { b.group = 'data'; b.plugin = 'data'; allBlobs.push(b); }
      summary.data = dataFiles.length;
      summary.files += dataFiles.length;
    }
  }

  // ---- 3. 账号密钥：.credentials.yaml + web-login + agy-accounts ----
  if (!inc || inc.secrets) {
    const secretFiles = [];
    const addPath = async (p, rel) => {
      if (await exists(p)) {
        const s = await lstat(p);
        if (s.isFile()) secretFiles.push({ abs: p, rel });
        else if (s.isDirectory()) for (const f of await walkFiles(p)) secretFiles.push({ abs: f.abs, rel: `${rel}/${f.rel}` });
      }
    };
    await addPath(join(HOME, '.credentials.yaml'), '.credentials.yaml');
    await addPath(join(HOME, 'web-login'), 'web-login');
    await addPath(join(HOME, 'agy-accounts'), 'agy-accounts');
    // .xdpool 账号：只取根目录的账号 json，跳过 pre-update（旧版本回退包）、
    // login-profiles（浏览器缓存，可能几百 MB）等目录。
    for (const name of XDPOOL_ACCOUNT_FILES) {
      await addPath(join(HOME, '.xdpool', name), `.xdpool/${name}`);
    }
    if (secretFiles.length) {
      const blobs = await packBlobs(secretFiles, 'secrets', 'secrets/bundle');
      for (const b of blobs) { b.group = 'secrets'; b.plugin = 'secrets'; allBlobs.push(b); }
      summary.secrets = secretFiles.length;
      summary.files += secretFiles.length;
    } else {
      warnings.push('未找到账号密钥文件（.credentials.yaml / web-login / agy-accounts）');
    }
  }

  summary.bytes = allBlobs.reduce((n, b) => n + b.bytes, 0);
  // pluginNames = 实际选中并打包的插件（排除 DSH 内置与路径解析失败的）
  const packedNames = [];
  for (const name of picked) {
    if (isDshBuiltin(name)) continue;
    let real;
    try { real = await realpath(join(nmDir, name)); } catch { continue; }
    const files = await walkFiles(real);
    if (files.length) packedNames.push(name);
  }
  // 合并同类小包 → 显著减少 GitHub API 调用次数（每包 1 次请求）
  const beforeCount = allBlobs.length;
  const merged = mergeBlobs(allBlobs);
  if (merged.length !== beforeCount) {
    warnings.push(`已合并备份包：${beforeCount} 个 → ${merged.length} 个（减少 ${beforeCount - merged.length} 次 API 调用）`);
    summary.bytes = merged.reduce((n, b) => n + b.bytes, 0);
  }
  return { blobs: merged, summary, warnings, skippedBuiltins, pluginNames: packedNames };
}

function readState() {
  try { return JSON.parse(requireRead(STATE_PATH)); } catch { return { repo: '', branch: 'main', lastPush: null }; }
}
function requireRead(p) {
  // 同步读取（Node 内置），避免把 state 读取变成异步链。
  const fs = requireFs();
  try { return fs.readFileSync(p, 'utf8'); } catch { return '{}'; }
}
function requireFs() {
  // ESM 里用 createRequire 风格不可用；这里直接缓存一个同步 fs 引用。
  return _fs;
}
import { readFileSync as _readFileSync, writeFileSync as _writeFileSync, mkdirSync as _mkdirSync } from 'node:fs';
const _fs = { readFileSync: _readFileSync, writeFileSync: _writeFileSync, mkdirSync: _mkdirSync };

function writeState(state) {
  _mkdirSync(STATE_DIR, { recursive: true });
  _writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n');
}

/** 设备标识：机器名-用户名，用于历史明细里"从哪台机器操作"。 */
function deviceLabel() {
  let user = '';
  try { user = process.env.USERNAME || process.env.USER || ''; } catch { /* ignore */ }
  return `${hostname()}${user ? '-' + user : ''}`.slice(0, 40);
}

/**
 * 追加一条操作历史到 state.history（最近 20 条，新的在前）。
 * entry: { at, dir, scope, detail, device, extra }
 */
function appendHistory(state, entry) {
  const history = Array.isArray(state.history) ? state.history : [];
  const next = [entry, ...history].slice(0, 20);
  return { ...state, history: next };
}

async function resolveToken(svc) {
  const credentials = svc?.credentials;
  if (!credentials || typeof credentials.resolve !== 'function') return null;
  for (const ref of TOKEN_REFS) {
    try {
      const resolved = await credentials.resolve(ref);
      const raw = typeof resolved === 'string' ? resolved : (resolved?.value ?? resolved?.secret);
      if (typeof raw === 'string' && raw.trim()) return { ref, token: raw.trim() };
    } catch { /* next */ }
  }
  return null;
}

async function cloudFor(svc, state, token) {
  const gh = new GitHubClient({
    token,
    repo: state.repo,
    branch: state.branch || 'main',
    userAgent: 'dsh-all-transfer',
  });
  return gh;
}

export class TransferEngine {
  constructor(svc) { this.svc = svc; }

  async status() {
    const state = readState();
    const auth = await resolveToken(this.svc);
    let repoInfo = { valid: false, reason: '未配置仓库' };
    if (state.repo && auth) {
      try {
        const gh = await cloudFor(this.svc, state, auth.token);
        const info = await gh.repoInfo();
        repoInfo = info.private
          ? { valid: true, private: true }
          : { valid: false, reason: '仓库不是私有仓库，出于安全拒绝同步' };
      } catch (e) { repoInfo = { valid: false, reason: e?.message || String(e) }; }
    }
    const selection = await availableSelection();
    return { state, hasToken: Boolean(auth), repoInfo, profile: PROFILE, home: HOME, selection, history: Array.isArray(state.history) ? state.history : [] };
  }

  /** 本机可选择的打包清单（插件 + 数据/密钥开关）。不联网。 */
  async selection() {
    return availableSelection();
  }

  async setup({ repo = '', branch = 'main', token, createRepo = false, include = null } = {}) {
    const patch = {};
    if (repo) {
      const ghTmp = new GitHubClient({ token: token || 'x', repo, branch });
      patch.repo = ghTmp.slug;
    }
    if (branch) patch.branch = branch;
    if (include !== null) patch.include = includeToJSON(normalizeInclude(include));
    if (token !== undefined) {
      if (typeof token !== 'string' || !token.trim() || /\s/.test(token.trim()) || token.length > 500) {
        throw err('INVALID_TOKEN', 'token 不合法（不能为空/含空白/超过 500 字符）');
      }
      await this.svc.credentials.set(TOKEN_REFS[0], token.trim());
    }
    let state = { ...readState(), ...patch };
    writeState(state);
    let created = null;
    if (createRepo) {
      created = await this.autoCreateRepo();
      state = readState();
    }
    return { state, created, tokenSaved: token !== undefined };
  }

  async autoCreateRepo() {
    const auth = await resolveToken(this.svc);
    if (!auth) throw err('NO_TOKEN', '请先保存 GitHub token 再自动创建仓库');
    const gh = new GitHubClient({ token: auth.token, repo: 'x/y' });
    let user;
    try { user = await gh.userInfo(); } catch (e) { throw err('GITHUB_UNAUTHORIZED', e?.message || 'token 无效'); }
    const name = 'dsh-all-transfer';
    const gh2 = new GitHubClient({ token: auth.token, repo: `${user.login}/${name}` });
    let info;
    try { info = await gh2.repoMetaOrNull(user.login, name); } catch (e) { throw err('GITHUB_ERROR', e?.message || '查询仓库失败'); }
    if (!info) {
      try { await gh2.createUserRepo({ name, isPrivate: true, description: 'DSH all-transfer private backup' }); }
      catch (e) { throw err('REPO_CREATE_FAILED', e?.message || '创建私有仓库失败'); }
    } else if (!info.private) {
      throw err('REPO_NOT_PRIVATE', `仓库 ${user.login}/${name} 不是私有仓库，请改为私有后重试`);
    }
    writeState({ ...readState(), repo: `${user.login}/${name}` });
    return { repo: `${user.login}/${name}`, created: !info };
  }

  async preview({ include } = {}) {
    const state = readState();
    const auth = await resolveToken(this.svc);
    const inc = normalizeInclude(include ?? state.include);
    const result = await collect(inc);
    return {
      repo: state.repo || '（未配置）',
      hasToken: Boolean(auth),
      summary: result.summary,
      warnings: result.warnings,
      skippedBuiltins: result.skippedBuiltins,
      packages: result.blobs.map((b) => b.path),
      pluginNames: result.pluginNames,
      include: includeToJSON(inc),
    };
  }

  async push({ onProgress = () => {}, include } = {}) {
    const state = readState();
    if (!state.repo) throw err('NO_REPO', '尚未配置 GitHub 仓库，请先设置');
    const auth = await resolveToken(this.svc);
    if (!auth) throw err('NO_TOKEN', '尚未配置 GitHub token，请先设置');
    const gh = await cloudFor(this.svc, state, auth.token);
    let info;
    try { info = await gh.repoInfo(); } catch (e) { throw err('GITHUB_ERROR', e?.message || String(e)); }
    if (!info.private) throw err('REPO_NOT_PRIVATE', '目标仓库不是私有仓库，出于密钥安全拒绝上传');

    const effInclude = include ?? state.include;
    onProgress({ phase: 'collect', message: '正在扫描本机插件与数据…' });
    const collected = await collect(effInclude);
    // 全不选守护：什么都不选就拒绝，避免把空包推到远端
    if (collected.blobs.length === 0) {
      throw err('NOTHING_SELECTED', '没有选择任何要上传的内容（插件/数据/密钥都为空或全未勾选）');
    }
    // 立即计算每个备份包的 sha256，供增量对比与快照复用；一并携带分组标签（下载端靠它勾选）
    const localPeers = collected.blobs.map((b) => ({
      path: b.path, sha256: sha256(b.content), bytes: b.bytes,
      group: b.group || 'blobs',
      plugin: b.plugin || (b.group === 'data' ? 'data' : b.group === 'secrets' ? 'secrets' : ''),
      plugins: Array.isArray(b.plugins) ? b.plugins : null,   // 合并包包含的插件列表
    }));
    const localMap = new Map(localPeers.map((p) => [p.path, p]));
    // 内容哈希 = 全部备份包 (path+sha256) 的确定性摘要；不含 createdAt/device，
    // 因此"内容没变"时与上一次快照一致 → 可 0 次提交。
    const contentHash = sha256(
      Buffer.from(localPeers.map((p) => `${p.path}:${p.sha256}`).sort().join('\n')),
    );
    const manifest = {
      schema: 1,
      // 增量友好：schema2 携带 contentHash/snapshot（旧 pull 不读 schema，仅读 packages）
      createdAt: new Date().toISOString(),
      device: { profile: PROFILE, host: HOME },
      summary: collected.summary,
      warnings: collected.warnings,
      contentHash,
      snapshot: localPeers.map((p) => ({ path: p.path, sha256: p.sha256, bytes: p.bytes, group: p.group, plugin: p.plugin })),
      packages: localPeers.map((p) => ({ path: p.path, sha256: p.sha256, bytes: p.bytes })),
    };
    const files = [
      { path: README, content: Buffer.from('# dsh-all-transfer\n\nPrivate backup created by dsh-all-transfer plugin. Contains API keys — keep this repository private.\n') },
      { path: MANIFEST, content: Buffer.from(JSON.stringify(manifest, null, 2) + '\n') },
      ...collected.blobs.map((b) => ({ path: b.path, content: b.content })),
    ];

    // ---- 增量：内容哈希快照对比，只传变化的备份包；只增不删 ----
    const remoteSha = new Map();        // 备份包 path → sha256
    let remoteSnapshot = null;          // schema2 快照（含每包 bytes）
    let remoteContentHash = null;
    let remoteManifest = null;
    let toPush = files;
    let skippedBytes = 0;
    // 需要清理的远端旧包（内容变了→包名换了→旧包作废）。只清理本次有打包的组。
    let stalePaths = [];
    try {
      const idx = await gh.listFiles();
      if (idx.empty) {
        onProgress({ phase: 'upload', total: files.length, message: '远端为空仓库，全量上传' });
      } else {
        const mBuf = await gh.readFile(MANIFEST, idx.map);
        if (mBuf) remoteManifest = JSON.parse(mBuf.toString('utf8'));
        if (remoteManifest?.contentHash && remoteManifest?.snapshot) {
          // schema2：用快照直接比对
          remoteContentHash = remoteManifest.contentHash;
          remoteSnapshot = remoteManifest.snapshot;
          for (const p of remoteSnapshot) remoteSha.set(p.path, p.sha256);
        } else {
          // schema1 兼容：仅比对 packages 的 path+sha256
          for (const p of remoteManifest?.packages || []) remoteSha.set(p.path, p.sha256);
        }
        if (remoteContentHash === contentHash) {
          // 内容完全一致 → 0 次提交
          onProgress({ phase: 'done', total: files.length, message: '与远端快照一致，无变化，无需上传' });
          const st = appendHistory(state, {
            at: new Date().toISOString(),
            dir: 'push',
            scope: effInclude && effInclude.plugins
              ? `${(effInclude.plugins.size ?? effInclude.plugins.length ?? 0)} 个插件${effInclude.data ? '+数据' : ''}${effInclude.secrets ? '+密钥' : ''}`
              : '全部插件+数据+密钥',
            detail: '无变化，未上传',
            device: deviceLabel(),
            extra: { repo: gh.slug, plugins: collected.summary.plugins, data: collected.summary.data, secrets: collected.summary.secrets },
          });
          writeState(st);
          return {
            direction: 'push', repo: gh.slug, commitSha: null, files: 0, bytes: 0,
            summary: collected.summary, warnings: [...collected.warnings, '无变化，未上传'],
            pluginNames: collected.pluginNames, incremental: true, skippedPackages: files.length, skippedBytes: 0,
          };
        }
        // 差异化：远端有且相同 → 跳过；远端没有/不同 → 上传。
        // 远端有、本机这次没选的包（如另一台机器独有的插件）→ 保留不删。
        const diff = files.filter((f) => {
          const lp = localMap.get(f.path);
          if (!lp) return true;                                    // README / MANIFEST 等元数据
          if (!remoteSha.has(f.path)) return true;                 // 新增
          return remoteSha.get(f.path) !== lp.sha256;              // 内容变了
        });
        const skippedBlobs = localPeers.filter((p) => !diff.some((f) => f.path === p.path));
        toPush = diff;
        skippedBytes = skippedBlobs.reduce((n, p) => n + (p.bytes || 0), 0);
        // 计算作废旧包：远端存在、属于本次打包的组、但不在本次包名集合里 → 已过时。
        // 只清理本次涉及的组（plugins/data/secrets），避免误删另一台机器独有内容。
        const activeGroups = new Set(collected.blobs.map((b) => b.group || 'blobs'));
        const localPaths = new Set(files.map((f) => f.path));
        const remotePkgPaths = Array.isArray(remoteManifest?.packages) ? remoteManifest.packages : [];
        const remoteGroupOf = new Map(
          (Array.isArray(remoteManifest?.snapshot) ? remoteManifest.snapshot : []).map((p) => [p.path, p.group]),
        );
        stalePaths = remotePkgPaths
          .map((p) => p.path)
          .filter((p) => {
            if (localPaths.has(p)) return false;                    // 本次仍会存在
            const g = remoteGroupOf.get(p);                          // 远端该包的组
            if (!g) return false;                                    // 旧格式无组信息 → 不删（安全）
            if (!activeGroups.has(g)) return false;                  // 本次没打包这个组 → 保留（另一台独有）
            return /^[^/]+\/pack-[0-9a-f]{16}\.json\.gz$/.test(p);   // 只删哈希命名的旧包
          });
        onProgress({
          phase: 'upload', total: files.length,
          message: `增量上传：新增/变化 ${diff.length} 个，跳过 ${localPeers.length - skippedBlobs.length} 个未变化备份包`,
        });
      }
    } catch (e) {
      // 远端读不到（如无权限/超时）就退化为全量上传
      onProgress({ phase: 'upload', total: files.length, message: '无法读取远端清单，按全量上传' });
    }

    if (toPush.length === 0) {
      // 无备份包变化但远端确实存在差异（仅元数据变化）→ 强制提交一次同步 manifest
      onProgress({ phase: 'upload', total: files.length, message: '仅元数据变化，提交以同步清单' });
    }

    onProgress({ phase: 'upload', total: toPush.length, message: `正在上传 ${toPush.length} 个文件…` });
    const result = await gh.commitBatch({
      files: toPush,
      // 清理「同组内已被新包取代」的旧包：包名带内容哈希，内容一变就换名，
      // 不清理会让仓库无限堆积。只删本组旧包，不动别的组的包。
      deletions: stalePaths,
      message: `all-transfer: ${collected.summary.plugins} plugins + data + secrets @ ${manifest.createdAt}`,
      concurrency: 3,
      onProgress: (p) => onProgress({ phase: 'upload', ...p }),
    });
    const scopeDesc = effInclude && effInclude.plugins
      ? `${(effInclude.plugins.size ?? effInclude.plugins.length ?? 0)} 个插件${effInclude.data ? '+数据' : ''}${effInclude.secrets ? '+密钥' : ''}`
      : '全部插件+数据+密钥';
    const st = appendHistory(state, {
      at: new Date().toISOString(),
      dir: 'push',
      scope: scopeDesc,
      detail: `上传 ${toPush.length} 个备份包${result.commitSha ? ` · commit ${result.commitSha.slice(0, 7)}` : ''}`,
      device: deviceLabel(),
      extra: {
        repo: gh.slug,
        plugins: collected.summary.plugins,
        data: collected.summary.data,
        secrets: collected.summary.secrets,
        files: collected.summary.files,
        bytes: collected.summary.bytes,
        toPush: toPush.length,
        skipped: files.length - toPush.length,
      },
    });
    writeState({
      ...st,
      lastPush: {
        at: manifest.createdAt,
        commitSha: result.commitSha,
        files: toPush.length,
        summary: collected.summary,
      },
    });
    return {
      direction: 'push',
      repo: gh.slug,
      commitSha: result.commitSha,
      files: toPush.length,
      bytes: collected.summary.bytes,
      summary: collected.summary,
      warnings: collected.warnings,
      pluginNames: collected.pluginNames,
      incremental: true,
      skippedPackages: files.length - toPush.length,
      skippedBytes,
    };
  }

  /**
   * 远端清单预览：拉一次 all-transfer.json，返回可勾选的插件/数据/密钥。
   * 只读，不下载任何备份包。用于下载端勾选。
   */
  async pullPreview() {
    const state = readState();
    if (!state.repo) throw err('NO_REPO', '尚未配置 GitHub 仓库');
    const auth = await resolveToken(this.svc);
    if (!auth) throw err('NO_TOKEN', '尚未配置 GitHub token');
    const gh = await cloudFor(this.svc, state, auth.token);
    const idx = await gh.listFiles();
    if (idx.empty) throw err('EMPTY_REPO', '远端仓库为空');
    const manifestBuf = await gh.readFile(MANIFEST, idx.map);
    if (!manifestBuf) throw err('NO_MANIFEST', '远端没有 all-transfer.json');
    const manifest = JSON.parse(manifestBuf.toString('utf8'));
    const info = analyzeRemoteManifest(manifest);
    return {
      repo: state.repo,
      branch: state.branch || 'main',
      createdAt: manifest.createdAt || null,
      legacy: info.legacy,
      plugins: info.plugins,
      data: info.data,
      secrets: info.secrets,
      totalPackages: info.total,
      include: null, // 下载侧占位，客户端自行维护
    };
  }

  /** 从私有仓库下载备份包并解压到 ~/.dsh/all-transfer-restored/（不改动现有 node_modules）。 */
  async pull({ onProgress = () => {}, include } = {}) {
    const state = readState();
    if (!state.repo) throw err('NO_REPO', '尚未配置 GitHub 仓库');
    const auth = await resolveToken(this.svc);
    if (!auth) throw err('NO_TOKEN', '尚未配置 GitHub token');
    const gh = await cloudFor(this.svc, state, auth.token);
    const idx = await gh.listFiles();
    if (idx.empty) throw err('EMPTY_REPO', '远端仓库为空');
    const manifestBuf = await gh.readFile(MANIFEST, idx.map);
    if (!manifestBuf) throw err('NO_MANIFEST', '远端没有 all-transfer.json');
    const manifest = JSON.parse(manifestBuf.toString('utf8'));
    const pick = filterPullPackages(manifest, include);
    const info = analyzeRemoteManifest(manifest);
    if (pick.length === 0) throw err('NOTHING_PULLED', '没有选择任何要下载的备份包');
    onProgress({ phase: 'download', total: pick.length, message: `正在下载 ${pick.length} 个备份包…` });
    let written = 0;
    for (let i = 0; i < pick.length; i++) {
      const meta = pick[i];
      const buf = await gh.readFile(meta.path, idx.map);
      if (!buf) { onProgress({ phase: 'warn', message: `缺少 ${meta.path}` }); continue; }
      const payload = JSON.parse(gunzipSync(buf).toString('utf8'));
      for (const [rel, b64] of Object.entries(payload.entries || {})) {
        const dest = join(RESTORE_DIR, rel);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, Buffer.from(b64, 'base64'));
        written += 1;
      }
      onProgress({ phase: 'download', index: i + 1, total: pick.length });
    }
    // 记录下载历史（方向、内容、来源、位置）
    const histEntry = {
      at: new Date().toISOString(),
      dir: 'pull',
      scope: `${pick.length} 个备份包`,
      detail: `下载 ${pick.length} 个备份包 → 写出 ${written} 个文件到暂存目录`,
      device: deviceLabel(),
      extra: { repo: gh.slug, packages: pick.length, filesWritten: written, restoreDir: RESTORE_DIR, legacy: info.legacy },
    };
    writeState(appendHistory(state, histEntry));
    return {
      direction: 'pull',
      repo: gh.slug,
      packages: pick.length,
      skippedPackages: info.total - pick.length,
      legacy: info.legacy,
      filesWritten: written,
      restoreDir: RESTORE_DIR,
      createdAt: manifest.createdAt,
      warnings: manifest.warnings || [],
    };
  }

  async clearToken() {
    const credentials = this.svc?.credentials;
    if (!credentials || typeof credentials.unset !== 'function') return false;
    let ok = false;
    for (const ref of TOKEN_REFS) {
      try { await credentials.unset(ref); ok = true; } catch { /* ignore */ }
    }
    return ok;
  }
}

/**
 * 解析远端 manifest，得到可供下载端勾选的清单。
 * 返回 { legacy, plugins, data, secrets, total }：
 *  - legacy: 远端清单是否带 group/plugin 分组（旧版 push 不带 → 只能整收）
 *  - plugins: 已分组的插件名数组（去重）；data/secrets: 是否存在对应备份包
 */
export function analyzeRemoteManifest(manifest) {
  const snapshot = Array.isArray(manifest?.snapshot) ? manifest.snapshot : null;
  const packages = Array.isArray(manifest?.packages) ? manifest.packages : [];
  if (!snapshot) {
    // 旧格式：只有 packages（path/sha256/bytes），没有分组。legacy，只能整体收。
    return { legacy: true, plugins: [], data: false, secrets: false, total: packages.length };
  }
  const plugins = new Set();
  let data = false;
  let secrets = false;
  for (const p of snapshot) {
    if (p.group === 'data') data = true;
    else if (p.group === 'secrets') secrets = true;
    else {
      // 合并包：p.plugins 是数组；未合并包：p.plugin 是单值
      if (Array.isArray(p.plugins)) for (const n of p.plugins) plugins.add(n);
      else if (p.plugin) plugins.add(p.plugin);
    }
  }
  return { legacy: false, plugins: [...plugins].sort(), data, secrets, total: packages.length };
}

/**
 * 按 include 从 manifest 过滤出要下载的备份包。
 * legacy（无分组）只能整体收/不收；新版支持按插件名 + 数据/密钥过滤。
 * 合并包（含多个插件）的规则：只要勾选的插件里有任意一个在该包内，就整包下载
 * （因为合并包无法部分解压——这是省 API 换来的代价，包数已从 30 降到 4）。
 */
export function filterPullPackages(manifest, include) {
  const inf = analyzeRemoteManifest(manifest);
  const snapshot = Array.isArray(manifest?.snapshot) ? manifest.snapshot : null;
  const all = Array.isArray(manifest?.packages) ? manifest.packages : [];
  if (inf.legacy) return all; // 旧格式：没有分组，只能全收（保底兼容）
  const inc = normalizeInclude(include);
  // inc.plugins 为 null = 全选；data/secrets 缺省 = true
  const wantData = !inc || inc.data !== false;
  const wantSecrets = !inc || inc.secrets !== false;
  const byPath = new Map(snapshot.map((p) => [p.path, p]));
  return all.filter((p) => {
    const meta = byPath.get(p.path);
    if (!meta) return true; // manifest.packages 里没有对应 snapshot 条目 → 保守收下
    if (meta.group === 'data') return wantData;
    if (meta.group === 'secrets') return wantSecrets;
    // plugins / 其他：按插件名过滤
    if (inc && inc.plugins) {
      const want = inc.plugins;
      if (Array.isArray(meta.plugins)) {
        // 合并包：勾选的插件中有任意一个属于该包 → 收下
        return meta.plugins.some((n) => want.has(n));
      }
      if (meta.plugin && !want.has(meta.plugin)) return false;
    }
    return true;
  });
}

export const errorCodes = new Set([
  'NO_REPO', 'NO_TOKEN', 'INVALID_TOKEN', 'GITHUB_ERROR', 'REPO_CREATE_FAILED',
  'REPO_NOT_PRIVATE', 'GITHUB_UNAUTHORIZED', 'EMPTY_REPO', 'NO_MANIFEST', 'GITHUB_FORBIDDEN',
]);
