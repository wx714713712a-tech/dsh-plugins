import assert from 'node:assert/strict';
import {
  groupNameOf, groupCounts, groupsOf, makeWorkbook, createGroup, deleteGroup, moveCopy, DEFAULT_GROUP,
} from '../lib/recipient-store.js';

let pass = 0;
const ok = (name, fn) => { fn(); pass += 1; console.log('  ✓ ' + name); };

const wb = (name, rows) => {
  const w = makeWorkbook(name);
  w.list = rows.map((r) => ({ email: r[0], fullname: '', company: '', country: '', group: r[1], extra: {} }));
  w.valid = w.list.length;
  w.total = w.list.length;
  w.groups = groupsOf(w);
  return w;
};

console.log('recipient-store：分组视图 / 新建删除 / 移动复制');

ok('分组名缺省落到未分组', () => {
  assert.equal(groupNameOf({}), DEFAULT_GROUP);
  assert.equal(groupNameOf({ group: '  ' }), DEFAULT_GROUP);
  assert.equal(groupNameOf({ group: '张瑚怡' }), '张瑚怡');
});

ok('分组计数按人数降序', () => {
  const list = [{ group: 'A' }, { group: 'A' }, { group: 'B' }];
  assert.deepEqual(groupCounts(list).map((g) => [g.name, g.count]), [['A', 2], ['B', 1]]);
});

ok('新建空分组出现在视图里，计数为 0', () => {
  const w = wb('同事邮箱', [['a@x.com', '张瑚怡']]);
  const r = createGroup(w, '同事同学');
  assert.equal(r.ok, true);
  const g = groupsOf(w).find((x) => x.name === '同事同学');
  assert.equal(g.count, 0);
  assert.equal(groupsOf(w).length, 2);
});

ok('重复建组、空名、默认组被拒绝', () => {
  const w = wb('w', [['a@x.com', 'A']]);
  assert.equal(createGroup(w, 'A').ok, false);
  assert.equal(createGroup(w, '  ').ok, false);
  assert.equal(createGroup(w, DEFAULT_GROUP).ok, false);
});

ok('删除分组默认把成员移到未分组', () => {
  const w = wb('w', [['a@x.com', '张瑚怡'], ['b@x.com', '张瑚怡'], ['c@x.com', '地址组']]);
  const r = deleteGroup(w, '张瑚怡', 'move');
  assert.equal(r.ok, true);
  assert.equal(r.members, 2);
  assert.equal(w.list.length, 3);
  assert.equal(w.list.filter((x) => x.group === DEFAULT_GROUP).length, 2);
  assert.equal(groupsOf(w).some((g) => g.name === '张瑚怡'), false);
});

ok('删除分组 delete 模式连人一起删', () => {
  const w = wb('w', [['a@x.com', '张瑚怡'], ['b@x.com', '地址组']]);
  const r = deleteGroup(w, '张瑚怡', 'delete');
  assert.equal(r.members, 1);
  assert.equal(w.list.length, 1);
  assert.equal(w.valid, 1);
});

ok('未分组不能删', () => {
  const w = wb('w', [['a@x.com', '']]);
  assert.equal(deleteGroup(w, DEFAULT_GROUP).ok, false);
});

ok('同本工作簿移动若干收件人', () => {
  const w = wb('w', [['a@x.com', 'A'], ['b@x.com', 'A'], ['c@x.com', 'B']]);
  const r = moveCopy(w, w, { toGroup: 'B', mode: 'move', emails: ['a@x.com'] });
  assert.equal(r.ok, true);
  assert.equal(r.handled, 1);
  assert.equal(w.list.find((x) => x.email === 'a@x.com').group, 'B');
});

ok('复制到组会跳过目标组已有的同一邮箱', () => {
  const w = wb('w', [['a@x.com', 'A'], ['b@x.com', 'B']]);
  const r = moveCopy(w, w, { toGroup: 'B', mode: 'copy', emails: ['a@x.com', 'b@x.com'] });
  assert.equal(r.handled, 1);
  assert.equal(r.skipped, 1);
  // a@ 在 A 组保留一份，另复制一份到 B 组；b@ 原本就在 B 组，被跳过
  assert.equal(w.list.filter((x) => x.email === 'a@x.com').length, 2);
  assert.equal(w.list.filter((x) => x.email === 'b@x.com').length, 1);
});

ok('跨工作簿整组移动并改名', () => {
  const src = wb('同事邮箱', [['a@x.com', '地址组'], ['b@x.com', '地址组'], ['c@x.com', '其他']]);
  const dst = makeWorkbook('新地址簿');
  const r = moveCopy(src, dst, { toGroup: '同事同学', mode: 'move', fromGroup: '地址组' });
  assert.equal(r.ok, true);
  assert.equal(r.handled, 2);
  assert.equal(src.list.length, 1);
  assert.equal(dst.list.length, 2);
  assert.equal(dst.list.every((x) => x.group === '同事同学'), true);
  assert.equal(groupsOf(src).some((g) => g.name === '地址组'), false);
  assert.equal(groupsOf(dst).find((g) => g.name === '同事同学').count, 2);
  assert.equal(src.valid, 1);
  assert.equal(dst.valid, 2);
});

ok('移到空目标组会把该组登记出来（0 人到有人的组）', () => {
  const src = wb('s', [['a@x.com', 'A']]);
  const dst = makeWorkbook('d');
  const r = moveCopy(src, dst, { toGroup: '全新组', mode: 'move', emails: ['a@x.com'] });
  assert.equal(r.ok, true);
  assert.equal(groupsOf(dst).find((g) => g.name === '全新组').count, 1);
});

ok('没有匹配的人、空目标组名会报错', () => {
  const w = wb('w', [['a@x.com', 'A']]);
  assert.equal(moveCopy(w, w, { toGroup: 'B', emails: ['nope@x.com'] }).ok, false);
  assert.equal(moveCopy(w, w, { toGroup: '', emails: ['a@x.com'] }).ok, false);
});

ok('makeWorkbook 结构完整', () => {
  const w = makeWorkbook('测试本');
  assert.equal(w.name, '测试本');
  assert.equal(w.valid, 0);
  assert.deepEqual(w.list, []);
  assert.equal(w.total, 0);
});

console.log(`\n${pass} 项通过`);
