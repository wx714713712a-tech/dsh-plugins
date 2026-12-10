/**
 * email-blaster SMTP account management (S4).
 *
 * SMTP passwords live in the DSH credential vault (ctx.credentials),
 * addressed by credentialKey('email-blaster', 'smtp-<email>').
 * Config holds non-secret account metadata only (email/zone/dailyLimit).
 */

/**
 * Build the credential key `<owner>/<id>` (lowercase-hyphenated segments),
 * the same shape @deepseek-ai/dsh-credentials would brand.
 * Avoids importing the package, which is only resolvable inside app.asar.
 */
export function smtpCredentialKey(email) {
  const normalized = String(email)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `email-blaster/smtp-${normalized}`;
}

/** SMTP host per zone (Tencent SES China). */
export function smtpHostForZone(zone) {
  return zone === 'hk' ? 'smtp.qcloudmail.com' : 'gz-smtp.qcloudmail.com';
}

export const SMTP_PORT = 465;

/**
 * Save (or update) the SMTP password for a sender email.
 * @returns {Promise<boolean>} true when saved
 */
export async function saveSmtpPassword(ctx, email, password) {
  const key = smtpCredentialKey(email);
  let changed = false;
  await ctx.credentials.modifyRecord(key, async (record) => {
    const next = { kind: 'grant', payload: { smtpPassword: String(password) } };
    changed = JSON.stringify(record?.payload) !== JSON.stringify(next.payload);
    return next;
  });
  return changed;
}

/** Check whether a password exists for a sender email. */
export async function hasSmtpPassword(ctx, email) {
  const key = smtpCredentialKey(email);
  const rec = await ctx.credentials.readRecord(key);
  return Boolean(rec?.payload?.smtpPassword);
}

/** Read the SMTP password for a sender email (used only at send time). */
export async function readSmtpPassword(ctx, email) {
  const key = smtpCredentialKey(email);
  const rec = await ctx.credentials.readRecord(key);
  return rec?.payload?.smtpPassword || null;
}

/** Remove the SMTP password for a sender email. */
export async function deleteSmtpPassword(ctx, email) {
  const key = smtpCredentialKey(email);
  await ctx.credentials.deleteRecord(key);
}

/** Count how many configured accounts have a stored password. */
export async function countConfiguredPasswords(ctx, accounts) {
  let count = 0;
  for (const a of accounts || []) {
    if (await hasSmtpPassword(ctx, a.email)) count += 1;
  }
  return count;
}

// --- 收信邮箱（IMAP）凭据：用于退信/退订自动回收，与发信密码分开存放 ---

export function imapCredentialKey(user) {
  const normalized = String(user)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `email-blaster/imap-${normalized}`;
}

/** Save (or update) the IMAP password for a mailbox user. */
export async function saveImapPassword(ctx, user, password) {
  const key = imapCredentialKey(user);
  let changed = false;
  await ctx.credentials.modifyRecord(key, async (record) => {
    const next = { kind: 'grant', payload: { imapPassword: String(password) } };
    changed = JSON.stringify(record?.payload) !== JSON.stringify(next.payload);
    return next;
  });
  return changed;
}

/** Check whether an IMAP password exists for a mailbox user. */
export async function hasImapPassword(ctx, user) {
  const rec = await ctx.credentials.readRecord(imapCredentialKey(user));
  return Boolean(rec?.payload?.imapPassword);
}

/** Read the IMAP password (only at scan time). */
export async function readImapPassword(ctx, user) {
  const rec = await ctx.credentials.readRecord(imapCredentialKey(user));
  return rec?.payload?.imapPassword || null;
}

/** Remove the IMAP password for a mailbox user. */
export async function deleteImapPassword(ctx, user) {
  await ctx.credentials.deleteRecord(imapCredentialKey(user));
}