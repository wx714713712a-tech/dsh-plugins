/**
 * 发送前垃圾词自检（pre-send spam check）。
 *
 * 来源：1&1/双翼的 `chk_SPAMCheck` + `SPAM Check` 面板（见 emailmessage.cfg 与
 * EDM Business.ENU：「Check for spam keywords when sending emails」）。它的价值
 * 不在"像不像垃圾邮件"，而在**发出去就撤不回**——事前拦一封，胜过事后道歉。
 *
 * 判定分三层：
 *   1) 词表命中（英文硬红词 + 中文硬红词 + 营销软词），各带权重
 *   2) 结构特征（全大写主题、感叹号堆叠、纯图片正文、短链、链接过多、主题过长）
 *   3) 合计分 → pass / warn / block
 *
 * 纯函数，无 IO，便于本地测试与在 tick 里逐封调用。
 */

// 硬红词：命中基本等于「会被判垃圾」，权重 3
const HARD_WORDS = [
  'viagra', 'cialis', 'casino', 'lottery', 'jackpot', 'porn', 'xxx',
  'act now', 'buy now', 'order now', 'click here', 'click below',
  'limited time offer', 'limited time only', 'only today', 'expires today',
  'make money fast', 'make money online', 'work from home', 'earn extra cash',
  'earn money', 'double your income', 'be your own boss', 'no investment',
  'risk free', 'risk-free', '100% free', 'free money', 'guaranteed income',
  'you have won', 'you are a winner', 'congratulations you', 'claim your prize',
  'this is not spam', 'not a scam', 'dear friend', 'urgent response needed',
  'wire transfer', 'western union', 'bitcoin investment', 'crypto giveaway',
  '代开', '发票代开', '中奖', '博彩', '时时彩', '六合彩', '贷款秒批',
  '无抵押贷款', '高额返利', '日赚', '月入十万', '暴利', '内部渠道', '百分百通过',
];

// 营销软词：单次命中问题不大，堆叠才危险，权重 2
const SOFT_WORDS = [
  'free', 'discount', 'offer', 'sale', 'promo', 'promotion', 'coupon',
  'cheap', 'cheapest', 'lowest price', 'best price', 'special price',
  'urgent', 'act fast', 'hurry', 'don\'t miss', 'last chance', 'exclusive deal',
  'subscribe', 'unsubscribe', 'opt out', 'click', 'buy', 'order',
  'winner', 'cash', 'bonus', 'gift', 'guarantee', 'guaranteed',
  '免费', '优惠', '促销', '折扣', '特价', '限时', '抢购', '秒杀',
  '最后一天', '名额有限', '立即抢', '返现', '返利', '抽奖',
];

// 中英混排时常见的「一眼垃圾」称呼
const SALUTATION_WORDS = ['dear friend', 'dear sir/madam', 'dear customer', 'dear user', '亲爱的朋友', '尊敬的用户'];

const SHORTENERS = [
  'bit.ly', 't.co', 'tinyurl.com', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly',
  'rebrand.ly', 'cutt.ly', 'tiny.cc', 's.id', 't.cn', 'url.cn', 'dwz.cn',
];

const CJK = /[\u3400-\u9fff]/;

/** 统计一段文字里某个词出现次数（大小写不敏感，词边界宽松）。 */
function countTerm(haystack, term) {
  if (!term) return 0;
  let n = 0;
  let from = 0;
  const need = term.toLowerCase();
  while (true) {
    const at = haystack.indexOf(need, from);
    if (at < 0) break;
    n += 1;
    from = at + need.length;
  }
  return n;
}

/** 从 HTML 里剥出可见文本，顺带统计 <img>/<a> 数量。 */
export function htmlToText(html = '') {
  const imgCount = (html.match(/<img\b/gi) || []).length;
  const linkCount = (html.match(/<a\b[^>]*href=/gi) || []).length;
  const text = String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t\u00a0]+/g, ' ')
    .trim();
  return { text, imgCount, linkCount };
}

/**
 * 检查一封邮件。
 * @param {{subject?:string, text?:string, html?:string}} mail
 * @param {{blockThreshold?:number, warnThreshold?:number}} [opts]
 * @returns {{score:number, level:'pass'|'warn'|'block', hits:Array, advice:string}}
 */
export function checkEmail(mail = {}, opts = {}) {
  const blockThreshold = Number(opts.blockThreshold ?? 8);
  const warnThreshold = Number(opts.warnThreshold ?? 4);
  const subject = String(mail.subject ?? '');
  const bodyRaw = String(mail.text || '');
  const fromHtml = mail.html ? htmlToText(mail.html) : { text: '', imgCount: 0, linkCount: 0 };
  const body = (bodyRaw || fromHtml.text);
  const whole = `${subject}\n${body}\n${mail.html || ''}`.toLowerCase();
  const hours = new Date().getHours();

  const hits = [];
  const push = (term, weight, field, snippet) =>
    hits.push({ term, weight, field, snippet: String(snippet || '').slice(0, 60) });

  // 1) 词表
  for (const word of HARD_WORDS) {
    const n = countTerm(whole, word);
    if (n > 0) push(word, 3 * Math.min(n, 3), 'word');
  }
  for (const word of SOFT_WORDS) {
    const n = countTerm(whole, word);
    if (n > 0) push(word, 2 * Math.min(n, 2), 'word');
  }
  for (const word of SALUTATION_WORDS) {
    if (whole.includes(word)) push(word, 2, 'salutation');
  }

  // 2) 结构特征
  if (subject) {
    const letters = subject.replace(/[^A-Za-z]/g, '');
    const upper = subject.replace(/[^A-Z]/g, '');
    if (letters.length >= 10 && upper.length / letters.length >= 0.8) {
      push('主题几乎全大写', 3, 'structure', subject);
    }
    const bangs = (subject.match(/!/g) || []).length;
    if (bangs >= 2) push(`主题感叹号×${bangs}`, 2, 'structure', subject);
    if (subject.length > 78) push(`主题过长(${subject.length}字符)`, 2, 'structure', subject);
    else if (subject.length > 60) push(`主题偏长(${subject.length}字符)`, 1, 'structure', subject);
    if (/\$\$|\$\d/.test(subject)) push('主题含价格符号', 2, 'structure', subject);
    if (/[\u2708-\u27bf\u2600-\u26ff]/u.test(subject)) push('主题含表情符号', 1, 'structure', subject);
  }

  if (body) {
    const exclaims = (body.match(/!/g) || []).length;
    if (exclaims >= 4) push(`正文感叹号×${exclaims}`, 2, 'structure');
    // 纯图片 / 极少文字 + 多图：典型图片垃圾信
    if (mail.html && fromHtml.imgCount > 0 && body.replace(/\s/g, '').length < 60) {
      push('正文几乎全是图片', 3, 'structure', `${fromHtml.imgCount} 张图`);
    }
    const links = mail.html ? fromHtml.linkCount : (body.match(/https?:\/\//gi) || []).length;
    if (links > 8) push(`链接过多(${links})`, 2, 'structure');
    const lowerBody = body.toLowerCase();
    for (const s of SHORTENERS) {
      if (lowerBody.includes(s) || String(mail.html || '').toLowerCase().includes(s)) {
        push(`短链域名 ${s}`, 3, 'structure');
      }
    }
    if (CJK.test(body) && body.length > 6000) push('正文过长(>6000字)', 1, 'structure');
  }

  // 未替换占位符：主题/正文/HTML 任一处残留都算模板硬伤，直接拦截。
  const leftovers = `${subject}\n${mail.html || ''}\n${body}`.match(/\{\{[a-z_]+\}\}|\[%\s*[A-Za-z0-9_-]+\s*\]/g);
  if (leftovers && leftovers.length) {
    push(`未替换占位符×${leftovers.length}`, 4, 'template', leftovers.slice(0, 3).join(' '));
  }

  if (hours >= 1 && hours < 6) push('凌晨时段发送', 1, 'timing');

  const score = hits.reduce((n, h) => n + h.weight, 0);
  // 模板缺陷（占位符没替换）是确定性硬伤，不按分值判定，直接拦。
  const templateDefect = hits.some((h) => h.field === 'template');
  const level = templateDefect || score >= blockThreshold ? 'block' : score >= warnThreshold ? 'warn' : 'pass';
  const advice = templateDefect
    ? `模板里还有未替换的变量（{{…}} / [%…]），禁止发出：${leftovers.slice(0, 3).join(' ')}`
    : level === 'block'
      ? `风险分 ${score}，超过拦截线 ${blockThreshold}，判定为不宜发出：${hits.slice(0, 5).map((h) => h.term).join('、')}`
      : level === 'warn'
        ? `风险分 ${score}，介于警告线 ${warnThreshold} 与拦截线 ${blockThreshold} 之间，建议改写后再发：${hits.slice(0, 5).map((h) => h.term).join('、')}`
        : `风险分 ${score}，通过`;

  return { score, level, hits, advice, subject, bodyLength: body.length };
}

/** 批量检查队列/名单里的多封邮件，返回汇总。 */
export function checkBatch(mails, opts = {}) {
  const results = (mails || []).map((m, i) => ({ index: i + 1, to: m.to || m.email || '', ...checkEmail(m, opts) }));
  const blocked = results.filter((r) => r.level === 'block');
  const warned = results.filter((r) => r.level === 'warn');
  return {
    total: results.length,
    blocked: blocked.length,
    warned: warned.length,
    passed: results.length - blocked.length - warned.length,
    results,
    blockedSamples: blocked.slice(0, 5),
    warnedSamples: warned.slice(0, 5),
  };
}

export { HARD_WORDS, SOFT_WORDS };
