<#
  smart-sync.ps1  —  一条命令搞定「谁新就用谁」

  用法：
    & 'D:\dsh-plugins\smart-sync.ps1'            # 自动判断：云端新→下载，本地新→上传，一样→不动
    & 'D:\dsh-plugins\smart-sync.ps1' -DryRun    # 只看会做什么，不真改
    & 'D:\dsh-plugins\smart-sync.ps1' -Token 'xxx'   # 首次在家用（自动创建 D:\dsh-plugins）

  安全约束（写死，勿改）：
    - 只操作 dsh-plugins（插件源码），绝不 push/pull 到 dsh-all-transfer（密钥备份仓库）。
    - 令牌只从本地取，输出里永不显示。
    - 冲突时立刻停下，不覆盖任何一方改动。
#>
[CmdletBinding()]
param(
  [string]$RepoDir = 'D:\dsh-plugins',
  [string]$RepoUrl = 'https://github.com/wx714713712a-tech/dsh-plugins.git',
  [string]$Branch  = 'main',
  [string]$Token,
  [string]$Message,
  [switch]$DryRun
)

$ErrorActionPreference = 'Continue'
$env:GIT_TERMINAL_PROMPT = '0'

function Say-Step($m){ Write-Host "  $m" -ForegroundColor Cyan }
function Say-Ok($m){ Write-Host "  [OK] $m" -ForegroundColor Green }
function Say-Warn($m){ Write-Host "  [!] $m" -ForegroundColor Yellow }
function Say-Bad($m){ Write-Host "  [X] $m" -ForegroundColor Red }
function Say-Info($m){ Write-Host "  $m" -ForegroundColor Gray }

Write-Host ''
Write-Host '=== DSH 插件智能同步（自动判断方向）===' -ForegroundColor White
Write-Host ''

# ---------- 1. 找令牌（不回显） ----------
function Resolve-Token {
  if ($Token) { return $Token }
  if ($env:GITHUB_TOKEN) { return $env:GITHUB_TOKEN }
  if (Test-Path (Join-Path $RepoDir '.git')) {
    $u = git -C $RepoDir remote get-url origin 2>$null
    if ($u -and $u -match '@') {
      $t = ([uri]$u).UserInfo -split ':' | Select-Object -Last 1
      if ($t) { return $t }
    }
  }
  $cred = Join-Path $env:USERPROFILE '.dsh\.credentials.yaml'
  if (Test-Path $cred) {
    $txt = [System.IO.File]::ReadAllText($cred, [System.Text.Encoding]::UTF8)
    $cands = @()
    foreach ($line in ($txt -split "`n")) {
      if ($line -match '^\s*(GITHUB_TOKEN|ALL_TRANSFER_GITHUB_TOKEN|ONE_PACK_GITHUB_TOKEN)\s*:\s*(\S+)') {
        $cands += [pscustomobject]@{ Name = $matches[1]; Value = $matches[2].Trim().Trim("'").Trim('"') }
      }
    }
    # 凭据文件里可能同时存在多个 GitHub 令牌，其中有的已失效（401）。
    # 按"能真正通过 GitHub 鉴权"的顺序挑第一个可用的，不盲信文件顺序。
    $order = @('ALL_TRANSFER_GITHUB_TOKEN', 'GITHUB_TOKEN', 'ONE_PACK_GITHUB_TOKEN')
    foreach ($name in $order) {
      foreach ($c in $cands) {
        if ($c.Name -ne $name -or -not $c.Value) { continue }
        try {
          $r = Invoke-WebRequest -Uri 'https://api.github.com/user' -TimeoutSec 20 `
                 -Headers @{ 'User-Agent' = 'dsh-smart-sync'; 'Authorization' = ('token ' + $c.Value) }
          if ($r.StatusCode -eq 200) { return $c.Value }
        } catch { }
      }
    }
  }
  return $null
}

$tok = Resolve-Token
if (-not $tok) { Say-Bad '找不到 GitHub 令牌。请用 -Token "你的令牌" 再跑一次。'; exit 1 }
$authUrl = $RepoUrl -replace 'https://', "https://${tok}@"
Say-Ok '已取得 GitHub 令牌（不显示）'

# ---------- 2. 仓库不存在则首次克隆 ----------
if (-not (Test-Path (Join-Path $RepoDir '.git'))) {
  Say-Step "本地没有仓库，正在首次下载到 $RepoDir ..."
  if ($DryRun) { Say-Warn '（演练模式）本应执行 git clone'; exit 0 }
  $clone = git clone $authUrl $RepoDir 2>&1
  if ($LASTEXITCODE -ne 0) { Say-Bad '克隆失败：'; $clone | ForEach-Object { Write-Host "     $_" -ForegroundColor Red }; exit 1 }
  Say-Ok '首次下载完成'
  Say-Info '提示：DSH 若仍是旧安装方式，需要指向该目录或重装插件。'
  Write-Host ''
  exit 0
}

Push-Location $RepoDir
try {
  # ---------- 3. 拉云端最新（带重试） ----------
  Say-Step "连接 GitHub（$Branch 分支）..."
  $fetched = $false; $lastOut = $null
  for ($i = 1; $i -le 4; $i++) {
    if ($i -gt 1) { Say-Info "网络重试 $i/4 ..."; Start-Sleep -Seconds 4 }
    $lastOut = git fetch --no-tags $authUrl $Branch 2>&1
    if ($LASTEXITCODE -eq 0) { $fetched = $true; break }
  }
  if (-not $fetched) {
    Say-Bad '连不上 GitHub（网络问题），本次未做任何改动。'
    if ($lastOut) { $lastOut | ForEach-Object { Write-Host "     $_" -ForegroundColor Red } }
    exit 1
  }
  Say-Ok '已连上 GitHub'

  $remoteHead = (git rev-parse FETCH_HEAD).Trim()
  $localHead  = (git rev-parse HEAD).Trim()

  # ---------- 3.5 历史不相交保护 ----------
  # 若本地仓库来自旧仓库/旧分支（例如 dsh-all-transfer 的 plugins 分支），
  # 与云端 main 没有共同祖先，直接合并会把两套源码拼在一起、制造大量假冲突。
  # 这种情况必须先人工决定以哪边为准，脚本不擅自处理。
  $base = git merge-base HEAD FETCH_HEAD 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $base) {
    Say-Bad '本地仓库与云端历史不相交（没有共同祖先）。'
    Say-Info '常见原因：这台机器的 D:\dsh-plugins 是从旧仓库 dsh-all-transfer 的 plugins 分支克隆的。'
    Say-Info '处理办法（二选一，需人工确认后再执行）：'
    Say-Info '  A. 以云端为准（推荐）：备份本机改动后，把本地重置到云端版本'
    Say-Info '       git branch backup-本机日期     # 先留一个本地备份分支'
    Say-Info '       git reset --hard FETCH_HEAD'
    Say-Info '  B. 以本机为准：把本机内容作为新提交强制覆盖云端（会丢弃云端历史）'
    Say-Bad '脚本已停止，未做任何改动。'
    exit 3
  }

  # ---------- 4. 判断方向 ----------
  $status = git status --porcelain 2>&1
  $dirtyFiles = @($status | Where-Object { $_ -and $_.Trim() })
  $dirty = $dirtyFiles.Count -gt 0

  $counts = (git rev-list --left-right --count "HEAD...FETCH_HEAD" 2>$null)
  $ahead = 0; $behind = 0
  if ($counts -match '(\d+)\s+(\d+)') { $ahead = [int]$matches[1]; $behind = [int]$matches[2] }

  Write-Host ''
  Say-Info "本地版本: $($localHead.Substring(0,7))    云端版本: $($remoteHead.Substring(0,7))"
  if ($dirty) { Say-Info "本地有 $($dirtyFiles.Count) 个文件改动未提交" }
  Say-Info "本地领先云端 $ahead 个提交，落后 $behind 个提交"
  Write-Host ''

  $doPull = $false
  $doPush = $false

  if (-not $dirty -and $ahead -eq 0 -and $behind -eq 0) {
    Say-Ok '两边完全一致，无需任何操作。'
    Write-Host ''
    exit 0
  }
  elseif (-not $dirty -and $ahead -eq 0 -and $behind -gt 0) {
    Say-Step "云端更新了 $behind 个提交 —— 下载到本地"
    $doPull = $true
  }
  elseif ($behind -eq 0 -and ($dirty -or $ahead -gt 0)) {
    Say-Step '本地有新内容 —— 上传到云端'
    $doPush = $true
  }
  else {
    Say-Step '两边都有新内容 —— 先合并云端，再上传本地'
    $doPull = $true
    $doPush = $true
  }

  if ($DryRun) { Say-Warn '（演练模式）到此为止，未做任何改动。'; Write-Host ''; exit 0 }

  # ---------- 5. 先把本地未提交改动提交掉（合并前必须先干净） ----------
  $changedList = @()
  $dirtyNow = @(git status --porcelain 2>&1 | Where-Object { $_ -and $_.Trim() })
  if ($dirtyNow.Count -gt 0) {
    if (-not $Message) { $Message = "同步插件更新 $(Get-Date -Format 'yyyy-MM-dd HH:mm')" }
    Say-Step "提交本地改动（$($dirtyNow.Count) 个文件）..."
    git add -A 2>&1 | Out-Null
    $c = git commit -m $Message 2>&1
    if ($LASTEXITCODE -ne 0) {
      Say-Bad '提交失败：'
      $c | ForEach-Object { Write-Host "     $_" -ForegroundColor Red }
      exit 1
    }
    Say-Ok "已提交：$Message"
    $changedList += @($dirtyNow | ForEach-Object { $_.Trim() })
  }

  # ---------- 6. 合并云端（工作区此时已干净） ----------
  if ($doPull -and $behind -gt 0) {
    $before = (git rev-parse HEAD).Trim()
    Say-Step '合并云端更新...'
    $m = git merge --ff-only FETCH_HEAD 2>&1
    if ($LASTEXITCODE -ne 0) {
      Say-Warn '不能快进，改用 rebase 合并...'
      $m = git rebase FETCH_HEAD 2>&1
      if ($LASTEXITCODE -ne 0) {
        Say-Bad '合并冲突！已停止，没有覆盖任何一方的改动。'
        $conf = git diff --name-only --diff-filter=U 2>&1
        $conf | ForEach-Object { if ($_.Trim()) { Write-Host "     冲突文件: $_" -ForegroundColor Red } }
        Say-Info '处理办法：打开冲突文件改好 -> git add . -> git rebase --continue'
        Say-Info '或者放弃本次合并：git rebase --abort'
        exit 2
      }
    }
    $afterShort = (git rev-parse --short HEAD).Trim()
    Say-Ok "已下载云端更新（$($before.Substring(0,7)) -> $afterShort）"
    $changedList += @(git diff --name-only $before HEAD 2>$null)
  }
  elseif ((-not $doPull) -and $behind -eq 0) {
    Say-Ok '云端没有新内容。'
  }

  # ---------- 7. 上传 ----------
  if ($doPush) {
    $ahead2 = 0
    $cnt = git rev-list --count "FETCH_HEAD..HEAD" 2>$null
    if ($cnt -match '^\d+$') { $ahead2 = [int]$cnt }
    if ($ahead2 -le 0) {
      Say-Ok '本地没有需要上传的提交。'
    } else {
      Say-Step "上传 $ahead2 个提交到云端..."
      $pushed = $false
      for ($i = 1; $i -le 4; $i++) {
        if ($i -gt 1) { Say-Info "网络重试 $i/4 ..."; Start-Sleep -Seconds 4 }
        $out = git push $authUrl "HEAD:$Branch" 2>&1
        if ($LASTEXITCODE -eq 0) { $pushed = $true; break }
        $lastOut = $out
        if ($lastOut -match 'Could not resolve host|reset|Failed to connect|timed out|Recv failure|EOF|SSL') { continue } else { break }
      }
      if (-not $pushed) {
        Say-Bad '上传失败：'
        if ($lastOut) { $lastOut | ForEach-Object { Write-Host "     $_" -ForegroundColor Red } }
        exit 1
      }
      Say-Ok "上传完成：$((git rev-parse HEAD).Trim().Substring(0,7))"
    }
  }

  # ---------- 7. 收尾 ----------
  Write-Host ''
  if ($changedList.Count -gt 0) {
    Say-Info '本次变动的文件：'
    $changedList | Select-Object -First 25 | ForEach-Object { Write-Host "     $_" -ForegroundColor DarkGray }
    if ($changedList.Count -gt 25) { Say-Info "     ... 共 $($changedList.Count) 个" }
  }
  Say-Ok '同步结束。若插件代码有变动，重启 DSH 后生效。'
  Write-Host ''
}
finally { Pop-Location }
