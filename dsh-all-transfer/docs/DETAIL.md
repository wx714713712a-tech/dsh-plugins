# All Transfer · 详细说明

## 打包了什么

上传前会扫描 profile（`~/.dsh/profiles/<profile>/package.json`）里声明的**已安装插件清单**
（`dependencies` + `dsh.profile.bundles`），只打包这些包，不会把 `node_modules` 里
上百个传递依赖也塞进去。每个包分成三类：

1. **插件** `plugins/<包名>-NN.json.gz`
   - 从 `node_modules/<包名>` 解引用（`realpath`）后的真实目录读取所有普通文件。
   - 跳过 `node_modules`、`.git`、`.cache`、符号链接，避免递归和重复。
   - blob 内路径形如 `profiles/desktop/node_modules/<包名>/...`（相对 `~/.dsh`）。
   - 单个压缩分片目标上限 32MB，超过 24MB 的单个文件跳过（运行时可自动重建的大文件）。
2. **数据** `data/bundle-NN.json.gz`
   - `our-free-model/` 全部文件（免费模型渠道配置就在这里）。
   - `storages/recall-index.db*`（召回索引）。
   - `profiles/<profile>/.dsh-market/state.json`（插件市场状态：收藏、屏蔽、
     分组、停用、备注、免提醒）。
3. **密钥** `secrets/bundle-NN.json.gz`
   - `.credentials.yaml`、`web-login/`、`agy-accounts/`。**明文 API key 在此。**

远端仓库还会写入 `all-transfer.json`（清单：每个 blob 的路径、字节数、sha256）和
`README.md`。每次 push 是一个原子提交，覆盖上一次备份。

## 安全设计

- push 前调用 GitHub API 读取仓库 `private` 字段：**不是私有仓库直接拒绝上传**。
- token 存在 credentials 的 `ALL_TRANSFER_GITHUB_TOKEN`（回退 `GITHUB_TOKEN`），
  不写进 `~/.dsh/all-transfer/state.json`，不回显到面板或日志。
- pull 只解包到 `~/.dsh/all-transfer-restored/`，**不触碰现有 `node_modules`**，
  因此不会破坏家里电脑当前可用环境。

## 家里电脑归还步骤

1. 家里电脑先装好 DSH，并装上本插件（公共依赖可用在线安装先补齐）。
2. 面板里用同一个 token、同一个私有仓库配置好，点「下载到暂存目录」。
3. 打开 `~/.dsh/all-transfer-restored/`，会看到：

   ```
   profiles/<profile>/node_modules/<包名>/...   # 各插件真实文件
   our-free-model/...                            # 免费模型数据
   storages/recall-index.db*                     # 召回索引
   profiles/<profile>/.dsh-market/state.json      # 市场收藏/屏蔽/分组/停用
   .credentials.yaml                             # 账号密钥（明文，注意保管）
   web-login/...  agy-accounts/...
   ```

4. **网络源插件**（package.json 里是版本号，如 `dsh-better-sidebar: 0.33.0`）：
   建议直接在 DSH「设置 → 插件」按名字在线重装，版本一致最简单；不必手动拷。
5. **本地 link/file 插件**（如 `dsh-our-free-model`、`dsh-recall`、
   `@local/workspace-file-curator`、`@dsh-local/view-…`）：
   - 把暂存目录里对应插件的整个文件夹拷到家里电脑的目标位置。
   - 如果原 `package.json` 里是 `link:C:/Users/win/...` 这样的**绝对路径**，
     家里用户名/盘符不同，需要把路径改成家里机器的实际位置，再在 profile 目录
     执行 `pnpm install` 重建链接。
   - 若是 `file:` 指向的 tgz 或目录，把它放到家里对应位置后同样重装。
6. 把 `our-free-model/` 和 `storages/recall-index.db*` 覆盖到 `~/.dsh/` 对应位置
   （覆盖前先备份家里原有文件）。
7. 把 `profiles/<profile>/.dsh-market/state.json` 覆盖到家里的
   `~/.dsh/profiles/<profile>/.dsh-market/`（先关掉 DSH 再拷，避免被回写覆盖），
   收藏、屏蔽、分组、停用状态即可带过去。
8. 把 `.credentials.yaml`、`web-login/`、`agy-accounts/` 覆盖到 `~/.dsh/`
   （这会接管家里的登录态与 API key，确认这台电脑可信）。
9. 重启 DSH，检查左侧栏插件与免费模型渠道是否正常。

## 边界与限制

- 会话记录、skills 不在本插件范围内（skills 走 junction 单一真源，另用 U 盘或
  one-pack 同步）。
- 单个大于 24MB 的文件会被跳过（例如某些随插件分发的超大运行时），这类文件通常由
  插件首次启动自动重建。
- `all-transfer.json` 里含 sha256，可用于校验解包完整性。
