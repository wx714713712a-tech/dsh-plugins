/**
 * 收件人字段表（对照 1&1 的「地址簿字段」页）。
 *
 * 每条字段：{ slot, name, key, length, show, builtin }
 *  - name   给人看的名字（全名 / 公司名 / 网址 / 联系人职位…）
 *  - key    模板里的变量名，写 {{key}} 引用（FullName / Company / HomePage / Other4…）
 *  - builtin 非空表示它对应收件人对象的固定属性（email/fullname/company/country/industry/group），不能删
 *  - show   是否在名单预览等界面展示
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

export const BUILTIN_TARGETS = ['email', 'fullname', 'company', 'country', 'industry', 'group'];
export const MAX_FIELDS = 18;
const KEY_RE = /^[A-Za-z][A-Za-z0-9_\-\u4e00-\u9fa5]{0,31}$/;

/** 默认字段表：前 6 条是固定字段，后面几条对应 1&1 的 HomePage/Other1..5/Business-Type */
export function defaultFields() {
  return [
    { slot: 1, name: '邮箱', key: 'email', length: 254, show: true, builtin: 'email' },
    { slot: 2, name: '全名', key: 'FullName', length: 254, show: true, builtin: 'fullname' },
    { slot: 3, name: '公司名', key: 'Company', length: 254, show: true, builtin: 'company' },
    { slot: 4, name: '国别', key: 'Country', length: 254, show: true, builtin: 'country' },
    { slot: 5, name: '应用领域', key: 'Industry', length: 254, show: true, builtin: 'industry' },
    { slot: 6, name: '分组', key: 'Group', length: 64, show: true, builtin: 'group' },
    { slot: 7, name: '网址', key: 'HomePage', length: 254, show: true, builtin: null },
    { slot: 8, name: '公司简称', key: 'Other1', length: 254, show: true, builtin: null },
    { slot: 9, name: '客户类型', key: 'Business-Type', length: 254, show: true, builtin: null },
    { slot: 10, name: '联系人职位', key: 'Other4', length: 254, show: true, builtin: null },
    { slot: 11, name: '层级', key: 'Other5', length: 254, show: true, builtin: null },
  ];
}

export function normalizeField(raw = {}, fallbackSlot = 1) {
  const builtin = BUILTIN_TARGETS.includes(raw.builtin) ? raw.builtin : null;
  return {
    slot: Number(raw.slot) || fallbackSlot,
    name: String(raw.name ?? '').trim() || '未命名字段',
    key: String(raw.key ?? '').trim(),
    length: Math.max(1, Math.min(4000, Number(raw.length) || 254)),
    show: raw.show !== false,
    builtin,
  };
}

export function normalizeFields(list) {
  const seen = new Set();
  const out = [];
  (Array.isArray(list) ? list : []).forEach((raw, i) => {
    const f = normalizeField(raw, i + 1);
    if (!f.key || seen.has(f.key.toLowerCase())) return;
    seen.add(f.key.toLowerCase());
    out.push(f);
  });
  return out.map((f, i) => ({ ...f, slot: i + 1 }));
}

/** 校验；返回 { ok, errors } */
export function validateFields(list) {
  const errors = [];
  if (!Array.isArray(list) || !list.length) return { ok: false, errors: ['字段表不能为空'] };
  if (list.length > MAX_FIELDS) errors.push(`最多 ${MAX_FIELDS} 个字段`);
  const seen = new Map();
  const builtins = new Set();
  list.forEach((f, i) => {
    const label = `第 ${i + 1} 行${f.name ? '（' + f.name + '）' : ''}`;
    if (!f.key) errors.push(`${label}：字段标识不能为空`);
    else if (!KEY_RE.test(f.key)) errors.push(`${label}：字段标识要以字母开头，只能含字母/数字/下划线/连字符`);
    else if (seen.has(f.key.toLowerCase())) errors.push(`${label}：字段标识「${f.key}」与第 ${seen.get(f.key.toLowerCase()) + 1} 行重复`);
    else seen.set(f.key.toLowerCase(), i);
    if (f.builtin) {
      if (builtins.has(f.builtin)) errors.push(`${label}：固定字段「${f.builtin}」出现了两次`);
      builtins.add(f.builtin);
    }
  });
  for (const need of ['email']) {
    if (!builtins.has(need)) errors.push(`缺少固定字段「${need}」（邮箱），否则无法发信`);
  }
  if (list.length && list[0].key.toLowerCase() !== 'email') {
    // 只提示，不阻断：第一列建议是邮箱
  }
  return { ok: errors.length === 0, errors };
}

/** 常见 Excel 列名 → 字段标识的别名（导入和迁移都用） */
export const ALIAS_KEYS = {
  '域名': 'HomePage', '网站': 'HomePage', '网址': 'HomePage', 'homepage': 'HomePage',
  '联系人': 'FullName', '全名': 'FullName', '姓名': 'FullName', 'fullname': 'FullName', 'name': 'FullName',
  '公司名': 'Company', '公司名称': 'Company', 'company': 'Company',
  '国别': 'Country', '国家': 'Country', '国家来源': 'Country', 'country': 'Country',
  '应用领域': 'Industry', '行业': 'Industry', 'industry': 'Industry',
  '职位': 'Other4', '联系人职位': 'Other4',
  '层级': 'Other5', '是否关键人': 'Other5',
  '客户类型': 'Business-Type', '分组': 'Group', '组别': 'Group',
  '公司简称': 'Other1', '简称': 'Other1',
};
export const isAliasHeader = (h) => Object.prototype.hasOwnProperty.call(ALIAS_KEYS, String(h || '').trim());

export function loadFields(file) {
  if (!file || !existsSync(file)) return normalizeFields(defaultFields());
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const list = Array.isArray(raw) ? raw : raw.fields;
    const fields = normalizeFields(list);
    return fields.length ? fields : normalizeFields(defaultFields());
  } catch {
    return normalizeFields(defaultFields());
  }
}

export function saveFields(file, fields) {
  const list = normalizeFields(fields);
  writeFileSync(file, JSON.stringify({ version: 1, fields: list }, null, 2), 'utf8');
  return list;
}

/** 字段表 → 查找表：表头/标识 → 字段（导入时把 Excel 列映射到字段标识） */
export function fieldLookup(fields) {
  const byName = new Map();
  for (const f of fields || []) {
    byName.set(f.key.toLowerCase(), f);
    if (f.name) byName.set(String(f.name).toLowerCase(), f);
  }
  return byName;
}

/**
 * 把一条收件人的 extra（原样列名 → 值）按字段表重映射：
 * 命中的列改存到字段标识下；命中固定字段的写进对应属性。
 * 未命中的列保持原列名，避免丢数据。
 */
export function remapRecipientFields(rec, fields) {
  const lookup = fieldLookup(fields);
  const ensureUrl = (v) => {
    const t = String(v || '').trim();
    if (!t || /^https?:\/\//i.test(t)) return t;
    return t.includes(' ') || t.includes('/') ? t : 'https://' + t.replace(/^www\./i, 'www.');
  };
  const extra = { ...(rec.extra || {}) };
  const out = { ...rec, extra };
  for (const [rawKey, value] of Object.entries(rec.extra || {})) {
    const aliasKey = ALIAS_KEYS[String(rawKey).trim()];
    const f = lookup.get(String(rawKey).toLowerCase()) || (aliasKey ? lookup.get(aliasKey.toLowerCase()) : null);
    if (!f) continue;
    const val = f.key === 'HomePage' ? ensureUrl(value) : value;
    delete extra[rawKey];
    if (f.builtin) {
      if (f.builtin === 'group') out.group = out.group || String(val);
      else if (f.builtin === 'industry') out.industry = out.industry && out.industry.length ? out.industry : String(val).split(/[、,，;；/]+/).filter(Boolean);
      else out[f.builtin] = out[f.builtin] || String(val);
    } else {
      extra[f.key] = val;
    }
  }
  return out;
}
