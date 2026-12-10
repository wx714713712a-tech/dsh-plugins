/**
 * email-blaster SMTP error classifier.
 *
 * Adapted from 双翼/1&1 EDM 的 info/emailmessage.cfg（62 个错误关键词 + 处理方案映射）
 * and emailmessage2.cfg（分服务商中文排障话术）.
 *
 * v2: 加入腾讯云 SES 真实错误码（从 1&1 的 1412 条发送失败日志统计得出：
 * FailedOperation.TemporaryBlocked 667 / EmailAddrInBlacklist 487 /
 * RejectedByRecipients 176 / InvalidAttachName 33 / InsufficientBalance 15 /
 * UnsupportMailType 7）。这些错误码原本落到 unknown/none 被忽略，
 * 其中 TemporaryBlocked 是会升级的域名级熔断信号，必须拦截。
 *
 * 把 SMTP 失败文本归类到 category + action + 中文建议，供调度器决定
 * "停账号 / 降速 / 跳过收件人 / 暂停本批 / 检查配置 / 稍后重试"。
 * 纯函数，不依赖 DSH 运行时，便于单测。
 */

/** @typedef {'auth'|'quota'|'rate'|'dns-tls'|'spam-content'|'recipient'|'transient'|'unknown'} Category */
/** @typedef {'halt_account'|'slow_down'|'skip_recipient'|'pause_batch'|'check_config'|'retry'|'none'} Action */

/**
 * 规则表：按顺序匹配（第一个命中返回）。keywords 用小写 includes 匹配；
 * regex 字段做更精确匹配（如提取域名）。
 * @type {Array<{id:number, category:Category, action:Action, advice:string, keywords?:string[], regex?:RegExp, sesCode?:string}>}
 */
export const RULES = [
  // ===== 腾讯云 SES 真实错误码（v2，按日志频率排序） =====
  // TemporaryBlocked：触发收件服务商规则，SES 对该服务商暂停发信 10 分钟。
  // 必须当作域名级熔断：暂停发给该域名、降低速度；继续硬发会触发更重的封禁。
  {
    id: 100, category: 'rate', action: 'slow_down', sesCode: 'TemporaryBlocked',
    advice: '【SES 域名熔断】触发收件服务商限制，腾讯云对该服务商暂停发信约 10 分钟（官方文档：GetSendEmailStatus）。已自动熔断该收件域名并全局降速；请检查名单质量与文案，勿继续硬发。',
    keywords: ['failedoperation.temporaryblocked', 'temporaryblocked', '因触发了某些规则导致临时block'],
  },
  // EmailAddrInBlacklist：该收件地址在腾讯黑名单，永久跳过该地址。
  {
    id: 101, category: 'recipient', action: 'skip_recipient', sesCode: 'EmailAddrInBlacklist',
    advice: '【SES 黑名单】收件地址在腾讯云黑名单中，永久不再发送该地址。',
    keywords: ['failedoperation.emailaddrinblacklist', 'emailaddrinblacklist', '邮件地址在黑名单中'],
  },
  // RejectedByRecipients：收件方服务器拒收（该域名/地址拒收），跳过并降速。
  {
    id: 102, category: 'recipient', action: 'skip_recipient', sesCode: 'RejectedByRecipients',
    advice: '【SES 收件方拒收】对方服务器拒收，跳过该地址；若同域名大量出现，检查名单是否为无效/不活跃地址。',
    keywords: ['failedoperation.rejectedbyrecipients', 'rejectedbyrecipients'],
  },
  // InsufficientBalance：账户余额不足，全部发送都会失败，立即停账号。
  {
    id: 103, category: 'quota', action: 'halt_account', sesCode: 'InsufficientBalance',
    advice: '【SES 余额不足】账户余额不足，所有发信都会失败。请到腾讯云充值后再用 errors resume 恢复账号。',
    keywords: ['failedoperation.insufficientbalance', 'insufficientbalance', '余额不足'],
  },
  // UnsupportMailType：收件域名拼写错误（如 gamil.com / gmail.ru），跳过该地址。
  {
    id: 104, category: 'recipient', action: 'skip_recipient', sesCode: 'UnsupportMailType',
    advice: '【SES 不支持的邮箱域名】收件地址域名拼写有误或不受支持（如 gamil.com），跳过该地址并核对名单。',
    keywords: ['failedoperation.unsupportmailtype', 'unsupportmailtype', '不正确的邮件厂商域名'],
  },
  // InvalidAttachName：附件名非法，检查配置。
  {
    id: 105, category: 'transient', action: 'check_config', sesCode: 'InvalidAttachName',
    advice: '【SES 附件名非法】附件名含非法字符，检查附件配置。',
    keywords: ['failedoperation.invalidattachname', 'invalidattachname'],
  },
  // 其它 SES 常见码：内容过大 / 超量 / 无权限。
  {
    id: 106, category: 'spam-content', action: 'pause_batch', sesCode: 'ExceedSendLimit',
    advice: '【SES 超发送限制】当天发送量超限，暂停本批，明日再发。',
    keywords: ['failedoperation.exceedsendlimit', 'exceedsendlimit'],
  },
  {
    id: 107, category: 'auth', action: 'halt_account', sesCode: 'WithOutPermission',
    advice: '【SES 无自定义发送权限】未开通自定义内容发送权限，必须用审核过的模板，或向腾讯云申请开通。',
    keywords: ['failedoperation.withoutpermission', 'withoutpermission', '未开通自定义发送权限'],
  },

  // ===== 配额（1&1 规则） =====
  {
    id: 31, category: 'quota', action: 'halt_account',
    advice: '该账号当日发信额度已用完（Daily sending quota exceeded），今日停发，明日自动恢复。',
    keywords: ['daily sending quota exceeded', 'sending quota exceeded'],
  },
  // ===== 内容/垃圾拦截 =====
  {
    id: 17, category: 'spam-content', action: 'pause_batch',
    advice: '被收件方判为垃圾内容（DT:SPM / OutboundSpamException）。暂停本批，检查主题与正文的广告特征、减少链接与图片。',
    keywords: ['dt:spm', 'outboundspamexception', 'content rejected', 'mi:stc', 'aol will not accept delivery'],
  },
  {
    id: 30, category: 'spam-content', action: 'halt_account',
    advice: '发信域名/账号被列入垃圾名单（sender in prison）。停止该账号发送并到 SES 控制台检查信誉状态。',
    keywords: ['sender in prison'],
  },
  // ===== 频率/连接 =====
  {
    id: 34, category: 'rate', action: 'slow_down',
    advice: '连接过于频繁（Connection frequency limited），自动降低该账号发送速度。',
    keywords: ['connection frequency limited', 'connection refuse', 'connection refused', 'connection reset by peer', 'connection closed gracefully'],
  },
  {
    id: 6, category: 'rate', action: 'slow_down',
    advice: '连接超时（timed out）。稍后重试并适当加大发送间隔。',
    keywords: ['timed out', 'service not available'],
  },
  // ===== DNS / TLS 配置 =====
  {
    id: 8, category: 'dns-tls', action: 'check_config',
    advice: 'SMTP 主机无法解析（Host not found）。检查 zone 配置：hk=smtp.qcloudmail.com / gz=gz-smtp.qcloudmail.com。',
    keywords: ['host not found'],
  },
  {
    id: 1, category: 'dns-tls', action: 'check_config',
    advice: 'SSL/TLS 协商问题（SSL not available / STARTTLS required / wrong version）。检查端口：465=SSL，25=STARTTLS。',
    keywords: [
      'ssl is not available', 'must issue a starttls', 'a secure connection is requiered',
      'start ssl negotiation', 'ssl3_get_record', 'wrong version number', 'error connecting with ssl',
    ],
  },
  // ===== 认证/账号 =====
  {
    id: 4, category: 'auth', action: 'halt_account',
    advice: '认证失败（authentication failed / invalid login）。检查该账号 SMTP 密码是否正确——腾讯 SES 用户名大小写敏感，邮箱须保留控制台原始大小写。',
    keywords: [
      'authentication failed', 'authorization failed', 'authentication failure',
      'authentication credentials invalid', 'auth failure', 'auth error',
      'authentication unsuccessful', 'auth failed', 'invalid login or password',
      'incorrect username or password', 'username and password not accepted',
      'invalid login user or password', 'invalid password or username',
      'authentication is required', 'not authorized to send mail',
      'failed mail from verification', 'user is locked', 'user has no permission',
      'custom smtp off',
    ],
  },
  {
    id: 23, category: 'auth', action: 'halt_account',
    advice: '发件人与认证用户不一致（Mail from must equal authorized user）。确认配置邮箱与 SES 发信地址完全一致（含大小写）。',
    keywords: [
      'mail from must equal authorized user', 'mail from address must be same as authorization user',
      'sender mismatch with', 'is non-local account', 'sender address rejected',
      'relay access denied',
    ],
  },
  // ===== 收件人问题 =====
  {
    id: 45, category: 'recipient', action: 'skip_recipient',
    advice: '收件人地址无效或不存在（no such user / mailbox unavailable）。跳过该地址，建议后续做地址验证。',
    keywords: ['no such user', 'mailbox unavailable', 'mailbox not found', 'mail from invalid', 'invalid state'],
  },
  {
    id: 20, category: 'recipient', action: 'skip_recipient',
    advice: '单封收件人过多（your envelope receipters is too many）。本插件每封只发 1 人，正常不会出现，检查配置。',
    keywords: ['receipters is too many', 'recipients is too many'],
  },
  // ===== 其它/瞬时 =====
  {
    id: 3, category: 'transient', action: 'retry',
    advice: '瞬时错误（Invalid result / bad syntax / unrecognized command）。稍后重试。',
    keywords: ['invalid result', 'bad syntax', 'unrecognized command', 'closing transmission', 'pipelining'],
  },
  {
    id: 60, category: 'transient', action: 'retry',
    advice: '邮件内容字段缺失（msg.From/Subject/Body is null）。检查模板与素材是否为空。',
    keywords: ['msg.from is null', 'msg.subject is null', 'msg.body is null'],
  },
];

export const CATEGORY_LABELS = {
  auth: '认证/账号',
  quota: '配额',
  rate: '频率/连接',
  'dns-tls': 'DNS/TLS 配置',
  'spam-content': '垃圾内容拦截',
  recipient: '收件人无效',
  transient: '瞬时错误',
  unknown: '未分类',
};

export const ACTION_LABELS = {
  halt_account: '停该账号',
  slow_down: '降速',
  skip_recipient: '跳过该地址',
  pause_batch: '暂停本批',
  check_config: '检查配置',
  retry: '稍后重试',
  none: '忽略',
};

/**
 * Classify one SMTP error text.
 * @param {string} errorText
 * @returns {{category:Category, action:Action, advice:string, ruleId:number|null, matchedKeyword:string|null}}
 */
export function classifyError(errorText) {
  const text = String(errorText || '').toLowerCase();
  if (!text.trim()) {
    return { category: 'unknown', action: 'none', advice: '无错误信息。', ruleId: null, matchedKeyword: null };
  }
  for (const rule of RULES) {
    if (rule.regex && rule.regex.test(text)) {
      return { category: rule.category, action: rule.action, advice: rule.advice, ruleId: rule.id, matchedKeyword: rule.regex.source, sesCode: rule.sesCode || null };
    }
    for (const kw of rule.keywords || []) {
      if (text.includes(kw)) {
        return { category: rule.category, action: rule.action, advice: rule.advice, ruleId: rule.id, matchedKeyword: kw, sesCode: rule.sesCode || null };
      }
    }
  }
  return {
    category: 'unknown', action: 'none',
    advice: '未识别的 SMTP 错误，请查看原始错误信息并补充分类规则。',
    ruleId: null, matchedKeyword: null,
  };
}

/**
 * Summarize a list of {error} failure records by category/action.
 * @param {Array<{error?:string, account?:string, to?:string}>} failures
 */
export function summarizeFailures(failures = []) {
  const byCategory = {};
  const byAction = {};
  const accountAlerts = {};
  for (const f of failures) {
    const r = classifyError(f.error);
    byCategory[r.category] = (byCategory[r.category] || 0) + 1;
    byAction[r.action] = (byAction[r.action] || 0) + 1;
    if (f.account && (r.action === 'halt_account' || r.action === 'pause_batch' || r.action === 'slow_down')) {
      (accountAlerts[f.account] ||= []).push({ category: r.category, advice: r.advice, to: f.to });
    }
  }
  return { total: failures.length, byCategory, byAction, accountAlerts };
}
