/**
 * 宏库（1&1 风格）：每个宏 = 一个「带标识的句子池」。
 *
 *   { id: '26Bauma3-1', name: 'Bauma3 第1句', type: 'random',
 *     hidden: false, order: 3, rows: ['...', '...'] }
 *
 * - id：宏标识，模板里用 %id% 引用（字母/数字/下划线/连字符/中文）
 * - rows：一行一个变体，发送时随机抽一行
 * - order：人工排序，仅用于展示
 * - hidden：保留但不参与发送
 * - type：目前只有 'random'（随机使用）
 *
 * 库文件：{ version: 1, macros: [...] }
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const MACRO_TYPES = ['random'];
export const MAX_ROWS = 20000;
const ID_RE = /^[A-Za-z0-9_\-\u4e00-\u9fa5]{1,64}$/;

export function normalizeMacro(raw = {}) {
  const rows = Array.isArray(raw.rows)
    ? raw.rows.map((r) => String(r ?? '').trim()).filter(Boolean)
    : [];
  return {
    id: String(raw.id ?? raw.macroId ?? '').trim(),
    name: String(raw.name ?? raw.id ?? '').trim(),
    type: MACRO_TYPES.includes(raw.type) ? raw.type : 'random',
    hidden: raw.hidden === true,
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : 0,
    rows,
  };
}

export function validateMacros(macros) {
  const errors = [];
  const warnings = [];
  const seen = new Set();
  (macros || []).forEach((m, i) => {
    const label = m.name || m.id || `第 ${i + 1} 个`;
    if (!m.id) errors.push(`${label}：缺少宏标识`);
    else if (!ID_RE.test(m.id)) errors.push(`${label}：宏标识只能用字母/数字/下划线/连字符/中文，最长 64`);
    else if (seen.has(m.id)) errors.push(`${label}：宏标识 "${m.id}" 重复（模板引用会撞车）`);
    else seen.add(m.id);
    if (!m.rows.length) errors.push(`${label}：内容为空`);
    if (m.rows.length > MAX_ROWS) errors.push(`${label}：超过 ${MAX_ROWS} 行上限`);
    const dup = m.rows.length - new Set(m.rows).size;
    if (dup > 0) warnings.push(`${label}：有 ${dup} 条重复句`);
  });
  return { ok: errors.length === 0, errors, warnings };
}

export function loadLibrary(file) {
  if (!file || !existsSync(file)) return { version: 1, macros: [] };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const list = Array.isArray(raw) ? raw : raw.macros;
    return { version: 1, macros: (list || []).map(normalizeMacro) };
  } catch {
    return { version: 1, macros: [] };
  }
}

export function saveLibrary(file, lib) {
  mkdirSync(dirname(file), { recursive: true });
  const macros = (lib.macros || []).map(normalizeMacro);
  writeFileSync(file, JSON.stringify({ version: 1, macros }, null, 2), 'utf8');
  return { version: 1, macros };
}

/** 新宏的排序位：排在最后。 */
export function nextOrder(lib) {
  return (lib.macros || []).reduce((max, m) => Math.max(max, m.order || 0), 0) + 1;
}

/** 新增或覆盖（按 id）。 */
export function upsert(lib, raw) {
  const m = normalizeMacro(raw);
  const idx = lib.macros.findIndex((x) => x.id === m.id);
  if (m.order === 0 && idx < 0) m.order = nextOrder(lib);
  if (idx >= 0) lib.macros[idx] = { ...lib.macros[idx], ...m };
  else lib.macros.push(m);
  lib.macros.sort((a, b) => (a.order || 0) - (b.order || 0));
  return m;
}

export function removeMacro(lib, id) {
  const before = lib.macros.length;
  lib.macros = lib.macros.filter((m) => m.id !== id);
  return before !== lib.macros.length;
}

/** 追加句子：自动去重（保留原顺序）。 */
export function addRows(lib, id, rows) {
  const m = lib.macros.find((x) => x.id === id);
  if (!m) return { added: 0, total: 0, missing: true };
  const have = new Set(m.rows);
  let added = 0;
  for (const r of rows) {
    const s = String(r ?? '').trim();
    if (!s || have.has(s)) continue;
    have.add(s);
    m.rows.push(s);
    added += 1;
  }
  return { added, total: m.rows.length };
}

/** 重排：按传入 id 顺序写 order=1..n。 */
export function reorder(lib, ids) {
  const map = new Map((ids || []).map((id, i) => [id, i + 1]));
  for (const m of lib.macros) if (map.has(m.id)) m.order = map.get(m.id);
  lib.macros.sort((a, b) => (a.order || 0) - (b.order || 0));
  return lib.macros.length;
}

/** 给发送用的映射：id -> rows（跳过隐藏）。 */
export function activeMacroMap(lib) {
  const map = Object.create(null);
  for (const m of lib.macros || []) {
    if (m.hidden) continue;
    if (Array.isArray(m.rows) && m.rows.length) map[m.id] = m.rows;
  }
  return map;
}

/** 导出为 Excel 友好的行（供后续 openpyxl 写表）。 */
export function toRows(lib) {
  const out = [];
  for (const m of lib.macros || []) {
    m.rows.forEach((row, i) => out.push({ 宏名称: m.name, 宏标识: m.id, 类型: m.type, 隐藏: m.hidden ? '是' : '', 排序: m.order, 行号: i + 1, 内容: row }));
  }
  return out;
}
