/**
 * 收件人「分组」列解析：工作簿 → 分组 的选择基础。
 */
import assert from 'node:assert/strict';
import { parseRecipients, rowToRecipient } from '../lib/recipient-list.js';

// 1. 有「分组」列：按值归档，去空白
{
  const rows = [
    { email: 'a@x.com', 姓名: 'A', 公司: 'X', 国家: 'US', 分组: '农机' },
    { email: 'b@x.com', 姓名: 'B', 公司: 'X', 国家: 'US', 分组: ' 工程 ' },
    { email: 'c@x.com', 姓名: 'C', 公司: 'X', 国家: 'US', 分组: '' },
  ];
  const { recipients } = parseRecipients(rows, {});
  assert.equal(recipients.length, 3);
  assert.equal(recipients[0].group, '农机');
  assert.equal(recipients[1].group, '工程');
  assert.equal(recipients[2].group, '未分组');
  assert.equal(recipients[0].email, 'a@x.com');
}

// 2. 英文表头 group / Group 也认
{
  const { recipients } = parseRecipients([
    { email: 'd@x.com', group: 'OEM' },
    { email: 'e@x.com', Group: 'Dealer' },
  ], {});
  assert.deepEqual(recipients.map((r) => r.group), ['OEM', 'Dealer']);
}

// 3. 没有分组列：全部落在「未分组」
{
  const { recipients } = parseRecipients([{ email: 'f@x.com', name: 'F' }], {});
  assert.equal(recipients[0].group, '未分组');
}

// 4. 行级：分组值来自 columnMap 解析后的列名
{
  const r = rowToRecipient({ email: 'g@x.com', grp: 'VIP' }, { email: 'email', group: 'grp' });
  assert.equal(r.group, 'VIP');
  assert.equal(r.email, 'g@x.com');
}

// 5. 1&1 导出：一个格子里多个邮箱 → 拆成多条；「地址簿」列单独识别（不进分组）
{
  const rows = [
    { Email: 'a@x.com;b@y.com', 全名: '', 地址簿: '同事邮箱' },
    { Email: 'c@z.com', 全名: 'C', 地址簿: '同事邮箱' },
  ];
  const { recipients } = parseRecipients(rows, {});
  assert.deepEqual(recipients.map((r) => r.email).sort(), ['a@x.com', 'b@y.com', 'c@z.com']);
  assert.ok(recipients.every((r) => r.addressBook === '同事邮箱'), '地址簿列应被识别');
  assert.ok(recipients.every((r) => r.group === '未分组'), '没有被当成分组');
}

// 6. 地址簿列不应出现在 extra 里（它不是模板变量，是分本依据）
{
  const { recipients } = parseRecipients([{ email: 'h@x.com', 地址簿: 'B1', 职位: '采购' }], {});
  assert.equal(recipients[0].addressBook, 'B1');
  assert.equal((recipients[0].extra || {}).地址簿, undefined);
  assert.equal((recipients[0].extra || {}).职位, '采购');
}

console.log('recipient-groups: 6 组断言全部通过');
