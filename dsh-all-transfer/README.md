# DSH All Transfer

把一台 DSH 电脑上的**全部插件**（包括商店装的、自创的本地 link/file 插件）、
免费模型数据（`our-free-model`）、召回索引和**账号密钥**（`.credentials.yaml` /
`web-login` / `agy-accounts`）打包，上传到一个 **私有 GitHub 仓库**；
在另一台电脑上下载解包，按说明归还，即可免去重配。

与 `dsh-one-pack` 的区别：one-pack 只认 npm/git 源的插件，遇到 `link:`/`file:`
的自创本地插件会跳过；本插件直接读取 profile 的已安装清单，把这些本地插件
的真实目录也一并打包，因此能覆盖 `dsh-our-free-model` 这类"配置好了免费模型、
网上没有源"的插件。

## 安全须知（务必先读）

- 上传内容**包含明文 API 密钥**。仓库必须是 **Private**；插件在 push 前会校验
  `private` 标志，不是私有就拒绝上传。
- GitHub token 只保存在本机 credentials，不写进仓库、不回显。需要 classic token
  并勾选 `repo` 权限。
- 家里电脑同样要可信。U 盘明文备份用完请删除。

## 用法

### 办公室电脑（上传）

1. 安装本插件后，打开左侧栏「全量迁移」面板。
2. 填入 GitHub classic token（或点「去 GitHub 生成 Token」），点「自动创建私有仓库」
   （或手动填 `owner/repo` 后点保存）。
3. 点「预览」确认要打包的插件清单和数据量。
4. 点「上传全部」，等待完成。

也可以用 agent 工具：`all_transfer_setup` → `all_transfer_sync {direction:"push", phase:"preview"}` →
`all_transfer_sync {direction:"push", phase:"execute"}`。

### 家里电脑（取回）

1. 先安装 DSH 和同一批插件的**公共依赖**（让 `node_modules` 骨架存在），本插件也装上。
2. 在面板里用同一个 token 和同一个私有仓库配置好。
3. 点「下载到暂存目录」。文件只解包到 `~/.dsh/all-transfer-restored`，**不会覆盖**
   现有插件。
4. 按 `docs/DETAIL.md` 把暂存目录里的文件手动归位，重启 DSH。

## 许可

MIT。GitHub 客户端代码来自 dsh-github-sync（MIT），见 NOTICE。
