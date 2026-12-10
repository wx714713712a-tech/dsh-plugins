#!/usr/bin/env python
"""email-blaster SMTP send bridge.

Sends one email via Tencent SES SMTP (smtplib.SMTP_SSL:465), with optional
Reply-To. Supports HTML + plain-text alternative. Inline images via CID are
not yet supported (S5 scope: single send test).

Usage:
    python smtp_send.py <configJson>
configJson: {
  "host": "gz-smtp.qcloudmail.com",
  "port": 465,
  "user": "sender@domain.com",
  "password": "...",
  "replyTo": "sale@x.com",
  "listUnsubscribe": "mailto:unsubscribe@x.com",  // optional: 一键退订头
  "to": "recipient@example.com",
  "subject": "...",
  "html": "<html>...</html>",
  "text": "plain ..."
}
Prints JSON result: {"ok": true} or {"ok": false, "error": "..."}
"""
import json
import smtplib
import ssl
import sys
from email.header import Header
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "usage: smtp_send.py <configJson>"}))
        sys.exit(1)
    try:
        cfg = json.loads(sys.argv[1])
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"bad config json: {exc}"}))
        sys.exit(1)

    host = cfg.get("host", "gz-smtp.qcloudmail.com")
    port = int(cfg.get("port", 465))
    user = cfg.get("user", "")
    password = cfg.get("password", "")
    to = cfg.get("to", "")
    subject = cfg.get("subject", "")
    html = cfg.get("html", "")
    text = cfg.get("text", "")

    if not user or not password or not to:
        print(json.dumps({"ok": False, "error": "user/password/to required"}))
        sys.exit(1)

    msg = MIMEMultipart("alternative")
    msg["From"] = user
    msg["To"] = to
    msg["Subject"] = Header(subject, "utf-8")
    if cfg.get("replyTo"):
        msg["Reply-To"] = cfg["replyTo"]
    # 一键退订头：Gmail/Yahoo 对批量发件人要求，缺失会增加进垃圾箱概率。
    # 值可以是 mailto:xxx 或 https://xxx 退订链接。
    if cfg.get("listUnsubscribe"):
        unsub = cfg["listUnsubscribe"]
        msg["List-Unsubscribe"] = unsub
        # RFC 8058：仅 https 退订链接可声明 One-Click
        if str(unsub).lower().startswith("https://"):
            msg["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"

    # plain-text part first, then HTML
    msg.attach(MIMEText(text or "Please enable HTML to view this email.", "plain", "utf-8"))
    if html:
        msg.attach(MIMEText(html, "html", "utf-8"))

    try:
        ctx = ssl.create_default_context()
        if port == 25:
            # STARTTLS on plain port 25
            with smtplib.SMTP(host, port, timeout=30) as server:
                server.ehlo()
                server.starttls(context=ctx)
                server.ehlo()
                server.login(user, password)
                server.sendmail(user, [to], msg.as_string())
        else:
            # 465 implicit SSL
            with smtplib.SMTP_SSL(host, port, timeout=30, context=ctx) as server:
                server.login(user, password)
                server.sendmail(user, [to], msg.as_string())
        print(json.dumps({"ok": True}))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}))
        sys.exit(1)


if __name__ == "__main__":
    main()