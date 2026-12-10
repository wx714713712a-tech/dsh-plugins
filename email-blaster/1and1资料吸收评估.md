# 1&1（双翼 EDM）安装资料 · 吸收评估

> 来源：`D:\software\shuangyi`（EDM Business + 双翼邮件群发软件完整安装目录，含 2025-08 至 2026-12 的任务/模板/备份数据）
> 目的：对照我们已装的 DSH `email-blaster` 插件，找出**还值得吸收**的机制与素材，并明确**不适用**的部分，避免照搬。
> 说明：家里 AI 已做过一遍，这份是**复核 + 补充**，重点放在"我们插件当前缺什么"上。

---

## 结论速览

| 资料 | 价值 | 是否吸收 | 理由 |
|---|---|---|---|
| `emailmessage.cfg`（62 错误词+映射） | ⭐⭐⭐⭐ | **✅ 已吸收（本次实现）** | 做成 `error-classifier.js`，失败自动分类 + 停账号/降速 |
| `emailmessage2.cfg`（分服务商错误→方案） | ⭐⭐⭐ | **部分吸收** | 中文排障话术已并入分类器建议；SES 场景为主，免费邮箱话术参考 |
| `Template/开发信/`（6 个真实模板） | ⭐⭐⭐⭐ | **吸收为素材** | 可直接转成我们 7 槽格式的起步模板 |
| `task/attachments/`（营销图片） | ⭐⭐⭐ | **吸收为素材** | 历史实战用过的图（8 bases / 农机 / 欧洲 / 油缸），可复用 |
| `task/sent/*.tsk`（真实已发任务） | ⭐⭐⭐⭐ | **吸收为素材（新发现）** | 含实战成稿（邮件头、`Reply-To`、签名、`List-Unsubscribe`、宏变量名），是最好的文案参考 |
| 宏库 `macro.ini`（13297 行） | ⭐⭐⭐⭐ | **已吸收为素材库** | 85 池 / 3,840 句已导出（用户仍以「每句 AI 生成 50 变体」为主） |
| 自检 / 退信回收 / `disrepeat.dat` | ⭐⭐⭐⭐ | **✅ 已吸收（第八节）** | 发送前自检、退信退订回收是原先缺的事前闸与回收闭环；`disrepeat.dat` 做成 `contacted.json` 永不重复联系 |
| `POPSmtp.cfg`（按域名 max/delay） | ⭐⭐ | **参考，不直接搬** | 免费邮箱节奏参数，SES 场景不同；但「分服务商差异化节奏」思路可参考 |
| `usedsmtp.cfg`（域名→SMTP） | ⭐ | 已覆盖 | 我们已按 hk/gz 配置好 |
| `taskplan.cfg`（换 IP/代理/拨号计划） | ⭐ | **不吸收** | 面向免费邮箱换 IP 规避，SES 是服务器中继，**换 IP 反而伤信誉** |
| `router.ini`（路由器换 IP） | ⭐ | **不吸收** | 同上 |
| `全球邮件地址搜索/Extractor.exe` | ⭐⭐ | 另案 | 找客户工具，属另一个环节，不并入发信插件 |

---

## 一、宏随机化机制 —— 不吸收（按用户决定）

用户已明确：宏变体用「先写草稿，再让 AI 针对每一句生成 50 个不同变体」的方式，比 1&1 的内置变换宏更优。因此**不改动** `macro-engine.js`。

> 供参考：1&1 的 `macro.ini` 里有 `SameInOneMail`（同封内是否可重复）、`Percentage`（权重）、`BuiltInType`（简繁/拼音/半角全角/姓名拆分）等机制，本质也是批量造变体。用户的 AI 生成 50 变体方案已覆盖此需求，且质量更高。

---

## 二、✅ 已实现：发送失败分类知识库

### 1&1 的做法（来源）

- `emailmessage.cfg`：62 个 SMTP 错误关键词（如 `authentication failed`、`Daily sending quota exceeded`、`Connection frequency limited`、`Host not found`、`DT:SPM` 垃圾拦截…），每个通过 `relation(key→sol)` 映射到处理方案编号。
- `emailmessage2.cfg`：按 SMTP 服务商（QQ/163/Sina/Sohu/Aliyun/139/Gmail/Yahoo/21cn…）给出**中文排障话术**。

### 我们已做成什么（本次实现）

新增 `lib/error-classifier.js`，把 SMTP 失败归为 8 类并给出动作 + 中文建议：

| 类别 | 触发例 | 动作 |
|---|---|---|
| `auth` | authentication failed / Invalid login | 停该账号（提示 SES 用户名大小写敏感） |
| `quota` | Daily sending quota exceeded | 停该账号（当日额度用完） |
| `rate` | Connection frequency limited / timed out | 该账号间隔加倍 |
| `spam-content` | DT:SPM / OutboundSpamException / sender in prison | 暂停本批 / 停账号 |
| `recipient` | no such user / mailbox unavailable | 跳过该地址 |
| `dns-tls` | Host not found / STARTTLS required | 检查 zone/端口配置 |
| `transient` | Invalid result / msg.Body is null | 稍后重试 |
| `unknown` | 未识别 | 记录待补充 |

调度器集成：
- 发送失败时自动分类、更新账号健康状态（`halted`/`slowed`），写回 `state.json` 持久化；
- 被 `halt_account` 的账号后续不再发信，需手动恢复；
- `send_status` 显示错误分类统计与停用账号；
- 新增 `email_blaster_errors` 工具：`action=status` 看统计、`action=resume email=xxx` 恢复账号。
- 已用 18 个用例本地测试通过（覆盖全部类别 + 汇总 + 账号停用/恢复）。

---

## 三、值得吸收为素材：真实开发信模板 + 营销图片

### `Template/开发信/` 6 个模板
`ABS Speed Sensor.txt`、`Introduction 1.txt`、`templet 1.txt`、`templet 2.txt`、`Introduction - Our Product abc.txt`、`RE - Signal and Warning Light.txt`

- 用 `[%FirstName]` / `[%NickName]` / `[%FromName]` 变量（对应我们的 `{{fullname}}` / `{{company}}`）。
- 是典型外贸开发信结构：开场说明来源 → 公司介绍 → 产品/报价 → 行动号召 → 签名。
- **注意**：这些是网络通用模板（"本模板来源于网络"），非液压行业专用，且较老式。价值在于**结构参考**，不是照抄文案。
- 建议：转成我们 7 槽格式的起步宏素材，再用 AI 现场生成做液压行业定制版。

### `task/attachments/` 营销图片
历史实战用过的图：`8 bases.jpg`、`农机.jpg`、`欧洲.jpg`、`HydraulicCylinder3yasuo(1).jpg`、`agricultural machinery.jpg`、`Details of dump truck oil cylinder.jpg`、`第二供应商.jpg` 等。

- 这些是**已经发过、有据可查**的行业配图，可直接作为开发信附件/内嵌图素材。
- 结合腾讯云"图文 2:8、每封 ≤3 张图"的建议，正好可复用。

---

## 四、明确不吸收：换 IP / 代理 / 拨号那套

`taskplan.cfg` 和 `router.ini` 的核心是**轮换 IP 规避封禁**：
- plan0 移动 IP 池、plan1 路由器换 IP、plan2 本机拨号、plan4 手工换 IP、plan5 代理、plan6 API 代理；
- 统一 `EmailsForAccount=20`、`MinDelay=10`。

**为什么不适用我们的 SES 方案**：
- 这套是给**免费邮箱（QQ/163/Gmail…）**用的——免费邮箱按 IP 限流，必须换 IP。
- 我们的通道是**腾讯云 SES 服务器中继**：IP 由腾讯管理，靠**域名信誉**（等级 3/4，日额度 2000/5000）说话。频繁换 IP 反而会破坏 SES 信誉、触发风控。
- 我们要做的是"养域名信誉 + warm-up 慢起量"，和"换 IP 规避"是相反方向。

**唯一可借鉴的**：`EmailsForAccount=20` + `MinDelay=10` 的"每账号 20 封后换/歇"节奏，和我们 `batchSize=15` / `batchPauseSec=90` 是同类思路——我们已经有了，且更适合 SES。

---

## 五、复核新发现（值得单独说）

### 1. `task/sent/*.tsk` 真实已发任务 —— 最好的文案参考

这是**已经实际发出去、有发送结果的经济型资产**（如 `45894.7296587037.tsk`：Success 738 / Fault 53 / All 792）。从里面能看到实战成稿的真貌：

- **宏变量名**：`[%greeting-50]`（对应我们的问候变体）、`[%zi_wo_jieshao]`（自我介绍）、`[%mazuqi_1/2/3]`（马自达齿轮泵三段）、`[%call-to-action]`（行动号召）、`[%FullName]`、`[%Company]`、`[%mazuqi_biaoti]`（标题变体）。→ **印证用户「每句 50 变体」的做法正是 1&1 实战在用方式**（`greeting-50` 就是 50 条问候变体）。
- **签名档**：Bruce Wan / Sales Manager / Taizhou Eternal Hydraulic / +86-15067697502 / `sale11@xjetl.com` / www.xjetl.com / 公司地址。→ 这就是当前 `Reply-To: sale11@xjetl.com` 的由来，可直接作为我们的 `signatureText`。
- **邮件头细节**：`<ReplyTo><email>sale11@xjetl.com</email></ReplyTo>`、`<List-Unsubscribe>` 字段（空）、`CharSet=UTF-8`。
- **发送统计**：Success/Fault/Other/All 四栏，正好对应我们草稿里要做的"送达率/退信率监控"。

**建议**：把这份实战签名的文案抽出来放进我们插件的 `signatureText` 配置；把 `[%greeting-50]` 等宏结构作为 AI 生成 50 变体的槽位参考。

### 2. `POPSmtp.cfg` 的分域名节奏参数

1&1 对免费邮箱按服务商差异化设定 `max`/`delay`（如 sina max=30/delay=130、163 max=50、gmail max=50、aliyun delay=30），共 65 条。

- **思路值得借鉴**：不同收件域名用不同节奏。
- **不直接搬数字**：这些是免费邮箱限流参数，SES 场景下收件方（Gmail/Hotmail）的信誉判定才是关键。我们当前统一节奏 + warm-up 限量已够用。
- **可选项**：若将来发现某类收件域名到达率特别低，可加"按收件域名降速"规则。

### 3. `List-Unsubscribe` 字段

1&1 任务模板里有 `<List-Unsubscribe>` 邮件头（当前为空）。Gmail/Yahoo 2024 起对批量发件人**强制要求一键退订头**，缺失会增加进垃圾箱概率。

- **建议（可选增强）**：在我们 `smtp_send.py` 里给每封邮件加 `List-Unsubscribe` 头（值可用 `mailto:unsubscribe@xjetl.com` 或一个退订链接）。这是低成本、直接利于进收件箱的改进。

---

## 六、建议的落地顺序（更新）

1. ~~✅ 已实现：错误分类知识库~~（本次完成，`error-classifier.js` + `email_blaster_errors` 工具）。
2. **素材（可直接做）**：把 6 个开发信模板 + 实战签名（sale11@xjetl.com 那套）+ 历史营销图整理成起步素材包。
3. ~~✅ 已实现：实战签名写入 `signatureText` 配置~~（本次完成，去掉了通用 "{{company}} Sales Team" 署名避免重复）。
4. ~~✅ 已实现：`smtp_send.py` 加 `List-Unsubscribe` 头~~（本次完成，值 `mailto:sale11@xjetl.com?subject=unsubscribe`；https 链接会自动加 RFC 8058 一键退订头）。
5. **不做**：宏变换机制（用户用 AI 50 变体）、换 IP / 代理 / 拨号（与 SES 方向相反）。
6. ~~✅ 已实现：SES 真实错误码 + 域名熔断 + 永久黑名单 + 主动式域名限速~~（见第七节）。

已发测试邮件到 `wx714713712a@gmail.com`，验证 Reply-To + 签名 + 退订头三项同时生效。

---

## 七、第二轮彻底复核：从日志里挖出的真问题（本次实现）

> 触发原因：用户指出「发信不能撤销」，要求把 `D:\software\shuangyi` 从头到脚再扒一遍。
> 方法是**不看界面看日志**：统计 `1and1mail/log/*.thr`（约 200 个文件）里每一次真实发送结果。

### 7.1 日志统计出来的硬事实

28297 次成功 / **1412 次失败**，失败码分布：

| SES 错误码 | 次数 | 含义 | 1&1 当时怎么处理 |
|---|---|---|---|
| `FailedOperation.TemporaryBlocked` | **667** | 触发收件服务商限制，SES 对该服务商暂停发信 10 分钟 | 换个账号继续硬发（无效） |
| `FailedOperation.EmailAddrInBlacklist` | 487 | 收件地址在腾讯黑名单 | 记成 `cooldown+48h`，2 天后重试（错的） |
| `FailedOperation.RejectedByRecipients` | 176 | 收件方拒收 | 同上 |
| `FailedOperation.InvalidAttachName` | 33 | 附件名非法 | 原样重试 |
| `FailedOperation.InsufficientBalance` | 15 | **余额不足** | 继续发（全批必败） |
| `FailedOperation.UnsupportMailType` | 7 | 收件域名拼错（`gamil.com`/`gmail.ru`） | 当普通失败重试 |
| 其它 | 200/22/9 | SSL 连接失败 200、桌面图片被移动导致附件丢失 22、连接超时 9 | — |

**关键失败模式**（比错误数量更重要）：667 次 TemporaryBlocked 是**集中爆发**的——
- 09/12 20:20–20:27，7 分钟内对 `@agromh.com` 一个域名轮换 `lun/jiz/kkt` 三个账号连轰 20+ 封，全部被封；
- 09/19 18:35–19:05，对 `masondynamics.com` / `exoticautomation.com` 同样模式。

结论：**多账号轮换绕不过 SES 的「收件域名级」风控**。我们原有的「同一收件人 24h 1 封」只能防重复骚扰，**防不住同一个域名被短时间轰炸**——这正是最该补的缺口。

官方口径核对（腾讯云文档）：TemporaryBlocked = "因触发了对应的收件服务商限制，邮件推送平台会对该服务商发信暂停 10 分钟，10 分钟后自动解除"。

### 7.2 因此新增了三道硬闸（全部带测试）

**① 认得出 SES 的真实错误码**（`lib/error-classifier.js` v2）
原有 1&1 那 62 条错误词**一条都不匹配**这些 SES 码，全部落入 `unknown/none` 被静默忽略。新增 8 条规则（置于最前，带 `sesCode` 字段）：

| SES 码 | 分类 | 动作 |
|---|---|---|
| `TemporaryBlocked` | rate | 该账号降速 + **对该收件域名熔断** |
| `EmailAddrInBlacklist` | recipient | **永久拉黑该地址** |
| `RejectedByRecipients` | recipient | 永久拉黑该地址 |
| `InsufficientBalance` | quota | 停账号（提示充值） |
| `UnsupportMailType` | recipient | 拉黑 + 提示域名拼错 |
| `InvalidAttachName` | transient | 检查配置 |
| `ExceedSendLimit` | spam-content | 暂停本批 |
| `WithOutPermission` | auth | 停账号 |

**② 域名熔断（事后止损）**
命中 TemporaryBlocked 后，把该**收件域名**写入 `domainCircuit`，默认停发 10 分钟（可配）。熔断期内的邮件**推迟而不是丢弃**；10 分钟后自动解除。所有账号共享这一个熔断表，所以「换个账号继续发」不会再发生。

**③ 永久黑名单（不再重复试错）**
被 SES 判为黑名单/无效/域名拼错的地址写入 `blocklist.json`，**永远不再发送**。原来 1&1 用「冷却 +48h」冒充拉黑，48 小时后照样重试同一个死地址，是错的。
可用 `email_blaster_errors action=unblock email=地址` 手动解除（不填 email 则清空）。

**④ 同公司配额 + 自动分批（预防，本次核心）**
同一收件域名在滚动窗口内最多发 N 封，**默认 15 封 / 24 小时 / 每个域名**（`scheduling.domainMaxPerWindow` + `domainWindowHours` 可调）。到上限时该账号本轮**保持 cursor 不动、下轮再发**——只是推迟，不丢信。

更进一步（2026-12 按用户要求加）：**构建队列时就分批**。同一家公司超过 15 个邮箱的，第 1 批（前 15 个）今天发，第 2 批（16–30）排到下一个工作日 09:00，第 3 批（31–45）再顺延一天。批次存 `pending-batches.json`，到期后自动放回账号队列（`flushDueBatchesSync`，tick 里最多每 60 秒检查一次）。`send` 预览会直接列出「今日 N 封 / 后续 M 封，各批哪天几点开始」。

公共邮箱（gmail / outlook / yahoo / qq / 163 等 30 多个）**不算「一家公司」**，不参与同公司配额，否则整批 gmail 客户会被误限速到每天 15 封。

回归测试：`tests/domain-batch.test.mjs`（8 项：第 1 批 15 封、批次按工作日分组、12 个当日发完、公共邮箱豁免、第 16 封被拦、到期自动放回、第 3 批顺延、批次统计）。

### 7.3 顺带确认/排除的东西

- `info/usedsmtp.cfg`：gz 域名统一 `gz-smtp.qcloudmail.com:465 SSL`，pop3 用 110 非 SSL —— 和我们配置一致，无需改。
- `disrepeat.dat`（249KB，纯文本，每行一个邮箱）：1&1 的**已发地址去重库**。**已吸收**为「跨批次永不重复联系」（见第八节）。
- `info/IP.ini`（ip138/sohu/pconline 取本机 IP）、`taskplan.cfg`（换 IP/代理计划）——再次确认与 SES 方向相反，不吸收。
- `info/charset.cfg`（30 种编码）、`info/list.cus` 汉字库、`全球邮件地址搜索/Config/DefaultExcludeKeywordsInURL.cfg`（136 行排除扩展名）——与发信插件无关。
- 附件相关错误（22 次）提醒我们：若将来做附件，发送前必须**预检文件是否存在**。本插件当前不发附件。

### 7.4 验证

`_eb_circuit_test.mjs`：**25 项全部通过**（8 条 SES 分类 + 域名熔断开关 + 黑名单写入/含 sesCode/解除 + 24h 冷却与 25h 放行 + 域名限速触发/不影响其它域名/窗口滑过自动解除/cursor 不丢信 + status 字段）。

`email_blaster_errors` 现在会显示：失败分类统计、停用账号、**域名熔断中列表**、**永久黑名单规模**、本次跳过计数（冷却/熔断/黑名单）。

---

## 八、第三轮：事前闸 + 退信回收（本次实现）

第二轮的三道闸都是**事后**刹车（先失败、再熔断）。1&1 真正值钱的是**事前**能力 + 回收闭环，这轮补上：

### 8.1 逐项对照

| 1&1 的能力 | 我们这轮的做法 | 文件 |
|---|---|---|
| 发送前垃圾词自检（命中就拦） | 本地打分：硬红词/营销软词/垃圾称呼 + 结构特征；模板变量未替换直接 block | `lib/spam-check.js` |
| 退信/退订自动回收（轮询收件箱→关键词→分组） | IMAP 扫描 + 本地 .eml 导入；硬退信/退订写永久黑名单，软退信留给重试 | `lib/bounce-recycler.js`、`lib/imap-client.js` |
| `disrepeat.dat` 已发去重库 | `contacted.json` 台账，`repeatPolicy=forever` 时整批跳过；从 `sent.ndjson` 自动回填 | `lib/scheduler.js` |

### 8.2 与 1&1 的差异（要说明白的）

- **退信通道不一样**：SES 的退信走 **SNS 通知**，不会回到发件箱。所以 `scan` 只能捞到「回复型退信」和真人退订；要 100% 覆盖退信，必须订阅 SES SNS（或让收信账号把退信通知转发过来）。这一点 1&1 不存在，因为它是直接发信、退信回自己箱。
- **自检是本地词表**：粗筛，不做 SPF/DKIM/DMARC 与内容指纹校验；`block` 级不发，`warn` 级照发。
- **永不重复联系是「成功过就永久跳过」**：包含历史 `sent.ndjson` 里所有成功地址；想重新联系某个客户，用 `email_blaster_errors action=unblock` 只能解黑名单，台账需人工删 `contacted.json` 里那条。

### 8.3 验证

```
node tests/spam-check.test.mjs        # 6 passed
node tests/bounce-recycler.test.mjs   # 8 passed
node tests/scheduler-gates.test.mjs   # 6 passed
```

另做了端到端实测：`email_blaster_spam_check` 单封（pass/block 两种）与 `queue=true`；`email_blaster_recycle action=import` 用一封合成 SES 硬退信实测 → 成功识别 `bounce-test@example.com` 并写入黑名单（随后 `errors action=unblock` 清除）。

---

## 附：资料清单（供复查）

- `macro.ini`（13297 行宏库）、`install.macro`
- `1and1mail/info/emailmessage.cfg`（62 错误词 + relations）、`emailmessage2.cfg`（分服务商方案）、`usedsmtp.cfg`、`mxsmtp.cfg`、`POPSmtp.cfg`、`IP.ini`
- `1and1mail/Template/开发信/`（6 模板）、`Template/系统`、`Template/软件`、`Template/工资条`
- `1and1mail/task/{draft,sent,attachments}/`、备份 zip（`1and1mail/backup/`，2025-08 至 2026-12 每日快照）
- `taskplan.cfg`（换 IP 计划）、`router.ini`（路由器换 IP）、`dll/AutoIP.dll`
- `全球邮件地址搜索/Extractor.exe`（找客户工具，另案）
- `editor/ckeditor.js` + `edge-editor.html`（HTML 邮件编辑器）
