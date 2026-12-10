/**
 * 退信 / 退订分类回归测试
 * 运行：node tests/bounce-recycler.test.mjs
 */
import assert from 'node:assert/strict';
import { parseEml, classifyMessage } from '../lib/bounce-recycler.js';

const own = ['sale11@xjetl.com'];
const classify = (raw) => classifyMessage(parseEml(raw), { ownAddresses: own });

let pass = 0;
const fails = [];
function check(name, fn) {
  try {
    fn();
    pass += 1;
    console.log(`  ok   ${name}`);
  } catch (err) {
    fails.push(name);
    console.log(`  FAIL ${name}: ${err.message}`);
  }
}

// 1. SES 硬退信，带 Final-Recipient
check('硬退信 / Final-Recipient', () => {
  const raw = [
    'From: "Amazon SES" <no-reply@amazonses.com>',
    'To: sale11@xjetl.com',
    'Subject: Undelivered Mail Returned to Sender',
    'Content-Type: message/delivery-status',
    '',
    'Reporting-MTA: dns; a8-1.smtp-out.amazonses.com',
    'Final-Recipient: rfc822; nobody@example.com',
    'Action: failed',
    'Status: 5.1.1',
  ].join('\n');
  const c = classify(raw);
  assert.equal(c.kind, 'bounce');
  assert.equal(c.hard, true);
  assert.deepEqual(c.addresses, ['nobody@example.com']);
});

// 2. SES 硬退信，只有正文行内写法 <addr>: host ... said: 550
check('硬退信 / 正文行内地址', () => {
  const raw = [
    'From: "Amazon SES" <no-reply@amazonses.com>',
    'Subject: Undelivered Mail Returned to Sender',
    '',
    '<bounce-test@example.com>: host mx.example.com said: 550 5.1.1 Recipient address rejected: User unknown',
  ].join('\n');
  const c = classify(raw);
  assert.equal(c.kind, 'bounce');
  assert.equal(c.hard, true);
  assert.deepEqual(c.addresses, ['bounce-test@example.com']);
});

// 3. X-Failed-Recipients（Gmail 风格）
check('硬退信 / X-Failed-Recipients', () => {
  const raw = [
    'From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
    'Subject: Delivery Status Notification (Failure)',
    'X-Failed-Recipients: dead@corp.com',
    '',
    'Address not found. Your message was not delivered because the address could not be found.',
    '550 5.1.1',
  ].join('\n');
  const c = classify(raw);
  assert.equal(c.hard, true);
  assert.deepEqual(c.addresses, ['dead@corp.com']);
});

// 4. 软退信：邮箱满 / 452
check('软退信 / 452 mailbox full', () => {
  const raw = [
    'From: MAILER-DAEMON@domain.com',
    'Subject: Delivery Status Notification',
    '',
    'other@domain.com: host mx.domain.com said: 452 4.2.2 Mailbox full, try again later',
  ].join('\n');
  const c = classify(raw);
  assert.equal(c.kind, 'bounce');
  assert.equal(c.hard, false);
  assert.equal(c.soft, true);
  assert.deepEqual(c.addresses, ['other@domain.com']);
});

// 5. 退订：真人回复原信
check('退订 / 回复 remove me', () => {
  const raw = [
    'From: John Buyer <john@buyer.com>',
    'Subject: Re: Hydraulic filter inquiry',
    '',
    'Please remove me from your list. Thanks.',
  ].join('\n');
  const c = classify(raw);
  assert.equal(c.kind, 'unsubscribe');
  assert.deepEqual(c.addresses, ['john@buyer.com']);
});

// 6. 普通询盘回复，不能被误判
check('普通回复 / 不误判', () => {
  const raw = [
    'From: John Buyer <john@buyer.com>',
    'Subject: Re: Hydraulic filter inquiry',
    '',
    'Thanks, please send the price list for SK200-8.',
  ].join('\n');
  const c = classify(raw);
  assert.equal(c.kind, 'none');
  assert.deepEqual(c.addresses, []);
});

// 7. multipart + base64 嵌套 DSN
check('multipart + base64 DSN', () => {
  const dsn = ['Final-Recipient: rfc822; dead@corp.com', 'Status: 5.1.1', 'Diagnostic-Code: smtp; 550 user unknown'].join('\r\n');
  const raw = [
    'From: MAILER-DAEMON@corp.com',
    'Subject: Undelivered Mail Returned',
    'MIME-Version: 1.0',
    'Content-Type: multipart/report; boundary="B1"',
    '',
    '--B1',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Delivery failed.',
    '--B1',
    'Content-Type: message/delivery-status',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(dsn).toString('base64'),
    '--B1--',
    '',
  ].join('\n');
  const c = classify(raw);
  assert.equal(c.kind, 'bounce');
  assert.equal(c.hard, true);
  assert.deepEqual(c.addresses, ['dead@corp.com']);
});

// 8. 中文退信 + quoted-printable + RFC2047 主题
check('中文 QP 退信', () => {
  const bodyText = '该收件人不存在：nobody2@corp.cn';
  const qp = Buffer.from(bodyText, 'utf8')
    .toString('latin1')
    .replace(/[^\x00-\x7F]/g, (ch) => '=' + Buffer.from(ch, 'latin1').toString('hex').toUpperCase());
  const raw = [
    'From: MAILER-DAEMON@qq.com',
    'Subject: =?utf-8?B?' + Buffer.from('退信通知', 'utf8').toString('base64') + '?=',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    qp,
  ].join('\n');
  const c = classify(raw);
  assert.equal(c.kind, 'bounce');
  assert.equal(c.hard, true);
  assert.deepEqual(c.addresses, ['nobody2@corp.cn']);
});

console.log(`\n${fails.length ? 'FAILED' : 'PASS'}  ${pass} passed, ${fails.length} failed`);
if (fails.length) process.exitCode = 1;
