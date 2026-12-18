# 客户资料只读 MCP 桥接

把 DeepSeek Harness 的 Agent 接到本机运行中的客户资料独立版
（`D:\软件ai\crm-standalone\server.mjs`，端口 7789）新增的只读 MCP 端点
`http://127.0.0.1:7789/mcp`。

## 工具（全部只读）

| 工具 | 说明 |
|---|---|
| `crm_list_customers` | 按地区/行业/等级/关键词筛选客户并分页返回摘要；`hasEmail=true` 只看有可用邮箱的 |
| `crm_get_customer` | 按 id 取单家完整记录（联系人、备注、自定义字段、附件清单） |
| `crm_list_recipients` | 导出 `{name, fullname, email, company, country}` 收件人行（有邮箱才出） |

说明：当前客户库（245 家）里没有任何客户填了邮箱，因此
`crm_list_recipients` 默认返回 `count: 0`，这是数据的真实情况，不是故障；
`crm_list_customers` 的 `hasEmail=true` 同样返回 0 条。

## 前提与限制

- 需要 7789 进程（客户资料独立版）在运行；桥接包本身不起进程、不改任何数据文件。
- 本机回环（127.0.0.1）未鉴权只读：无 Origin 的原生 MCP 客户端放行；同一回环下能发本机请求的进程本来就能读取同一份数据文件。
- 全部工具纯读：不写盘、不发送邮件、不修改客户资料。
- `failOnStartupError: true`：7789 没启动时本插件会启动失败（与邮件守护进程同款），启动 7789 后重新启用即可。
