/**
 * 「当前筛选」视图：把收件名单页正在看的筛选条件，翻译成邮件编辑页能显示和复用的一份说明。
 *
 * 目的：用户在收件名单页筛出 92 个人，切到邮件编辑页就应当默认发这 92 个人，
 * 不需要任何「设为本次收件人」的额外动作。
 *
 * 这里只做纯计算（不读盘、不依赖运行时），方便单测。
 */

/** 把 filters 对象（{字段标识: [值, ...]}）压成一句给人看的话 */
export function filterText(filters, nameOf) {
  const pick = (key) => (typeof nameOf === 'function' ? nameOf(key) : key);
  const parts = [];
  for (const [key, values] of Object.entries(filters || {})) {
    const list = (Array.isArray(values) ? values : [values]).map((v) => String(v)).filter(Boolean);
    if (!list.length) continue;
    parts.push(`${pick(key)}=${list.join('、')}`);
  }
  return parts.join(' + ');
}

/** 视图标题：工作簿 / 分组 / 字段条件 */
export function viewLabel({ workbookName, group, filters, nameOf } = {}) {
  const bits = [];
  if (workbookName) bits.push(String(workbookName));
  if (group) bits.push('分组 ' + group);
  const ft = filterText(filters, nameOf);
  if (ft) bits.push(ft);
  return bits.join(' / ');
}

/** 有了筛选条件吗（用来决定编辑页默认选「当前筛选」还是整本工作簿） */
export function hasFilter(filters) {
  return Object.values(filters || {}).some((v) => (Array.isArray(v) ? v.length : Boolean(v)));
}

/** 下拉框里那一项的文字 */
export function viewOptionText(view = {}) {
  const n = Number(view.count) || 0;
  const label = view.label || view.workbookName || '当前筛选';
  return `当前筛选：${label}（${n} 人）`;
}
