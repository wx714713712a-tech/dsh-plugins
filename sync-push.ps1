<#
.SYNOPSIS
  提交本地自创插件的改动并推送到远端。

.DESCRIPTION
  - 显示将要提交的改动摘要
  - 自动生成或使用指定的 commit message
  - 推送前先尝试拉取合并（避免被拒）
  - 推送失败会给出明确原因

.PARAMETER Message
  提交说明。不填则用时间戳自动生成。

.PARAMETER SkipPull
  跳过推送前的自动拉取（不推荐）

.EXAMPLE
  .\sync-push.ps1
  .\sync-push.ps1 -Message "修复邮件插件附件路径"
#>
[CmdletBinding()]
param(
  [string]$Message,
  [string]$Remote = 'origin',
  [string]$Branch = 'plugins',
  [string]$RepoDir,
  [switch]$SkipPull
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
Write-Host '=== DSH 插件同步 · 推送 ===' -ForegroundColor White
Write-Host ''

if (-not (Test-Path (Join-Path $RepoDir '.git'))) {
  Write-Bad "不是 git 仓库：$RepoDir"
  exit 1
}

Push-Location $RepoDir
try {
  # 1. 先拉取，避免推送被拒
  if (-not $SkipPull) {
    $pullScript = Join-Path $RepoDir 'sync-pull.ps1'
    if (Test-Path $pullScript) {
      Write-Step '推送前先拉取远端更新…'
      & powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File $pullScript
      if ($LASTEXITCODE -eq 2) {
        Write-Bad '拉取时有冲突，请先解决冲突再推送'
        exit 2
      }
      Write-Host ''
    }
  }

  # 2. 检查改动
  $status = git status --porcelain 2>&1
  $changes = @($status | Where-Object { $_ -and $_.Trim() })
  if ($changes.Count -eq 0) {
    # 没有新改动，但可能本地有未推送的 commit
    $ahead = git rev-list --count "@{u}..HEAD" 2>&1
    if ($LASTEXITCODE -ne 0) { $ahead = '0' }
    if ($ahead -and [int]$ahead -gt 0) {
      Write-Step "没有新改动，但有 $ahead 个未推送的提交，直接推送"
    }
    else {
      Write-Ok '没有需要提交的改动'
      exit 0
    }
  }
  else {
    Write-Step "发现 $($changes.Count) 处改动："
    Write-Host ''
    foreach ($c in $changes) { Write-Host "     $c" -ForegroundColor DarkGray }
    Write-Host ''

    # 3. 提交
    if (-not $Message) {
      $Message = "更新：$(Get-Date -Format 'yyyy-MM-dd HH:mm')"
    }
    git add -A 2>&1 | Out-Null
    $commitOut = git commit -m $Message 2>&1
    if ($LASTEXITCODE -ne 0) {
      Write-Bad '提交失败'
      $commitOut | ForEach-Object { Write-Host "     $_" -ForegroundColor Red }
      exit 1
    }
    Write-Ok "已提交: $Message"
    Write-Host ''
  }

  # 4. 推送（内置重试，应对国内网络抖动）
  Write-Step "推送到 $Remote/$Branch …"
  $pushed = $false
  for ($try = 1; $try -le 4; $try++) {
    if ($try -gt 1) { Write-Host "     重试 $try/4 …" -ForegroundColor DarkGray; Start-Sleep -Seconds 4 }
    $pushOut = git push $Remote "HEAD:$Branch" 2>&1
    if ($LASTEXITCODE -eq 0) { $pushed = $true; break }
    # DNS/网络临时故障才重试
    if ($pushOut -match 'Could not resolve host|Connection was reset|Failed to connect|timed out|Recv failure') {
      continue
    }
    else { break }
  }

  if (-not $pushed) {
    Write-Bad '推送失败'
    $pushOut | ForEach-Object { Write-Host "     $_" -ForegroundColor Red }
    Write-Host ''
    Write-Host '  常见原因：' -ForegroundColor Yellow
    Write-Host '    - 国内连 GitHub 不稳：重试即可（已自动试了 4 次）' -ForegroundColor Gray
    Write-Host '    - 远端有新提交：先运行 sync-pull.ps1' -ForegroundColor Gray
    Write-Host '    - 认证失败：确认 remote URL 内嵌了 token' -ForegroundColor Gray
    Write-Host '         git remote set-url origin https://<token>@github.com/<owner>/<repo>.git' -ForegroundColor Gray
    Write-Host '    - 若报 SSL/HTTP2 错误：git config http.version HTTP/1.1' -ForegroundColor Gray
    exit 1
  }
  $pushOut | ForEach-Object { if ($_ -match '\S') { Write-Host "     $_" -ForegroundColor DarkGray } }

  Write-Host ''
  $sha = (git rev-parse HEAD 2>&1).ToString().Trim()
  Write-Ok "推送完成: $($sha.Substring(0,7))"
  Write-Host ''
  Write-Host '  公司电脑拉取：' -ForegroundColor Gray
  Write-Host '     cd D:\dsh-plugins' -ForegroundColor Gray
  Write-Host '     .\sync-pull.ps1' -ForegroundColor Gray
  Write-Host ''
}
finally {
  Pop-Location
}
