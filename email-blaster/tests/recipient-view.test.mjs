import assert from 'node:assert/strict';
import { filterText, viewLabel, hasFilter, viewOptionText } from '../lib/recipient-view.js';

let pass = 0;
const ok = (name, fn) => { fn(); pass += 1; console.log('  ✓ ' + name); };

const nameOf = (k) => ({ Country: '国别', 'Business-Type': '客户类型', Group: '分组' }[k] || k);

console.log('recipient-view：「当前筛选」标题 / 下拉项文字');

ok('空筛选 → 空串', () => {
  assert.equal(filterText({}), '');
  assert.equal(filterText(null), '');
});

ok('单字段多值用顿号', () => {
  assert.equal(filterText({ 'Business-Type': ['经销商', '维修商'] }, nameOf), '客户类型=经销商、维修商');
});

ok('多字段用 + 连接（字段之间是「且」）', () => {
  assert.equal(filterText({ Country: ['秘鲁'], 'Business-Type': ['经销商'] }, nameOf), '国别=秘鲁 + 客户类型=经销商');
});

ok('忽略空数组与空值', () => {
  assert.equal(filterText({ Country: [], 'Business-Type': [''] }, nameOf), '');
});

ok('没有 nameOf 时回落到字段标识', () => {
  assert.equal(filterText({ Country: ['秘鲁'] }), 'Country=秘鲁');
});

ok('视图标题：工作簿 / 分组 / 条件', () => {
  assert.equal(
    viewLabel({ workbookName: '吕建武客户', group: '第 1 轮', filters: { 'Business-Type': ['经销商'] }, nameOf }),
    '吕建武客户 / 分组 第 1 轮 / 客户类型=经销商',
  );
});

ok('视图标题：只有工作簿', () => {
  assert.equal(viewLabel({ workbookName: '同事邮箱' }), '同事邮箱');
});

ok('hasFilter 判断是否真的筛过', () => {
  assert.equal(hasFilter({}), false);
  assert.equal(hasFilter({ Country: [] }), false);
  assert.equal(hasFilter({ Country: ['秘鲁'] }), true);
});

ok('下拉项文字带人数', () => {
  assert.equal(
    viewOptionText({ label: '吕建武客户 / 分组 第 1 轮 / 客户类型=经销商', count: 92 }),
    '当前筛选：吕建武客户 / 分组 第 1 轮 / 客户类型=经销商（92 人）',
  );
});

ok('下拉项文字缺 label 时有兜底', () => {
  assert.equal(viewOptionText({ workbookName: '同事邮箱', count: 3 }), '当前筛选：同事邮箱（3 人）');
  assert.equal(viewOptionText({}), '当前筛选：当前筛选（0 人）');
});

console.log(`\n${pass} 项通过`);
