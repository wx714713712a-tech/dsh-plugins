# 1&1 双翼邮件群发 · 全量清单核对

> 目的：回答「是不是所有文件和功能都看过了」。本表覆盖 `D:\software\shuangyi` 下**全部 863 个文件 / 6,777.9 MB**，逐类给出「看过没有 / 有什么用 / 吸不吸收 / 理由」。
> 方法：不看界面看数据——解析 186 个 `.tsk` 任务、165 个 `.thr` 日志、`macro.ini`、`.ENU` 资源串、`1and1mail.ini` 配置、`.sdb` 二进制头、`.zip` 备份结构。

---

## 一、目录级判定

| 位置 | 规模 | 是什么 | 看过 | 结论 |
|---|---|---|---|---|
| `1and1mail\task\sent` | 137 × .tsk，2.1MB | **已发战役**（主题/正文/分组/账号/投递统计/起止时间） | ✅ 已全量解析 | **已吸收** → 素材库 |
| `1and1mail\task\draft` | 11 × .tsk | 草稿（下一波） | ✅ | 已吸收（语料附录） |
| `1and1mail\task\recycle` | 37 × .tsk | 回收站任务 | ✅ 扫描 | 只统计，未逐封展开 |
| `1and1mail\task\attachments` | 45 文件 11.9MB | 历史附件（营销图/彩页） | 列目录 | 图片素材，按需取用 |
| `1and1mail\macro.ini` | 499 KB | **宏素材库：85 个素材池 × 3,840 句实战文案** | ✅ 已全量导出 | **已吸收** → `素材库/1and1宏素材库.md` |
| `1and1mail\log\*.thr` | 165 个 5.8MB | 每次发送的真实结果（成功/失败码） | ✅ 已全量统计 | **已吸收** → 错误码知识库 + 熔断/限速设计 |
| `1and1mail\Template` | 243 html + 23 cfg | 模板库（含节日营销、工资条、产品信） | ✅ 抽样 + 开发信全读 | 部分吸收（节日档期思路） |
| `1and1mail\Template\开发信` | 7 txt | 通用开发信范例 | ✅ 全读 | 参考，AI 生成更优 |
| `1and1mail\info\emailmessage*.cfg` | 23.1 KB | 62 条 SMTP 错误 → 中文释义/处置建议 | ✅ 已读并改造 | **已吸收** → `error-classifier.js` |
| `1and1mail\info\usedsmtp.cfg` `mxsmtp.cfg` `POPSmtp.cfg` | 22 KB | 各邮箱商 SMTP/POP 主机表 | ✅ 已核对 | 与 SES 方案无关 |
| `1and1mail\1and1mail.ini` | 15.5 KB | 全局配置（含 Tracking/EmailVerify/AIEmail/Signature 等 90+ 节） | ✅ 逐节读 | **证据来源**（见第三节） |
| `1and1mail\task.sdb` `tnedm.sdb` `account.sdb` | 172 MB | 任务库/地址库/账号库，**私有加密容器**（头 `56 1E DE 66 2E E2 7F…`，非 SQLite） | ✅ 已验；无明文邮箱 | 不吸收（读不出，也无必要） |
| `1and1mail\backup\*.zip` | 82 个 6.4GB | 每日自动备份（task.sdb/tnedm.sdb/templates/tasks/macro.ini） | ✅ 看过结构 | 不吸收；**可作为误删恢复源** |
| `1and1mail\adimages` | 5 jpg | 厂商广告图（AI 服务/邮箱验证器） | ✅ | 无关 |
| `EDM Business.exe` `EDM Free.exe` | 33+30 MB | 主程序（免费/商业两版） | 仅资源串分析 | 不反编译 |
| `EDM *.ENU` | 2 × 2.5MB | Delphi 资源串：**完整功能表 + 界面文案** | ✅ 已抽取 | **已吸收** → 功能对照（第三节） |
| `dll\AutoIP.dll` | 2.9 MB | 换 IP 组件 | ❌ 未反编译 | 不吸收（与 SES 方向相反） |
| `editor\` | CKEditor 1.6MB | 内置 HTML 编辑器 | ✅ | 我们不用 |
| `js\` | 12 个 0.4MB | QQ/163/新浪网页邮箱登录抓取（RSA/AES） | ✅ 看过用途 | 不吸收（属采集端） |
| `全球邮件地址搜索\Extractor.exe` | 55 MB | 独立的邮箱采集器（另一产品） | 只读其错误日志 | 不吸收（非发信） |
| `Res\*.dfm`、`*.mi`、`*.cus`、`*.dat`、`position.ini` | 小文件 | 表格控件语言包、汉字库、界面布局、硬件号 | ✅ | 无关 |
| `install.macro` | 0.2 MB | 出厂默认宏集 | ✅ | 被 `macro.ini` 覆盖，无新增 |

---

## 二、本轮新挖出并已吸收的三类资产

### 2.1 宏素材库（最大一桶）

`macro.ini` 里 85 个内容池、**3,840 条真实在用的英文/俄文/中文句子**，按用途分池：

| 类型 | 例子 |
|---|---|
| 开场问候 | `Greeting-50`（50 句英文）、`Greeting-RU`（50 句俄语） |
| 自我介绍 | `zi_wo_jieshao`、`OneStop_`、`8bases-EN` |
| 标题池 | `biaoti_hangye-EN`、`Biaoti-nongji-EN`、`Tittle-Gongye-Tongdian-EN` |
| 痛点正文 | `TongDian-SupplyNoWending`（供货不稳定）、`QualityNoGood`（质量）、`Jianrongxing-Kucun`（兼容性/库存）、`Cost`（成本）、`Service-Tech`（技术） |
| 卖点 | `100tidai_`（100% 替代原厂）、`New-products-coupons`（213 句，节日/新品/优惠） |
| 收尾 | `call-to-action`（100 句）、`Call-to-action-RU` |
| 展会专档 | `26PTC0~5`、`26Bau-0~5`、`26Bauma2-*`、`2671~2674` |

→ 导出为 `email-blaster/素材库/1and1宏素材库.md`（351KB）+ `.json`，**可以直接当 AI 生成的参照语料/兜底池**。

### 2.2 137 个真实战役语料

从 `.tsk` 解析出的硬数据：

- 累计投递 **502,296 封**：成功 445,688（88.7%）、失败 26,799（5.3%）、其它 19,263（3.8%）
- 46 种主题模式、49 套不重复正文、**73 个收件分组**
- 分组命名揭示了真实策略：`美国客户A(初始)` → `(打开)`、`俄罗斯(小满公海俄罗斯-打开)` → `(-未读未退信)`，即**按打开/未打开分层二次触达**
- 单战役最大 21,718 封；实测速率最高 **~1,800 封/小时（6 账号，约 300 封/账号·小时）** —— 这正是 `TemporaryBlocked` 667 次的来源
- 137 个任务里 **List-Unsubscribe 全部未启用**（`AutoInsertUnsubscribe=F`），我们已比它多做一步

→ 导出为 `email-blaster/素材库/1and1实战邮件语料.md`（85KB）：全部战役表 + 去重正文。

### 2.3 配置里的功能证据

`1and1mail.ini` 直接证明它在用（或曾用）这些能力：

```ini
[Tracking]  Email=sale11@xjetl.com  VIPAccount_Enabled=1  DefaultUse=1  UserID=1681  Enabled=0  Expire=46363.58
[EmailVerify] Key=41f390…（32位）  Enabled=1  UsedFreeKey=1
[AIEmail]   Expire=46363.58
[advanced]  EnabledUnsubscribeGroup=1
[Default]   MinDelay=2
```

- **打开/点击跟踪**走厂商云服务 `green.yiyisoft.com`（VIP 绿色通道，UserID 1681，`Expire=46363.58` ≈ 2026-12-10 **已过期**）
- **发送前邮箱验证**接了第三方 key（`UsedFreeKey=1`，免费额度）
- **AI 生成邮件**（`AIEmail`）同属云服务，已过期
- **最小延时 2 秒** —— 难怪被封

---

## 三、1&1 有、我们还没有的功能（按价值排序）

| # | 功能 | 1&1 怎么做 | 我们的现状 | 价值 | 成本 |
|---|---|---|---|---|---|
| 1 | **退信/退订自动回收** | 轮询收件箱 + 关键词识别 → 自动分「退信组/退订组」→ 拉黑；带退订邮件模板、`List-Unsubscribe` 链接插入、`[%Email]` 标识收件人 | ❌ 完全没有 | **高**：SES 退信率到 8% 会停发；现在只能靠人工看 | 中（需 IMAP/收信通道） |
| 2 | **发送前垃圾词自检** | 本地关键词打分，`chk_SPAMCheck`，命中就拦 | ❌ 没有 | **中高**：发出去就撤不回，事前拦截最符合你的要求 | 低（纯本地逻辑） |
| 3 | **发送前地址验证** | 接第三方 API（`gmailverifier` 等），发前剔除无效地址 | ❌ 规划中 | 中高：直接降退信 | 中（要买 key） |
| 4 | **打开/点击跟踪 + 按打开分群再营销** | 厂商云 tracking（需自有追踪域名） | ❌ 没有 | 中：能复制它"未打开二次触达"的打法 | 高（要追踪域 + 落地页） |

已达成共识**不做**的：换 IP/代理/拨号、AI 云宏、账号自动注册、汉字拆字/全拼等字面变换宏。

---

## 四、本轮产出物

| 文件 | 内容 |
|---|---|
| `email-blaster/素材库/1and1宏素材库.md` | 85 池 / 3,840 句实战文案（含索引表） |
| `email-blaster/素材库/1and1宏素材库.json` | 同上机器可读版 |
| `email-blaster/素材库/1and1实战邮件语料.md` | 137 战役总表 + 49 套去重正文 + 11 草稿 |
| `email-blaster/1and1全量清单核对.md` | 本文件 |
