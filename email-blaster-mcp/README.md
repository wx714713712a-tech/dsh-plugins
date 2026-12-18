# @local/email-blaster-mcp

把本地邮件守护进程（`D:\etlhyd-mail\packages\daemon`，端口 7788）的
Streamable HTTP MCP 端点挂进 DSH，供网页端直接调用，不依赖 sidebar 插件的界面。

- 端点：`http://127.0.0.1:7788/mcp`（无状态；无 Origin 头的原生客户端免 token）
- 工具命名：`mcp__emailblaster__<ToolName>`
- 守护进程未启动时不会阻断 DSH 启动（`failOnStartupError: false`）

启动守护进程：

```powershell
cd D:\etlhyd-mail
pnpm --filter @etlhyd/mail-daemon start
```

健康检查：`http://127.0.0.1:7788/healthz`
