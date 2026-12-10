/**
 * 宏库（1&1 风格）+ 命名宏替换 回归测试
 * 运行：node tests/macro-library.test.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeMacro, validateMacros, loadLibrary, saveLibrary, upsert, removeMacro, addRows, reorder, activeMacroMap } from '../lib/macro-library.js';
import { applyNamedMacros, makeNamedPicker, assembleEmail } from '../lib/macro-engine.js';

let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('  ok  ', name); };
const dir = mkdtempSync(join(tmpdir(), 'eb-macros-'));
const file = join(dir, 'macros.json');

console.log('\n宏库（命名宏）');

t('标识校验：中文/字母/数字/连字符可用，空格与斜杠不行', () => {
  assert.equal(validateMacros([normalizeMacro({ id: '26Bauma3-1', rows: ['a'] })]).ok, true);
  assert.equal(validateMacros([normalizeMacro({ id: '春节问候', rows: ['a'] })]).ok, true);
  assert.equal(validateMacros([normalizeMacro({ id: 'bad id', rows: ['a'] })]).ok, false);
  assert.equal(validateMacros([normalizeMacro({ id: 'a/b', rows: ['a'] })]).ok, false);
});
t('标识重复、内容为空都会被拦', () => {
  const r = validateMacros([normalizeMacro({ id: 'x', rows: ['a'] }), normalizeMacro({ id: 'x', rows: ['b'] }), normalizeMacro({ id: 'y', rows: [] })]);
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 2);
});
t('upsert 新增后按 order 排序，重复句给提示', () => {
  const lib = { version: 1, macros: [] };
  upsert(lib, { id: 'b', rows: ['1', '2', '2'] });
  upsert(lib, { id: 'a', rows: ['x'] });
  assert.deepEqual(lib.macros.map((m) => m.id), ['b', 'a']);
  assert.equal(validateMacros(lib.macros).warnings.length, 1);
});
t('addRows 自动去重；delete 生效', () => {
  const lib = { version: 1, macros: [] };
  upsert(lib, { id: 'm', rows: ['a', 'b'] });
  const r = addRows(lib, 'm', ['b', 'c', ' c ', '']);
  assert.equal(r.added, 1);
  assert.equal(r.total, 3);
  assert.equal(removeMacro(lib, 'm'), true);
  assert.equal(lib.macros.length, 0);
});
t('reorder 按传入顺序写 order', () => {
  const lib = { version: 1, macros: [] };
  upsert(lib, { id: 'a', rows: ['1'] });
  upsert(lib, { id: 'b', rows: ['1'] });
  reorder(lib, ['b', 'a']);
  assert.deepEqual(lib.macros.map((m) => m.id), ['b', 'a']);
});
t('落盘后可读回，隐藏宏不进发送映射', () => {
  const lib = { version: 1, macros: [] };
  upsert(lib, { id: 'on', rows: ['1', '2'] });
  upsert(lib, { id: 'off', rows: ['3'], hidden: true });
  saveLibrary(file, lib);
  const back = loadLibrary(file);
  assert.equal(back.macros.length, 2);
  const map = activeMacroMap(back);
  assert.deepEqual(Object.keys(map), ['on']);
});
t('缺文件/坏文件时返回空库，不抛错', () => {
  assert.deepEqual(loadLibrary(join(dir, 'nope.json')).macros, []);
});

console.log('\n命名宏替换');

t('%标识% 只替换库里存在的宏，未知占位符和百分号原样保留', () => {
  const pick = makeNamedPicker({ '26Bauma3-1': ['第一句'] });
  assert.equal(applyNamedMacros('开头 %26Bauma3-1% 结尾', pick), '开头 第一句 结尾');
  assert.equal(applyNamedMacros('50% discount, 20% off', pick), '50% discount, 20% off');
  assert.equal(applyNamedMacros('未知 %NoSuchMacro% 保留', pick), '未知 %NoSuchMacro% 保留');
});
t('同一封邮件里同一宏多次出现，取同一句', () => {
  const pick = makeNamedPicker({ m: ['A', 'B', 'C'] });
  const first = pick('m');
  assert.equal(pick('m'), first);
  assert.equal(applyNamedMacros('%m%-%m%', pick).split('-')[0], applyNamedMacros('%m%-%m%', pick).split('-')[1]);
});
t('assembleEmail 同时处理 7 槽与命名宏', () => {
  const out = assembleEmail(
    { title: '标题A', opening: '开场B' },
    { fullname: 'Tom', company: 'ACME' },
    {
      subjectTemplate: '%Title% for {{company}}',
      bodyTemplate: 'Hi {{fullname}},\n%Opening%\n%26Bauma3-1%\nBest regards,',
      namedMacros: { '26Bauma3-1': ['展会见'] },
    },
  );
  assert.equal(out.subject, '标题A for ACME');
  assert.ok(out.text.includes('开场B'));
  assert.ok(out.text.includes('展会见'));
  assert.ok(!out.text.includes('%26Bauma3-1%'));
});
t('没有命名宏时行为不变', () => {
  const out = assembleEmail({ title: 'T' }, { fullname: 'X' }, { subjectTemplate: '%Title%', bodyTemplate: 'Hi {{fullname}}' });
  assert.equal(out.subject, 'T');
  assert.ok(out.text.includes('Hi X'));
});

rmSync(dir, { recursive: true, force: true });
console.log(`\nPASS  ${pass} passed, 0 failed`);
