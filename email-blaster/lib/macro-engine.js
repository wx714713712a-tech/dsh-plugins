/**
 * email-blaster macro engine (S2).
 *
 * Pure Node module: random combination with SameInOneMail consistency,
 * variable substitution, and full HTML assembly with signature.
 * Excel parsing lives in excel-import.js (Python openpyxl bridge).
 */

export const DEFAULT_SLOTS = ['title', 'opening', 'line1', 'line2', 'line3', 'line4', 'closing'];

/** Select one random item from a list, honoring SameInOneMail. */
function pick(list, rng) {
  if (!Array.isArray(list) || list.length === 0) return '';
  return list[Math.floor(rng() * list.length)];
}

/**
 * Build one email's macro selection.
 * @param {Record<string, string[]>} slotPool - e.g. { title:[...50], opening:[...50], ... }
 * @param {() => number} rng - random 0..1 function (injectable for tests)
 * @returns {Record<string,string>} slot -> chosen text
 */
export function composeMacros(slotPool, rng = Math.random) {
  const chosen = {};
  for (const slot of DEFAULT_SLOTS) {
    const list = slotPool[slot];
    if (Array.isArray(list) && list.length > 0) chosen[slot] = pick(list, rng);
  }
  return chosen;
}

/** VARIABLES: resolves {{name}} / {{网址}} / {{职位}}... with the recipient row.
 *  Unknown/empty placeholders render as '' (never leak literal {{...}} into a sent mail);
 *  use varKeysOf() to warn in the editor before sending. */
export const VAR_RE = /\{\{\s*([A-Za-z0-9_\-\u4e00-\u9fa5]{1,32})\s*\}\}/g;

export const SALUTATION_FALLBACK = 'Sir or Madam';
const SALUTATION_KEYS = new Set(['name', 'fullname', 'Name', 'FullName', 'FULL_NAME', 'contact', 'Contact']);

export function fillVariables(text, vars = {}) {
  if (!text) return text;
  return String(text).replace(VAR_RE, (raw, key) => {
    const v = vars[key];
    const empty = v === undefined || v === null || String(v).trim() === '';
    // 姓名类变量为空时兜底成「Sir or Madam」，避免发出 "Dear ,"
    if (empty) return SALUTATION_KEYS.has(key) ? SALUTATION_FALLBACK : '';
    return String(v);
  });
}

/** 模板里引用了哪些 {{变量}}（去重，按出现顺序）。 */
export function varKeysOf(text) {
  const out = [];
  const seen = new Set();
  if (!text) return out;
  String(text).replace(VAR_RE, (raw, key) => {
    if (!seen.has(key)) { seen.add(key); out.push(key); }
    return raw;
  });
  return out;
}

/** Strip HTML tags (for plain-text part) while keeping line breaks. */
export function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Replace %Slot% macro tags (percent-delimited) with chosen macro text. */
export function applyMacroTags(text, macros) {
  if (!text) return text;
  const macroTags = {
    '%Title%': macros.title,
    '%Opening%': macros.opening,
    '%Line1%': macros.line1,
    '%Line2%': macros.line2,
    '%Line3%': macros.line3,
    '%Line4%': macros.line4,
    '%Closing%': macros.closing,
  };
  let out = String(text);
  for (const [tag, val] of Object.entries(macroTags)) {
    if (val !== undefined) out = out.split(tag).join(String(val));
  }
  return out;
}

/**
 * 命名宏拾取器（1&1 风格）：同一封邮件里，同一宏被引用多次时返回同一句
 * （用户要求「不需要多次引用」，但保持一致性更安全）。
 * @param {Record<string,string[]>} namedMacros - id -> rows
 * @param {() => number} rng
 * @returns {(id: string) => string|undefined}
 */
export function makeNamedPicker(namedMacros, rng = Math.random) {
  const cache = new Map();
  return (id) => {
    if (cache.has(id)) return cache.get(id);
    const list = namedMacros && namedMacros[id];
    const val = Array.isArray(list) && list.length ? String(list[Math.floor(rng() * list.length)]) : undefined;
    cache.set(id, val);
    return val;
  };
}

/**
 * 替换 %宏标识% 形式的命名宏。只替换宏库里真实存在的标识，
 * 所以正文里的 "50%" 之类不会被误伤。
 * @param {string} text
 * @param {(id: string) => string|undefined} picker
 */
export function applyNamedMacros(text, picker) {
  if (!text || typeof picker !== 'function') return text;
  return String(text).replace(/%([A-Za-z0-9_\-\u4e00-\u9fa5]{1,64})%/g, (raw, id) => {
    const val = picker(id);
    return val === undefined ? raw : val;
  });
}

/**
 * Assemble the final email.
 * @param {Record<string,string>} macros - slot -> chosen text
 * @param {Record<string,string>} vars - recipient variables (name/company/country...)
 * @param {object} options - { subjectTemplate, bodyTemplate, signatureHtml, signatureText,
 *                             namedMacros, namedPicker, rng }
 * @returns {{ subject: string, html: string, text: string }}
 */
export function assembleEmail(macros, vars, options) {
  const safeVars = { ...vars, ...macros }; // macros override generic vars
  const picker = options.namedPicker
    || (options.namedMacros ? makeNamedPicker(options.namedMacros, options.rng || Math.random) : null);
  const named = (text) => (picker ? applyNamedMacros(text, picker) : text);

  const subject = fillVariables(named(applyMacroTags(options.subjectTemplate || '', macros)), safeVars);

  // Body: macro placeholders like %Title% / %Opening% / %Line1% ... plus %自定义宏% and {{vars}}
  let body = options.bodyTemplate || '';
  body = applyMacroTags(body, macros);
  body = named(body);
  body = fillVariables(body, safeVars);

  const html = [body, options.signatureHtml || ''].filter(Boolean).join('\n');
  const text = [htmlToText(body), options.signatureText || ''].filter(Boolean).join('\n\n');
  return { subject, html, text };
}

/**
 * Validate a slotPool loaded from Excel.
 * @returns {{ ok: boolean, errors: string[], slotCounts: Record<string,number> }}
 */
export function validateSlotPool(slotPool) {
  const errors = [];
  const slotCounts = {};
  for (const slot of DEFAULT_SLOTS) {
    const list = slotPool[slot];
    if (!Array.isArray(list) || list.length === 0) {
      errors.push(`宏槽 "${slot}" 为空（需要至少 1 条）`);
      slotCounts[slot] = 0;
    } else {
      slotCounts[slot] = list.length;
    }
  }
  return { ok: errors.length === 0, errors, slotCounts };
}