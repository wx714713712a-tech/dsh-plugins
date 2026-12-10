/**
 * 最小可用 IMAP4rev1 客户端（零依赖）。
 *
 * 为什么自己写：插件要能在离线/内网 DSH 里安装，不能为「收退信」再拉一个
 * imapflow 之类的依赖；我们只需要三件事——登录、选出邮箱、拉未读邮件的整封信。
 *
 * 已实现：993 隐式 TLS / 143 明文 + STARTTLS、LOGIN、SELECT、UID SEARCH、
 * UID FETCH（BODY.PEEK[]，不置已读）、UID STORE +FLAGS、LOGOUT。
 * 未实现（也不需要）：IDLE、APPEND、部分 FETCH、多邮箱并发。
 */
import tls from 'node:tls';
import net from 'node:net';

const CRLF = '\r\n';
const DEFAULT_TIMEOUT = 20000;

/** IMAP 引号字符串转义（用户名/密码可能出现特殊字符）。 */
function quote(str) {
  return `"${String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export class ImapClient {
  constructor(socket, opts = {}) {
    this.socket = socket;
    this.host = opts.host;
    this.buf = Buffer.alloc(0);
    this.records = [];
    this.partial = { line: '', literals: [] };
    this.tagCounter = 0;
    this.waiters = [];
    this.closed = false;
    this._bind(socket);
  }

  _bind(socket) {
    socket.on('data', (chunk) => this._feed(chunk));
    socket.on('error', (err) => this._fail(err));
    socket.on('close', () => { this.closed = true; this._fail(new Error('IMAP 连接已关闭')); });
  }

  _fail(err) {
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w.reject(err);
  }

  _feed(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    this._parse();
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w.resolve();
  }

  /** 把字节流切成「响应记录」；带 {n} 字面量的行会把字面量收进 literals。 */
  _parse() {
    let pos = 0;
    while (pos < this.buf.length) {
      const lineStart = pos;
      const lf = this.buf.indexOf(10, pos);
      if (lf < 0) break;
      const text = this.buf.subarray(pos, lf + 1).toString('latin1').replace(/\r?\n$/, '');
      pos = lf + 1;
      const m = /\{(\d+)\}$/.exec(text);
      if (m) {
        const n = Number(m[1]);
        if (pos + n > this.buf.length) { pos = lineStart; break; } // 字面量还没到齐
        this.partial.literals.push(Buffer.from(this.buf.subarray(pos, pos + n)));
        pos += n;
        this.partial.line += `${text.slice(0, m.index)}\u0000LIT${this.partial.literals.length - 1}\u0000`;
        continue;
      }
      this.partial.line += text;
      this.records.push(this.partial);
      this.partial = { line: '', literals: [] };
    }
    this.buf = this.buf.subarray(pos);
  }

  _waitData(timeoutMs = DEFAULT_TIMEOUT) {
    if (this.records.length > 0) return Promise.resolve();
    if (this.closed) return Promise.reject(new Error('IMAP 连接已关闭'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.resolve !== wrappedResolve);
        reject(new Error(`IMAP 等待响应超时（${timeoutMs}ms）`));
      }, timeoutMs);
      const wrappedResolve = () => { clearTimeout(timer); resolve(); };
      this.waiters.push({ resolve: wrappedResolve, reject: (e) => { clearTimeout(timer); reject(e); } });
    });
  }

  _write(line) {
    if (this.closed) throw new Error('IMAP 连接已关闭');
    this.socket.write(line);
  }

  /** 发一条带标签的命令，收齐到该标签的完成响应为止。 */
  async command(cmd, timeoutMs = DEFAULT_TIMEOUT) {
    const tag = `A${++this.tagCounter}`;
    this._write(`${tag} ${cmd}${CRLF}`);
    const out = { tag, ok: false, status: '', text: '', records: [] };
    for (;;) {
      await this._waitData(timeoutMs);
      const rec = this.records.shift();
      if (!rec) continue;
      out.records.push(rec);
      const line = rec.line;
      if (line.startsWith(`${tag} `)) {
        out.text += line;
        const rest = line.slice(tag.length + 1).trim();
        out.status = (rest.split(/\s+/)[0] || '').toUpperCase();
        out.ok = out.status === 'OK';
        return out;
      }
      // 字面量内容不塞进 text（可能是整封信），只保留结构行
      if (!line.includes('\u0000LIT')) out.text += `${line}\n`;
    }
  }

  async login(user, pass) {
    const res = await this.command(`LOGIN ${quote(user)} ${quote(pass)}`);
    if (!res.ok) throw new Error(`IMAP 登录失败：${res.text.trim() || res.status}`);
  }

  async select(mailbox = 'INBOX') {
    const res = await this.command(`SELECT ${quote(mailbox)}`);
    if (!res.ok) throw new Error(`IMAP 选择邮箱失败：${res.text.trim() || res.status}`);
    const m = /\[?(\d+)\]?\s+EXISTS/i.exec(res.text) || /(\d+)\s+EXISTS/i.exec(res.text);
    return m ? Number(m[1]) : 0;
  }

  /** 未读邮件的 UID 列表（SEARCH UNSEEN）。 */
  async searchUnseen() {
    const res = await this.command('UID SEARCH UNSEEN');
    if (!res.ok) throw new Error(`IMAP SEARCH 失败：${res.status}`);
    const m = /\*\s+SEARCH([\d\s]*)/i.exec(res.text);
    if (!m) return [];
    return m[1].trim().split(/\s+/).filter(Boolean).map(Number);
  }

  /** 拉一整封信（BODY.PEEK[] 不改变已读状态）。 */
  async fetchFull(uid) {
    const res = await this.command(`UID FETCH ${uid} (UID BODY.PEEK[])`);
    if (!res.ok) throw new Error(`IMAP FETCH 失败（uid ${uid}）：${res.status}`);
    for (const rec of res.records) {
      if (rec.literals.length && /FETCH/i.test(rec.line)) {
        return rec.literals[0].toString('utf8');
      }
    }
    return '';
  }

  async markSeen(uid) {
    await this.command(`UID STORE ${uid} +FLAGS (\\Seen)`);
  }

  async logout() {
    try { await this.command('LOGOUT', 5000); } catch { /* 忽略 */ }
    try { this.socket.end(); } catch { /* 忽略 */ }
  }

  /**
   * 连接并登录。port 993 走隐式 TLS，143 走明文 + STARTTLS。
   * @param {{host:string, port?:number, user:string, pass:string, timeoutMs?:number}} opts
   */
  static async connect(opts) {
    const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT;
    const port = Number(opts.port || 993);
    const secure = opts.secure !== undefined ? Boolean(opts.secure) : port === 993;
    const socket = secure
      ? tls.connect({ host: opts.host, port, servername: opts.host, rejectUnauthorized: opts.rejectUnauthorized !== false })
      : net.connect({ host: opts.host, port });
    const client = new ImapClient(socket, { host: opts.host });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`IMAP 连接超时（${opts.host}:${port}）`)), timeoutMs);
      const done = () => { clearTimeout(timer); resolve(); };
      const fail = (err) => { clearTimeout(timer); reject(err); };
      if (secure) socket.once('secureConnect', done); else socket.once('connect', done);
      socket.once('error', fail);
    });
    // 读掉服务器欢迎语
    await client._waitData(timeoutMs);
    client.records.shift();
    if (!secure) {
      const st = await client.command('STARTTLS');
      if (!st.ok) throw new Error(`STARTTLS 失败：${st.status}`);
      const upgraded = tls.connect({ socket, servername: opts.host, rejectUnauthorized: opts.rejectUnauthorized !== false });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('STARTTLS 握手超时')), timeoutMs);
        upgraded.once('secureConnect', () => { clearTimeout(timer); resolve(); });
        upgraded.once('error', (err) => { clearTimeout(timer); reject(err); });
      });
      client.socket = upgraded;
      client._bind(upgraded);
    }
    await client.login(opts.user, opts.pass);
    return client;
  }
}

export { quote };
