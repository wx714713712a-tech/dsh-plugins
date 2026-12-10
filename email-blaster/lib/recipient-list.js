/**
 * email-blaster recipient list management (S3).
 *
 * Responsibilities:
 *  - parse CSV/Excel recipient files into normalized rows
 *  - dedupe + email format validation
 *  - variable mapping (Email / FullName / Company / Country / Industry / ...)
 *  - industry column multi-value parsing + filtering
 *  - blacklist & sent-recipient suppression
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Normalize an email to lowercase trimmed form. */
export function normalizeEmail(raw) {
  if (!raw) return '';
  return String(raw).trim().toLowerCase().replace(/^["']|["']$/g, '');
}

/** Basic email format check. */
export function isValidEmail(email) {
  return EMAIL_RE.test(email || '');
}

/**
 * 一个单元格里可能塞了多个地址（1&1 导出常见 `a@x.com;b@y.com`），拆开。
 * @returns {string[]} 规范化后的邮箱（含格式不合法的，由调用方校验）
 */
export function splitEmails(raw) {
  if (raw === undefined || raw === null) return [];
  return String(raw)
    .split(/[;；,，、\s|]+/)
    .map((s) => normalizeEmail(String(s).replace(/^mailto:/i, '')))
    .filter(Boolean);
}

/**
 * Split an industry field into multiple values.
 * Handles 顿号(、), comma(,), 分号(;), slash(/), Chinese comma(，), newline.
 * @returns {string[]} trimmed non-empty values
 */
export function splitIndustries(raw) {
  if (raw === undefined || raw === null) return [];
  return String(raw)
    .split(/[、,，;；/\n|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 取一个原始单元格：col 可以是列名，也可以是「候选列名数组」（表头不统一时逐个别名找）。
 */
function pickRaw(raw, col) {
  const keys = Array.isArray(col) ? col : [col];
  for (const k of keys) {
    const v = raw?.[k];
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

/**
 * Build a recipient record from a raw row with industry parsing.
 * @param {Record<string, unknown>} raw
 * @param {object} cols - resolved column names { email, fullname, company, country, industry, group }
 */
export function rowToRecipient(raw, cols) {
  // 表里除固定字段外的列全部保留（对应 1&1 的「字段标识」：网址/职位/层级/客户类型…），
  // 模板里可用 {{原列名}} 引用，例如 {{网址}}、{{职位}}。
  const mapped = new Set();
  for (const v of Object.values(cols || {})) {
    for (const k of Array.isArray(v) ? v : [v]) if (k) mapped.add(k);
  }
  const extra = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (mapped.has(k)) continue;
    const s = String(v ?? '').trim();
    if (s) extra[k] = s;
  }
  return {
    email: normalizeEmail(pickRaw(raw, cols.email)),
    fullname: String(pickRaw(raw, cols.fullname) ?? '').trim(),
    company: String(pickRaw(raw, cols.company) ?? '').trim(),
    country: String(pickRaw(raw, cols.country) ?? '').trim(),
    industry: splitIndustries(pickRaw(raw, cols.industry)),
    // 1&1 导出的「地址簿」列：多个地址簿可以同表，导入时按它分成多本工作簿
    addressBook: String(pickRaw(raw, cols.addressBook) ?? '').trim(),
    // 工作簿内的分组（Excel 里的一列），用于「按工作簿 → 按分组」选择要发给谁
    group: String(pickRaw(raw, cols.group) ?? '').trim() || '未分组',
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

/**
 * Parse rows (array of objects from CSV/Excel) into recipient records.
 * auto-detects columns by common header names.
 * @param {Array<Record<string, unknown>>} rows
 * @param {object} opts - { columnMap?: Record<string,string> }
 * @returns {{ recipients: Array<Record<string,string>>, errors: string[] }}
 */
export function parseRecipients(rows, opts = {}) {
  const errors = [];
  const columnMap = opts.columnMap || {};
  const headerSet = new Set();
  for (const row of rows || []) {
    for (const k of Object.keys(row || {})) headerSet.add(k);
  }
  const findCol = (aliases, fallback) => {
    for (const alias of aliases) {
      if (columnMap[alias]) return columnMap[alias];
    }
    // 表头就是中文/自定义名时，直接按表头匹配（Excel 不会帮我们改名）
    for (const alias of aliases) {
      if (headerSet.has(alias)) return alias;
    }
    return fallback;
  };
  const cols = {
    email: findCol(['email', 'Email', 'E-mail', 'e-mail', '邮箱', '收件邮箱', '邮件地址', '电子邮箱'], 'email'),
    fullname: findCol(['fullname', 'FullName', 'name', 'Name', '姓名', '全名'], 'fullname'),
    company: findCol(['company', 'Company', '公司', '公司名'], 'company'),
    country: findCol(['country', 'Country', '国家', '国别', '国家/地区'], 'country'),
    industry: findCol(['industry', 'Industry', '领域', '行业', '领域/行业', '应用领域'], 'industry'),
    addressBook: findCol(['地址簿', '通讯录', '地址本', 'addressBook', 'addressbook', 'AddressBook', 'address_book'], '地址簿'),
    group: (() => {
      const aliases = ['group', 'Group', '分组', '组', '客户组', '组别', '分类', 'category', 'Category', '隶属组', '隶属分组', '所属组', '轮次'];
      const mapped = aliases.filter((a) => columnMap[a]).map((a) => columnMap[a]);
      const present = aliases.filter((a) => headerSet.has(a));
      const all = [...new Set([...mapped, ...present])];
      return all.length ? all : ['group'];
    })(),
  };

  const recipients = [];
  const seen = new Set();
  for (const raw of rows) {
    const emails = splitEmails(pickRaw(raw, cols.email));
    if (!emails.length) {
      errors.push(`行缺邮箱: ${JSON.stringify(raw).slice(0, 120)}`);
      continue;
    }
    for (const email of emails) {
      if (!isValidEmail(email)) {
        errors.push(`邮箱格式无效: ${email}`);
        continue;
      }
      const rec = { ...rowToRecipient(raw, cols), email };
      // 去重键是「邮箱 + 分组」：同一个人可以同时属于第1轮和第2轮（跟进波次），
      // 但同一分组内不重复。
      const key = `${email}||${rec.group}`;
      if (seen.has(key)) {
        errors.push(`重复邮箱已跳过: ${email}（${rec.group}）`);
        continue;
      }
      seen.add(key);
      recipients.push(rec);
    }
  }
  return { recipients, errors };
}

/**
 * Filter recipients whose industry field contains any of the given queries
 * (case-insensitive substring match on each industry value).
 * @param {Array<Record<string,string|string[]>>} recipients
 * @param {string|string[]} queries - one or more industry keywords
 * @returns {{ matched: Array<Record<string,string|string[]>>, unmatched: Array<Record<string,string|string[]>> }}
 */
export function filterByIndustry(recipients, queries) {
  const qs = (Array.isArray(queries) ? queries : [queries])
    .map((q) => String(q).trim().toLowerCase())
    .filter(Boolean);
  if (qs.length === 0) return { matched: recipients, unmatched: [] };
  const matched = [];
  const unmatched = [];
  for (const r of recipients) {
    const inds = Array.isArray(r.industry) ? r.industry : splitIndustries(r.industry);
    const hit = inds.some((ind) => qs.some((q) => ind.toLowerCase().includes(q) || q.includes(ind.toLowerCase())));
    if (hit) matched.push(r);
    else unmatched.push(r);
  }
  return { matched, unmatched };
}

/**
 * Filter out recipients that appear in the blacklist or sent-recipient store.
 * @param {Array<Record<string,string>>} recipients
 * @param {Set<string>} blacklist
 * @param {Set<string>} sentRecipients
 * @returns {{ keep: Array<Record<string,string>>, removedBlacklisted: string[], removedSent: string[] }}
 */
export function suppressRecipients(recipients, blacklist = new Set(), sentRecipients = new Set()) {
  const keep = [];
  const removedBlacklisted = [];
  const removedSent = [];
  for (const r of recipients) {
    const e = normalizeEmail(r.email);
    if (blacklist.has(e)) {
      removedBlacklisted.push(e);
    } else if (sentRecipients.has(e)) {
      removedSent.push(e);
    } else {
      keep.push(r);
    }
  }
  return { keep, removedBlacklisted, removedSent };
}

/**
 * Load blacklist from a simple text/CSV file (one email per line, or email column).
 * @returns {Promise<Set<string>>}
 */
export async function readBlacklist(filePath, fsModule = null) {
  const fs = fsModule || (await import('node:fs/promises'));
  const set = new Set();
  if (!filePath) return set;
  try {
    const text = await fs.readFile(filePath, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const e = normalizeEmail(line.split(/[,\t]/)[0]);
      if (isValidEmail(e)) set.add(e);
    }
  } catch {
    // file absent -> empty blacklist
  }
  return set;
}