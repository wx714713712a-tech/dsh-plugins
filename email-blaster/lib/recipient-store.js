// 收件人「工作簿 + 分组」的纯逻辑：不碰磁盘、不碰 DSH，方便单测。
// 工作簿结构：{ id, name, importedAt, total, valid, stats, groups, emptyGroups, list }
// 收件人结构：{ email, fullname, company, country, industry, group, extra }

export const DEFAULT_GROUP = '未分组';
export const MAX_GROUP_NAME = 40;
export const MAX_WORKBOOK_NAME = 80;

export const groupNameOf = (r) => String((r && (r.group || r['分组'] || '')) || '').trim() || DEFAULT_GROUP;

export const groupCounts = (list) => {
  const m = new Map();
  for (const r of list || []) {
    const g = groupNameOf(r);
    m.set(g, (m.get(g) || 0) + 1);
  }
  return Array.from(m.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name), 'zh'));
};

// 分组视图 = 名单里真实存在的组 + 手工新建的空组（0 人）
export const groupsOf = (w) => {
  const base = groupCounts((w && w.list) || []);
  const empty = Array.isArray(w && w.emptyGroups)
    ? w.emptyGroups.map((x) => String(x || '').trim()).filter(Boolean)
    : [];
  const seen = new Set(base.map((g) => g.name));
  const extra = empty.filter((n) => !seen.has(n)).map((name) => ({ name, count: 0 }));
  return base.concat(extra).sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name), 'zh'));
};

export const makeWorkbook = (name, { now = new Date() } = {}) => ({
  id: 'wb-' + now.getTime().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
  name: String(name || '').trim(),
  importedAt: now.toISOString(),
  total: 0,
  valid: 0,
  stats: { total: 0, valid: 0, invalid: 0, duplicate: 0, blacklisted: 0, sent: 0 },
  groups: [],
  emptyGroups: [],
  list: [],
});

export const createGroup = (wb, name) => {
  const g = String(name || '').trim();
  if (!g) return { ok: false, error: '分组名不能为空' };
  if (g.length > MAX_GROUP_NAME) return { ok: false, error: `组名太长（最多 ${MAX_GROUP_NAME} 个字符）` };
  if (g === DEFAULT_GROUP) return { ok: false, error: `「${DEFAULT_GROUP}」是默认分组，不用新建` };
  if (groupsOf(wb).some((x) => x.name === g)) return { ok: false, error: `分组「${g}」已经存在` };
  wb.emptyGroups = (Array.isArray(wb.emptyGroups) ? wb.emptyGroups : []).concat([g]);
  wb.groups = groupsOf(wb);
  return { ok: true, name: g };
};

export const deleteGroup = (wb, name, mode = 'move') => {
  const g = String(name || '').trim();
  if (!g) return { ok: false, error: '要删除的分组为空' };
  if (g === DEFAULT_GROUP) return { ok: false, error: `「${DEFAULT_GROUP}」是默认分组，不能删除（可以把成员移到别的组）` };
  const members = (wb.list || []).filter((r) => groupNameOf(r) === g);
  if (mode === 'delete') {
    wb.list = (wb.list || []).filter((r) => groupNameOf(r) !== g);
  } else {
    for (const r of members) r.group = DEFAULT_GROUP;
  }
  wb.emptyGroups = (Array.isArray(wb.emptyGroups) ? wb.emptyGroups : []).filter((x) => x !== g);
  refreshCounts(wb);
  return { ok: true, members: members.length, mode };
};

export const refreshCounts = (wb) => {
  wb.list = wb.list || [];
  wb.valid = wb.list.length;
  wb.total = wb.list.length;
  wb.stats = { ...(wb.stats || {}), total: wb.total, valid: wb.valid };
  wb.groups = groupsOf(wb);
  return wb;
};

const ensureGroup = (wb, name) => {
  const exists = (wb.list || []).some((r) => groupNameOf(r) === name)
    || (Array.isArray(wb.emptyGroups) && wb.emptyGroups.indexOf(name) >= 0);
  if (!exists) wb.emptyGroups = (Array.isArray(wb.emptyGroups) ? wb.emptyGroups : []).concat([name]);
};

// 把 src 里的一组人移走/复制走：either emails 列表，or 整个 fromGroup
export const moveCopy = (src, dst, { toGroup, mode = 'move', emails = [], fromGroup = '' } = {}) => {
  const target = String(toGroup || '').trim();
  if (!target) return { ok: false, error: '请先选目标分组' };
  if (target.length > MAX_GROUP_NAME) return { ok: false, error: `组名太长（最多 ${MAX_GROUP_NAME} 个字符）` };
  const wanted = (Array.isArray(emails) ? emails : []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean);
  let items = [];
  if (wanted.length) {
    const set = new Set(wanted);
    items = (src.list || []).filter((r) => set.has(String(r.email || '').trim().toLowerCase()));
  } else if (fromGroup) {
    items = (src.list || []).filter((r) => groupNameOf(r) === String(fromGroup).trim());
  }
  if (!items.length) return { ok: false, error: '没有匹配到要移动/复制的收件人' };
  ensureGroup(dst, target);
  let handled = 0;
  let skipped = 0;
  if (mode === 'move') {
    if (dst.id === src.id) {
      for (const r of items) { r.group = target; handled += 1; }
    } else {
      const gone = new Set(items);
      src.list = (src.list || []).filter((r) => !gone.has(r));
      for (const r of items) { r.group = target; dst.list.push(r); handled += 1; }
    }
  } else {
    const have = new Set((dst.list || []).map((r) => String(r.email || '').trim().toLowerCase() + '\u0000' + groupNameOf(r)));
    for (const r of items) {
      const k = String(r.email || '').trim().toLowerCase() + '\u0000' + target;
      if (have.has(k)) { skipped += 1; continue; }
      dst.list.push({ ...r, group: target });
      have.add(k);
      handled += 1;
    }
  }
  if (dst.id === src.id) refreshCounts(src);
  else { refreshCounts(src); refreshCounts(dst); }
  return { ok: true, handled, skipped, toGroup: target };
};
