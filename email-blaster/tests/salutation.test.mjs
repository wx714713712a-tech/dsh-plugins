import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillVariables, SALUTATION_FALLBACK, assembleEmail } from '../lib/macro-engine.js';

test('姓名变量为空 → Sir or Madam', () => {
  assert.equal(fillVariables('Dear {{name}},', {}), 'Dear Sir or Madam,');
  assert.equal(fillVariables('Dear {{fullname}},', { fullname: '   ' }), 'Dear Sir or Madam,');
});

test('姓名有值原样使用', () => {
  assert.equal(fillVariables('Dear {{name}},', { name: 'Wojciech' }), 'Dear Wojciech,');
});

test('其他变量为空仍是空（不误伤）', () => {
  assert.equal(fillVariables('Company: {{company}}|', {}), 'Company: |');
  assert.equal(fillVariables('{{网址}}', { 网址: '' }), '');
});

test('assembleEmail 里空姓名也不会发出 Dear ,', () => {
  const out = assembleEmail({}, { email: 'a@b.com' }, {
    subjectTemplate: 'Hi',
    bodyTemplate: '<p>Dear {{name}},</p><p>body</p>',
    slotPool: {},
    namedMacros: {},
  });
  assert.ok(!/Dear\s*,/.test(out.html), out.html);
  assert.match(out.html, /Dear Sir or Madam,/);
});

test('SALUTATION_FALLBACK 常量稳定', () => {
  assert.equal(SALUTATION_FALLBACK, 'Sir or Madam');
});
