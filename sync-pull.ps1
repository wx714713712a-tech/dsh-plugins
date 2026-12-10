<#
.SYNOPSIS
  拉取远端更新并合并到本地自创插件目录。

.DESCRIPTION
  - 自动暂存本地未提交的改动（git stash），拉取后恢复
  - 用 rebase 方式合并，保持历史线性
  - 遇到冲突会停下来，明确列出冲突文件并给处理指引
  - 不自动推送、不自动解决冲突（安全第一）

.PARAMETER Remote
  远端名，默认 origin

.PARAMETER Branch
  分支名，默认 plugins

.EXAMPLE
  .\sync-pull.ps1
#>
[CmdletBinding()]
param(
  [string]$Remote = 'origin',
  [string]$Branch = 'plugins',
  [string]$RepoDir
)

# $PSScriptRoot 在 param 默认值里不可靠，这里兜底
if (-not $RepoDir) {
  $RepoDir = if ($PSScriptRoot) { $PSScriptRoot } else { 'D:\dsh-plugins' }
}

$ErrorActionPreference = 'Continue'
$env:GIT_TERMINAL_PROMPT = '0'

function Write-Step($m) { Write-Host "  $m" -ForegroundColor Cyan }
function Write-Ok($m)   { Write-Host "  ✓ $m" -ForegroundColor Green }
function Write-Warn2($m){ Write-Host "  ! $m" -ForegroundColor Yellow }
function Write-Bad($m)  { Write-Host "  ✗ $m" -ForegroundColor Red }

Write-Host ''
Write-Host '=== DSH 插件同步 · 拉取 ===' -ForegroundColor White
Write-Host ''

if (-not (Test-Path (Join-Path $RepoDir '.git'))) {
  Write-Bad "不是 git 仓库：$RepoDir"
  exit 1
}

Push-Location $RepoDir
try {
  # 1. 检查本地是否有未提交改动
  $status = git status --porcelain 2>&1
  $dirty = [bool]($status | Where-Object { $_ -and $_.Trim() })
  $stashed = $false
  if ($dirty) {
    Write-Step '发现本地未提交改动，先暂存…'
    git stash push -u -m "sync-pull-auto-$(Get-Date -Format 'yyyyMMdd-HHmmss')" 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) { $stashed = $true; Write-Ok '已暂存本地改动' }
    else { Write-Warn2 '暂存失败，继续尝试拉取' }
  }

  # 2. 拉取（内置重试，应对国内网络抖动）
  Write-Step "拉取 $Remote/$Branch …"
  $fetched = $false
  for ($try = 1; $try -le 4; $try++) {
    if ($try -gt 1) { Write-Host "     重试 $try/4 …" -ForegroundColor DarkGray; Start-Sleep -Seconds 4 }
    $fetchOut = git fetch $Remote $Branch 2>&1
    if ($LASTEXITCODE -eq 0) { $fetched = $true; break }
    if ($fetchOut -match 'Could not resolve host|Connection was reset|Failed to connect|timed out|Recv failure') { continue }
    else { break }
  }
  if (-not $fetched) {
    Write-Bad '拉取失败（网络问题）'
    $fetchOut | ForEach-Object { Write-Host "     $_" -ForegroundColor Red }
    if ($stashed) { git stash pop 2>&1 | Out-Null; Write-Warn2 '已恢复本地改动' }
    Write-Host ''
    Write-Host '  国内连 GitHub 不稳，稍后重试即可。' -ForegroundColor Gray
    exit 1
  }
  $fetchOut | ForEach-Object { if ($_ -match '\S') { Write-Host "     $_" -ForegroundColor DarkGray } }

  $remoteRef = "$Remote/$Branch"
  $hasRemote = git rev-parse --verify $remoteRef 2>&1
  if ($LASTEXITCODE -ne 0) {
    Write-Bad "远端分支不存在：$remoteRef"
    if ($stashed) { git stash pop 2>&1 | Out-Null }
    exit 1
  }

  $localSha  = (git rev-parse HEAD 2>&1).ToString().Trim()
  $remoteSha = (git rev-parse $remoteRef 2>&1).ToString().Trim()

  if ($localSha -eq $remoteSha) {
    Write-Ok '已是最新，无需拉取'
    if ($stashed) { git stash pop 2>&1 | Out-Null; Write-Ok '已恢复本地改动' }
    exit 0
  }

  # 3. 合并（rebase 保持线性）
  Write-Step '合并远端更新…'
  $mergeOut = git rebase $remoteRef 2>&1
  $mergeCode = $LASTEXITCODE

  if ($mergeCode -ne 0) {
    # 检查是否冲突
    $conflicts = git diff --name-only --diff-filter=U 2>&1
    Write-Host ''
    if ($conflicts) {
      Write-Bad '检测到冲突，需要手动处理：'
      Write-Host ''
      foreach ($f in $conflicts) {
        if ($f.Trim()) { Write-Host "    冲突文件: $f" -ForegroundColor Red }
      }
      Write-Host ''
      Write-Host '  处理方法：' -ForegroundColor Yellow
      Write-Host '    1. 打开上面列出的文件，找到 <<<<<<<  /  =======  /  >>>>>>> 标记' -ForegroundColor Gray
      Write-Host '    2. 保留你要的代码，删掉这些标记行' -ForegroundColor Gray
      Write-Host '    3. 执行：' -ForegroundColor Gray
      Write-Host '         git add .' -ForegroundColor Gray
      Write-Host '         git rebase --continue' -ForegroundColor Gray
      Write-Host ''
      Write-Host '  想放弃本次合并、回到拉取前：' -ForegroundColor Yellow
      Write-Host '         git rebase --abort' -ForegroundColor Gray
      Write-Host ''
      Write-Host "  本地改动仍暂存在 stash 中，处理完可 git stash pop 恢复" -ForegroundColor Gray
      exit 2
    }
    else {
      Write-Bad '合并失败（非冲突）'
      $mergeOut | ForEach-Object { Write-Host "     $_" -ForegroundColor Red }
      exit 1
    }
  }

  Write-Ok '合并成功'
  $newSha = (git rev-parse HEAD 2>&1).ToString().Trim()
  Write-Host "     现在版本: $($newSha.Substring(0,7))" -ForegroundColor DarkGray

  # 4. 恢复暂存的本地改动
  if ($stashed) {
    Write-Step '恢复本地改动…'
    $popOut = git stash pop 2>&1
    if ($LASTEXITCODE -eq 0) { Write-Ok '已恢复' }
    else {
      Write-Warn2 '恢复时发生冲突（本地改动与远端更新有重叠）'
      $popOut | ForEach-Object { Write-Host "     $_" -ForegroundColor Yellow }
      Write-Host ''
      Write-Host '  你的改动还在 stash 里，可用以下命令查看/恢复：' -ForegroundColor Gray
      Write-Host '     git stash list' -ForegroundColor Gray
      Write-Host '     git stash show -p stash@{0}' -ForegroundColor Gray
    }
  }

  Write-Host ''
  Write-Ok '拉取完成。如果改了插件代码，重启 DSH 生效。'
  Write-Host ''
}
finally {
  Pop-Location
}
