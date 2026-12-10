<#
  setup-home.ps1 — 家里电脑首次配置（只需跑一次）

  用法（在 D:\dsh-plugins 目录）:
    & 'D:\dsh-plugins\setup-home.ps1' -Token '你的GitHub令牌'
  若家里仓库 origin 已带令牌，可不传 -Token：
    & 'D:\dsh-plugins\setup-home.ps1'

  作用:
    1. 把 origin 配成带令牌的 dsh-plugins 地址（令牌不回显）
    2. 拉 GitHub 的 main 最新
    3. 暂存家里本地改动 -> 切到 main -> 恢复本地改动（不丢家里的更新）
  配置完后，日常只用 plugin-sync.ps1 -Action push / pull。
#>
[CmdletBinding()]
param([string]$Token)

$ErrorActionPreference = 'Continue'
$env:GIT_TERMINAL_PROMPT = '0'
$RepoDir = 'D:\dsh-plugins'

function Ok([string]$m){ Write-Host "  OK $m" -ForegroundColor Green }
function Step([string]$m){ Write-Host "  $m" -ForegroundColor Cyan }
function Bad([string]$m){ Write-Host "  X  $m" -ForegroundColor Red }

if (-not (Test-Path (Join-Path $RepoDir '.git'))) { Bad "不是 git 仓库: $RepoDir"; exit 1 }

Push-Location $RepoDir
try {
  # 1. 取令牌：参数 > 现有 origin > 环境变量 > 交互输入
  if (-not $Token) {
    $u = git remote get-url origin 2>$null
    if ($u -match 'https://([^@/]+)@') { $Token = ($Matches[1] -split ':')[-1] }
  }
  if (-not $Token) { $Token = $env:GITHUB_TOKEN }
  if (-not $Token) { $Token = Read-Host '请输入 GitHub 令牌（需 repo 权限）' }
  if (-not $Token) { Bad '没有令牌，退出'; exit 1 }
  $full = "https://${Token}@github.com/wx714713712a-tech/dsh-plugins.git"

  # 2. 配置 origin（令牌不显示）
  Step '配置 origin 指向 dsh-plugins...'
  git remote set-url origin $full
  Ok 'origin 已配置（令牌不显示）'

  # 3. 拉取 main（4 次重试）
  Step '拉取 GitHub main...'
  $ok = $false
  for ($i=1; $i -le 4; $i++) {
    if ($i -gt 1) { Write-Host "     重试 $i/4 ..." -ForegroundColor DarkGray; Start-Sleep -Seconds 4 }
    $out = git fetch --no-tags $full main 2>&1
    if ($LASTEXITCODE -eq 0) { $ok = $true; break }
    $last = $out
  }
  if (-not $ok) { Bad '拉取失败（网络或令牌）'; if($last){$last|ForEach-Object{Write-Host "     $_" -ForegroundColor Red}}; exit 1 }
  Ok '拉取成功'

  # 4. 暂存家里本地改动（不丢家里的更新）
  $st = @(git status --porcelain 2>$null | Where-Object { $_.Trim() })
  $stashed = $false
  if ($st.Count -gt 0) {
    Step "暂存 $($st.Count) 处本地改动..."
    git stash push -u -m "setup-home-$(Get-Date -Format 'yyyyMMdd-HHmmss')" 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) { $stashed = $true; Ok '已暂存' }
  }

  # 5. 切到 main
  Step '切换到 main 分支...'
  git checkout -B main FETCH_HEAD 2>&1 | Out-Null
  Ok '已在 main 分支'

  # 6. 恢复家里改动
  if ($stashed) {
    Step '恢复本地改动...'
    $p = git stash pop 2>&1
    if ($LASTEXITCODE -eq 0) { Ok '已恢复' }
    else { Write-Host '  恢复有冲突，改动仍在 stash 里：git stash list 查看' -ForegroundColor Yellow; $p|ForEach-Object{Write-Host "     $_" -ForegroundColor Yellow} }
  }

  Write-Host ''
  Ok '配置完成。以后日常同步:'
  Write-Host "    & 'D:\dsh-plugins\plugin-sync.ps1' -Action pull" -ForegroundColor Gray
  Write-Host "    & 'D:\dsh-plugins\plugin-sync.ps1' -Action push -Message '改了什么'" -ForegroundColor Gray
}
finally { Pop-Location }
