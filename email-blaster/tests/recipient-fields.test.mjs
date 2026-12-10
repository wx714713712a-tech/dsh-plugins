import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALIAS_KEYS, isAliasHeader, defaultFields, normalizeFields, validateFields, fieldLookup, remapRecipientFields, saveFields, loadFields } from '../lib/recipient-fields.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('默认字段表：11 个，含 email 固定字段，校验通过', () => {
  const f = defaultFields();
  assert.equal(f.length, 11);
  assert.equal(f[0].key, 'email');
  assert.equal(f[0].builtin, 'email');
  assert.deepEqual(validateFields(f), { ok: true, errors: [] });
});

test('校验：标识格式/重复/缺邮箱都会被拦', () => {
  const bad = [
    { name: '邮箱', key: 'email', builtin: 'email' },
    { name: '网址', key: 'home page' },
    { name: 'dup', key: 'HomePage' },
    { name: 'dup2', key: 'homepage' },
  ];
  const r = validateFields(bad);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('字母开头')));
  assert.ok(r.errors.some((e) => e.includes('重复')));

  const noMail = validateFields(normalizeFields([{ name: '全名', key: 'Name' }]));
  assert.equal(noMail.ok, false);
  assert.ok(noMail.errors.some((e) => e.includes('邮箱')));
});

test('字段查找：字段名和标识都能命中', () => {
  const lookup = fieldLookup(defaultFields());
  assert.equal(lookup.get('网址').key, 'HomePage');
  assert.equal(lookup.get('homepage').key, 'HomePage');
  assert.equal(lookup.get('联系人职位').key, 'Other4');
});

test('导入重映射：中文列名 → 字段标识，未命中的列保留原样', () => {
  const rec = {
    email: 'a@b.com',
    fullname: '',
    group: '未分组',
    extra: { 网址: 'https://x.com', 联系人职位: '采购经理', 层级: '关键人', 备注: '老客户', 全名: '张三' },
  };
  const out = remapRecipientFields(rec, defaultFields());
  assert.equal(out.extra.HomePage, 'https://x.com');
  assert.equal(out.extra.Other4, '采购经理');
  assert.equal(out.extra.Other5, '关键人');
  assert.equal(out.extra.备注, '老客户');
  assert.equal(out.extra.网址, undefined);
  assert.equal(out.fullname, '张三', '命中固定字段「全名」应写回 fullname');
});

test('落盘往返', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eb-fields-'));
  const file = join(dir, 'fields.json');
  try {
    const fields = defaultFields().slice(0, 3);
    saveFields(file, fields);
    const back = loadFields(file);
    assert.equal(back.length, 3);
    assert.deepEqual(back.map((f) => f.key), fields.map((f) => f.key));
    rmSync(file);
    assert.equal(loadFields(file).length, 11, '文件不在时回落默认值');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


// ---- 别名映射：域名→HomePage（补 https://）、是否关键人→Other5、联系人→FullName
test('域名自动补 https:// 并映射到 HomePage', () => {
  const out = remapRecipientFields({ email: 'a@b.com', extra: { '域名': 'acme-corp.com' } }, defaultFields());
  assert.equal(out.extra.HomePage, 'https://acme-corp.com');
  assert.equal(out.extra['域名'], undefined);
});
test('已是完整网址不重复加协议', () => {
  const out = remapRecipientFields({ email: 'a@b.com', extra: { '网址': 'https://x.com/p' } }, defaultFields());
  assert.equal(out.extra.HomePage, 'https://x.com/p');
});
test('是否关键人 → Other5，联系人 → FullName', () => {
  const out = remapRecipientFields({ email: 'a@b.com', extra: { '是否关键人': '是', '联系人': 'Wojciech' } }, defaultFields());
  assert.equal(out.extra.Other5, '是');
  assert.equal(out.fullname, 'Wojciech'); // FullName 是固定字段，落到 fullname 属性
  assert.equal(out.extra['是否关键人'], undefined);
});
test('isAliasHeader 识别别名', () => {
  assert.equal(isAliasHeader('域名'), true);
  assert.equal(isAliasHeader('不存在的列'), false);
});
