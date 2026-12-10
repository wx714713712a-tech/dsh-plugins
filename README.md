# DSH 自创插件 · Git 双向同步

用 Git 同步**你自己写的插件**，实现两台电脑的真正双向合并。

## 和 all-transfer 的区别

| | all-transfer（打包） | 本方案（Git） |
|---|---|---|
| 同步方式 | 整包覆盖 | **按行合并** |
| 公司改 A 部分、家里改 B 部分 | ❌ 互相覆盖 | ✅ 两边都保留 |
| API 额度 | 每次 11-37 次 | **不占 REST 额度**（走 git 协议） |
| 历史记录 | 只有最近一版 | 完整 commit 历史，可回滚 |
| 适合内容 | 全部插件+数据+密钥 | 只同步自创插件源码 |

**两者不冲突**：all-transfer 管"整机迁移/备份"，本方案管"自创插件协同开发"。

## 目录结构

```
D:\dsh-plugins\              ← git 仓库根
├── .gitignore
├── dsh-all-transfer\
├── email-blaster\
├── workspace-file-curator\
└── view-88cc585e\
```

DSH 通过 `link:` 指向这些目录，改完代码重启 DSH 即生效，无需重新安装。

## 仓库与分支

- 仓库：`wx714713712a-tech/dsh-all-transfer`
- 分支：**`plugins`**（源码）
- `main` 分支保留 all-transfer 的打包备份，**两者互不干扰**

## 日常用法

### 每次开工前：先拉取

```powershell
cd D:\dsh-plugins
powershell -ExecutionPolicy Bypass -File .\sync-pull.ps1
```

### 每次改完：提交并推送

```powershell
cd D:\dsh-plugins
powershell -ExecutionPolicy Bypass -File .\sync-push.ps1 -Message "改了邮件插件的发送逻辑"
```

## 冲突怎么办

如果两台电脑**改了同一个文件的同一段代码**，拉取时会提示冲突：

```
CONFLICT (content): Merge conflict in email-blaster/lib/smtp-send.js
```

处理方法：

1. 打开那个文件，会看到这样的标记：
   ```js
   <<<<<<< HEAD
   家里的版本
   =======
   公司的版本
   >>>>>>> origin/plugins
   ```
2. 手动保留你要的（或两段都留），删掉 `<<<<<<<`、`=======`、`>>>>>>>` 这些行
3. 然后：
   ```powershell
   git add .
   git commit -m "解决冲突"
   git push
   ```

`sync-pull.ps1` 遇到冲突会**停下来并明确告诉你哪些文件冲突**，不会自动乱改。

## 重要原则

1. **同一个插件，尽量别在两台机器上同时改同一个文件**
   - 改不同文件 → git 自动合并，没问题
   - 改同一文件的不同位置 → 通常也能自动合并
   - 改同一文件的同一段 → 会冲突，需手动选择

2. **账号/密钥绝不入库**
   - `.gitignore` 已排除 `.credentials.yaml`、`web-login/`、`agy-accounts/`
   - 两台电脑各自登录各自的账号

3. **npm 装的插件不同步**
   - 如 `dsh-xdpool`、`dshmarket`、`dsh-free-search` —— 这些是别人做的，用 DSH 插件市场更新即可

## ⚠️ 国内网络注意事项（本机实测）

**问题 1：git 提示要用户名密码**
`http.extraHeader` 方式在本机不生效，必须把 token 内嵌进 remote URL：
```powershell
git remote set-url origin https://<你的token>@github.com/wx714713712a-tech/dsh-all-transfer.git
```

**问题 2：连 GitHub 经常超时/DNS 失败**
本机实测需要强制 HTTP/1.1：
```powershell
git config http.version HTTP/1.1
```
（已在本仓库配置好）

**问题 3：推送偶尔失败**
国内直连不稳，重试几次通常就能成功。`sync-push.ps1` 已内置失败提示。

> 对比：GitHub REST API（all-transfer 用的）很稳（788ms），但 git 协议走的是不同端口/路径，
> 更容易被干扰。两者可以并存：大文件备份用 all-transfer，代码同步用 git。

## 首次在公司电脑上配置

1. 装好 Git for Windows
2. 把仓库克隆到同样的固定位置：
   ```powershell
   cd D:\
   git clone -b plugins https://github.com/wx714713712a-tech/dsh-all-transfer.git dsh-plugins
   ```
3. 编辑 `%USERPROFILE%\.dsh\profiles\desktop\package.json`，把 4 个自创插件的 `link:` 路径改成 `D:/dsh-plugins/xxx`
4. 在 profile 目录执行 `pnpm install`
5. 重启 DSH
6. 把 `sync-pull.ps1` / `sync-push.ps1` 拷到 `D:\dsh-plugins\`

> 提示：克隆时如果提示要密码，用 GitHub token 当密码（或用 Git Credential Manager 登录一次）。

## 文件说明

| 文件 | 作用 |
|---|---|
| `sync-pull.ps1` | 拉取并合并远端更新（冲突时停下提示） |
| `sync-push.ps1` | 提交本地改动并推送 |
| `.gitignore` | 排除缓存、密钥、依赖 |
| `README.md` | 本文件 |
