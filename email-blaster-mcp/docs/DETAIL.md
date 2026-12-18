# 邮件群发 MCP

把独立运行的 `email-blaster` daemon 通过 MCP（streamable-http）接到 DeepSeek Harness，
让模型能直接操作群发工具的 18 个能力，而不必把插件塞进 DSH 进程里。

## 为什么要有这个连接器

邮件群发的引擎原本是 DSH 的一个插件。插件越大，改一处就可能让整个 DSH 页面卡住——
因为插件的代码和 DSH 的界面跑在同一根事件循环上。

现在引擎搬到了独立进程（`D:\etlhyd-mail`），改它、重启它、甚至让它崩掉，
都不会再影响 DSH。代价是模型够不着那些工具了；这个 bundle 就是接回去的那根线。

## 它做什么

插入一行 `@deepseek-ai/dsh-mcp-client`，连到 `http://127.0.0.1:7788/mcp`。
连上之后，模型多出 18 个 `mcp__emailblaster__*` 工具：

| 工具 | 用途 |
|---|---|
| `health` / `send_status` / `editor_probe` | 查状态，只读 |
| `import_recipients` / `filter_industry` | 导入与筛选收件名单 |
| `import_macros` / `macros` / `generate_macros` / `compose` | 宏素材库与正文组合 |
| `config_accounts` / `accounts` | 发信账号池与 SMTP 密码 |
| `send` / `send_custom` / `send_control` / `test_send` | 建队列、确认发送、暂停/继续/停止、单封测试 |
| `spam_check` / `errors` / `recycle` | 发送前垃圾词自检、错误分类、退信与退订回收 |

工具的名字、描述、参数 schema 全部来自引擎里的同一份定义，不在这里重写一遍。

## 前置条件

daemon 必须跑着：

```
D:\etlhyd-mail\start-daemon.cmd
```

开机自启与崩溃守护见 `D:\etlhyd-mail\autostart\`。

daemon 没开**不会**影响 DSH 启动——`failOnStartupError` 是 `false`，
表现只是少了这 18 个工具，其余功能照常。daemon 起来后重载本配置即恢复。

## 使用

直接用自然语言说就行，例如：

- 「查一下发送状态」
- 「先按农机领域筛一遍名单，再预览三封看效果」
- 「队列跑起来了？暂停一下」

`send` 默认只建队列并返回预览，只有明确传 `confirm=true` 才真正开跑——
这条约束在引擎里，MCP 这层不会绕过它。

## 限制

- **只监听本机**，daemon 绑定 `127.0.0.1`，不对外网开放。
- **`/mcp` 对本机原生客户端免令牌**：有 `Origin` 头的浏览器请求仍要求 Bearer token，
  但本机其他进程可以直接调。这与「本机工具」的常规取舍一致——本机进程本来就能
  直接读数据目录。介意的话把 daemon 的 `NO_AUTH` 关掉并给 patch 配令牌。
- **单实例**：daemon 有进程锁，另一个实例抢不到发送权，只读功能仍可用。
- 数据目录与 DSH 侧插件**有意分开**（`~/.etlhyd-mail/data` 对比 `~/.dsh/email-blaster`），
  两边名单不会互相同步。
