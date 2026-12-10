/**
 * email-blaster SMTP send bridge (S4/S5).
 * Sends one email via Tencent SES SMTP using the Python smtplib bridge
 * (the channel proven in etl-cold-email: SMTP_SSL:465).
 */
import { runPython } from './excel-import.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BRIDGE_SCRIPT = join(__dirname, '..', 'scripts', 'smtp_send.py');

/**
 * Send one email.
 * @param {object} cfg - { host, port, user, password, replyTo, to, subject, html, text }
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
export async function sendEmail(cfg) {
  const result = await runPython(BRIDGE_SCRIPT, [JSON.stringify(cfg)]);
  return result;
}

/** Build the SMTP config for one configured account at send time. */
export function buildSmtpConfig(account, password, message, replyTo, listUnsubscribe) {
  return {
    host: account.smtpHost || (account.zone === 'hk' ? 'smtp.qcloudmail.com' : 'gz-smtp.qcloudmail.com'),
    port: account.smtpPort || 465,
    user: account.email,
    password,
    replyTo: replyTo || '',
    listUnsubscribe: listUnsubscribe || '',
    to: message.to,
    subject: message.subject,
    html: message.html,
    text: message.text,
  };
}