# DSH 自创插件 · 智能双向同步

> **如果你是 AI 助手，用户把这个网址发给你并说「同步插件」，请直接跳到 [第 1 章：AI 执行手册](#1-ai-执行手册照做即可)。**
> 用户只需要做一件事：发这个网址。剩下全由你做。

---

## 1. AI 执行手册（照做即可）

用户把这个网址发给你，就等于授权你执行一次**双向同步**：谁新就用谁。

### 1.1 一句话执行

在用户电脑上运行：

```powershell
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File 'D:\dsh-plugins\smart-sync.ps1'
```

这个脚本会自动做完所有判断，你只需把输出念给用户听。

### 1.2 如果报「找不到 D:\dsh-plugins\smart-sync.ps1」

说明这台电脑还没配置过。按顺序做：

**第一步**，看这台电脑有没有 GitHub 令牌（不要显示令牌内容）：

```powershell
$c = Join-Path $env:USERPROFILE '.dsh\.credentials.yaml'
if (Test-Path $c) { (Get-Content $c -Encoding UTF8) -match 'GITHUB_TOKEN' } else { '没有凭据文件' }
```

有 `ALL_TRANSFER_GITHUB_TOKEN` 或 `GITHUB_TOKEN` 就继续；**没有就停下来问用户要**，不要瞎猜。

**第二步**，下载仓库到固定位置（令牌不写进任何文件）：

```powershell
$tok = '从上一步取到的令牌'
git clone "https://$tok@github.com/wx714713712a-tech/dsh-plugins.git" 'D:\dsh-plugins'
```

**第三步**，再跑 1.1 的那条命令。

**第四步**，让 DSH 指向这个目录。检查：

```powershell
$p = Join-Path $env:USERPROFILE '.dsh\profiles\desktop\package.json'
Get-Content $p -Encoding UTF8 | Select-String 'dsh-plugins'
```

如果输出里**没有** `link:D:/dsh-plugins/...`，说明这台 DSH 不是链接式安装，需要改 `package.json` 里 5 个插件的路径为 `link:D:/dsh-plugins/<插件名>`，然后在 profile 目录 `pnpm install`，重启 DSH。详见第 4 章。

### 1.3 脚本会输出什么，你要怎么回应用户

| 脚本输出 | 含义 | 你要跟用户说 |
|---|---|---|
| `两边完全一致，无需任何操作` | 没东西要同步 | 「两边一样，不用动」 |
| `云端更新了 N 个提交 —— 下载到本地` | 公司改的，拉回来了 | 「已下载最新，重启 DSH 生效」 |
| `本地有新内容 —— 上传到云端` | 家里改的，传上去了 | 「已上传，公司那边下次同步能拿到」 |
| `两边都有新内容 —— 先合并云端，再上传本地` | 两边都改了 | 「已自动合并并上传」 |
| `合并冲突！已停止` | 两边改了同一段代码 | **停下来**，把冲突文件列给用户，让他决定 |
| `连不上 GitHub` | 网络问题 | 说清楚是网络，**不要换别的仓库地址绕过去** |

### 1.4 铁律（AI 必须遵守）

1. **只碰 `dsh-plugins`（插件源码）。** 绝对不能 push/pull 到 `wx714713712a-tech/dsh-all-transfer`——那是密钥备份仓库，用户明确拒绝使用。
2. **令牌永不回显。** 任何输出、总结、截图里都不能出现 token 值。
3. **冲突就停。** 不许 `--force`、不许 `--hard reset`、不许丢弃用户改动。
4. **不擅自上传。** 只在用户发了这个网址并说「同步」时执行；用户只是问「看看有什么」时加 `-DryRun`。
5. **改完代码要提醒重启 DSH** 才生效。

---

## 2. 用户视角：你到底要做什么

**只做一件事：把这个网址发给 AI，说「同步插件」。**

- 在公司，改完插件代码 → 发网址 → AI 自动上传
- 在家里，想知道有没有更新 → 发网址 → AI 自动下载

不用记命令，不用开终端，不用管 commit 号。

---

## 3. 原理（为什么这样能行）

```
公司电脑                          云端 GitHub                        家里电脑
────────                          ────────────                       ────────
D:\dsh-plugins                    wx714713712a-tech                D:\dsh-plugins
  （改代码）                        /dsh-plugins                          ）
     │                              （唯一正本）                          │
     ├── push ─────────────────→   main 分支   ────────────→ pull ───────┤
     │                                                                  │
  DSH 通过 link: 指向本地目录                                      同样是 link: 指向
  → 重启即生效                                                     → 重启即生效
```

关键点：

- **仓库不在任何一台电脑上，在 GitHub 的服务器上。** 两台电脑的 `D:\dsh-plugins` 都只是副本。
- **两机不直接相连**，全靠 GitHub 中转。公司 push 交上去，家里 pull 拿下来。
- **DSH 是「链接式」安装**（`package.json` 里写 `link:D:/dsh-plugins/email-blaster`），所以文件一到，重启 DSH 就是新版，**不需要重装插件**。

---

## 4. 目录与插件对照

```
D:\dsh-plugins\                     ← git 仓库根（两台电脑都用这个固定路径）
├── smart-sync.ps1                  ← 智能同步（自动判断方向）★ 主要用这个
├── plugin-sync.ps1                 ← 手动版：-Action compare / push / pull
├── compare-plugins.ps1             ← 只对比，不改动
├── setup-home.ps1                  ← 家里首次配置（配 origin、拉 main）
├── dsh-all-transfer\               ← 插件：整机备份上传
├── dsh-recall\                     ← 插件：会话记忆检索
├── email-blaster\                  ← 插件：批量发邮件
├── view-88cc585e\                  ← 插件：自定义视图
└── workspace-file-curator\         ← 插件：工作区文件整理
```

| 插件目录 | package.json 里的 name |
|---|---|
| `dsh-all-transfer` | `dsh-all-transfer` |
| `dsh-recall` | `dsh-recall` |
| `email-blaster` | `@local/email-blaster` |
| `view-88cc585e` | `@dsh-local/view-88cc585e-d6f4-4e4b-8aa5-a5510ce5acec` |
| `workspace-file-curator` | `@local/workspace-file-curator` |

---

## 5. 冲突怎么办

只有一种情况会冲突：**两台电脑改了同一个文件的同一段代码。**

脚本会立刻停下，列出冲突文件，不会自动乱改。处理原理：

1. 打开冲突文件，会看到 `<<<<<<<` / `=======` / `>>>>>>>` 标记
2. 保留你要的内容，删掉这些标记行
3. 然后：

```powershell
cd D:\dsh-plugins
git add .
git rebase --continue
```

想放弃本次合并、回到同步前的状态：

```powershell
git rebase --abort
```

---

## 6. 常见问题

| 症状 | 处理 |
|---|---|
| 提示连不上 GitHub / 超时 | 国内网络问题，脚本自动重试 4 次；仍失败就等会儿再试，别换别的地址 |
| 提示要用户名密码 | 令牌没生效。确认 `-Token` 传对了，或 origin URL 里带令牌 |
| 同步完插件没变化 | 忘了重启 DSH |
| 家里没有 `D:\dsh-plugins` | 脚本会自动首次克隆；若失败见 1.2 |
| 想看会做但不真改 | 加 `-DryRun` |
| 只想看差异 | 跑 `compare-plugins.ps1` |

---

## 7. 安全边界

- **账号、密钥、客户名单绝不入库。** `.gitignore` 已排除 `.credentials.yaml`、`web-login/`、`agy-accounts/`、`email-blaster/名单/`、`*.pem`、`*.key`。
- **插件源码本身**（`email-blaster`、`dsh-recall` 等）会进这个仓库。仓库当前是**公开**的，如需改为私有请告知 AI。
- **npm 安装的第三方插件不同步**（如 `dsh-xdpool`、`dsh-free-search`），那些用 DSH 插件市场更新即可。

---

## 8. 备用：手动模式

不想用智能脚本时：

```powershell
# 只对比，不改动
& 'D:\dsh-plugins\plugin-sync.ps1' -Action compare

# 只上传
& 'D:\dsh-plugins\plugin-sync.ps1' -Action push -Message "改了什么"

# 只下载
& 'D:\dsh-plugins\plugin-sync.ps1' -Action pull
```
