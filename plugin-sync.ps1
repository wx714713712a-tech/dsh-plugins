<#
  plugin-sync.ps1  —  DSH 插件同步（对比 / 上传 / 下载 三合一）

  对比:   & 'D:\dsh-plugins\plugin-sync.ps1'
  上传:   & 'D:\dsh-plugins\plugin-sync.ps1' -Action push -Message "改了什么"
  下载:   & 'D:\dsh-plugins\plugin-sync.ps1' -Action pull

  安全约束（写死，勿改）:
    - 目标仓库固定为 dsh-plugins（插件源码），分支 main。
    - 绝不操作 dsh-all-transfer（密钥备份仓库）。
    - 令牌从本地 origin URL 读取，不显示在输出里。
#>
[CmdletBinding()]
param(
  [ValidateSet('compare','push','pull')][string]$Action = 'compare',
  [string]$Message,
  [switch]$Force
)

$ErrorActionPreference = 'Continue'
$env:GIT_TERMINAL_PROMPT = '0'

$RepoDir   = 'D:\dsh-plugins'
$RepoName  = 'dsh-plugins'
$RepoUrl   = 'https://github.com/wx714713712a-tech/dsh-plugins.git'
$Branch    = 'main'
$Plugins   = @('dsh-all-transfer','dsh-recall','email-blaster','view-88cc585e','workspace-file-curator')

function Write-Step($m){ Write-Host "  $m" -ForegroundColor Cyan }
function Write-Ok($m){ Write-Host "  OK $m" -ForegroundColor Green }
function Write-Warn2($m){ Write-Host "  !  $m" -ForegroundColor Yellow }
function Write-Bad($m){ Write-Host "  X  $m" -ForegroundColor Red }

# 从 origin URL 取 token，拼出带令牌的正确仓库地址（不回显）
function Get-AuthUrl {
  $u = git -C $RepoDir remote get-url origin
  $tok = ([uri]$u).UserInfo -split ':' | Select-Object -Last 1
  if (-not $tok) { $tok = $env:GITHUB_TOKEN }
  if (-not $tok) { return $null }
  return "https://${tok}@github.com/wx714713712a-tech/$RepoName.git"
}

# 带重试的 fetch（国内网络抖动）
function Fetch-Remote([string]$authUrl) {
  for ($i=1; $i -le 4; $i++) {
    if ($i -gt 1) { Write-Host "     重试 $i/4 ..." -ForegroundColor DarkGray; Start-Sleep -Seconds 4 }
    $out = git -C $RepoDir fetch --no-tags $authUrl $Branch 2>&1
    if ($LASTEXITCODE -eq 0) { return $true }
    $last = $out
  }
  if ($last) { $last | ForEach-Object { Write-Host "     $_" -ForegroundColor Red } }
  return $false
}

Write-Host ''
Write-Host "=== DSH 插件同步 [$Action] -> $RepoName/$Branch ===" -ForegroundColor White
Write-Host ''

if (-not (Test-Path (Join-Path $RepoDir '.git'))) { Write-Bad "不是 git 仓库: $RepoDir"; exit 1 }
$authUrl = Get-AuthUrl
if (-not $authUrl) { Write-Bad '找不到 GitHub 令牌（origin URL 或 GITHUB_TOKEN）'; exit 1 }

Push-Location $RepoDir
try {
  # -------- 对比 --------
  if ($Action -eq 'compare') {
    Write-Step '拉取 GitHub 最新版...'
    if (-not (Fetch-Remote $authUrl)) { Write-Bad '拉取失败（网络）'; exit 1 }
    $ghHead = git log -1 --format='%h %ci %s' FETCH_HEAD
    Write-Host "  GitHub 最新版: $ghHead" -ForegroundColor Green
    Write-Host ''
    $changed = 0
    foreach ($p in $Plugins) {
      Write-Host "===== $p =====" -ForegroundColor White
      $ghJson = git show "FETCH_HEAD:$p/package.json" 2>$null
      $ghVer = if ($ghJson) { ($ghJson -join "`n" | ConvertFrom-Json).version } else { '(GitHub无)' }
      $lp = Join-Path $RepoDir "$p\package.json"
      $loVer = if (Test-Path $lp) { ([System.IO.File]::ReadAllText($lp,[System.Text.Encoding]::UTF8) | ConvertFrom-Json).version } else { '(本地无)' }
      $same = ($ghVer -eq $loVer)
      Write-Host ("  版本: GitHub=$ghVer  本地=$loVer  [" + $(if($same){'一致'}else{'不一致'}) + ']') -ForegroundColor $(if($same){'Green'}else{'Yellow'})
      $stat = git diff --stat FETCH_HEAD -- $p 2>$null
      if ($stat) {
        Write-Host '  内容: 有差异' -ForegroundColor Yellow
        $stat | ForEach-Object { Write-Host "    $_" -ForegroundColor Yellow }
        $changed++
      } else {
        $untracked = git ls-files --others --exclude-standard -- $p 2>$null | Where-Object { $_ -notmatch 'node_modules' }
        if ($untracked) { Write-Host '  内容: 本地新增文件(未入库)' -ForegroundColor Yellow; $untracked | ForEach-Object { Write-Host "    + $_" -ForegroundColor Yellow }; $changed++ }
        else { Write-Host '  内容: 完全一致' -ForegroundColor Green }
      }
    }
    Write-Host ''
    if ($changed -eq 0) { Write-Ok '5 个插件 GitHub 与本地完全一致。' }
    else { Write-Warn2 "有 $changed 个插件本地与 GitHub 不同。" }
  }

  # -------- 上传 --------
  if ($Action -eq 'push') {
    Write-Step '先拉取 GitHub 最新版以确保不会覆盖他人改动...'
    if (-not (Fetch-Remote $authUrl)) { Write-Bad '拉取失败（网络），已停止上传'; exit 1 }
    $status = git status --porcelain 2>&1
    $changes = @($status | Where-Object { $_ -and $_.Trim() })
    if ($changes.Count -eq 0) {
      Write-Ok '没有本地改动。检查是否有未推送的提交...'
      $ahead = git rev-list --count "FETCH_HEAD..HEAD" 2>$null
      if (-not $ahead -or [int]$ahead -eq 0) { Write-Ok '无需上传，已是最新。'; exit 0 }
      Write-Step "有 $ahead 个未推送提交，将直接推送。"
    } else {
      Write-Step "发现 $($changes.Count) 处改动:"
      $changes | ForEach-Object { Write-Host "     $_" -ForegroundColor DarkGray }
      if (-not $Message) { $Message = "更新插件: $(Get-Date -Format 'yyyy-MM-dd HH:mm')" }
      git add -A 2>&1 | Out-Null
      $c = git commit -m $Message 2>&1
      if ($LASTEXITCODE -ne 0) { Write-Bad '提交失败'; $c | ForEach-Object { Write-Host "     $_" -ForegroundColor Red }; exit 1 }
      Write-Ok "已提交: $Message"
    }
    Write-Step "推送到 $RepoName/$Branch ..."
    $pushed = $false
    for ($i=1; $i -le 4; $i++) {
      if ($i -gt 1) { Write-Host "     重试 $i/4 ..." -ForegroundColor DarkGray; Start-Sleep -Seconds 4 }
      $out = git push $authUrl "HEAD:$Branch" 2>&1
      if ($LASTEXITCODE -eq 0) { $pushed = $true; break }
      $last = $out
      if ($last -match 'Could not resolve host|reset|Failed to connect|timed out|Recv failure|EOF|SSL') { continue }
      else { break }
    }
    if (-not $pushed) { Write-Bad '推送失败'; if($last){$last | ForEach-Object{Write-Host "     $_" -ForegroundColor Red}}; exit 1 }
    $newSha = (git rev-parse HEAD).ToString().Trim()
    Write-Ok "推送完成: $($newSha.Substring(0,7))"
    Write-Host ''
    Write-Host '  家里电脑更新地址（用最新 commit 号）:' -ForegroundColor Gray
    $sha = (git rev-parse HEAD).ToString().Trim()
    Write-Host "  git+https://github.com/wx714713712a-tech/dsh-plugins.git#$sha&path:/<插件名>" -ForegroundColor Gray
  }

  # -------- 下载 --------
  if ($Action -eq 'pull') {
    $status = git status --porcelain 2>&1
    $dirty = [bool]($status | Where-Object { $_ -and $_.Trim() })
    $stashed = $false
    if ($dirty) {
      Write-Step '本地有未提交改动，先暂存...'
      git stash push -u -m "plugin-sync-auto-$(Get-Date -Format 'yyyyMMdd-HHmmss')" 2>&1 | Out-Null
      if ($LASTEXITCODE -eq 0) { $stashed = $true; Write-Ok '已暂存' }
    }
    Write-Step "拉取 $RepoName/$Branch ..."
    if (-not (Fetch-Remote $authUrl)) { Write-Bad '拉取失败（网络）'; if($stashed){git stash pop 2>&1|Out-Null}; exit 1 }
    $remoteRef = "FETCH_HEAD"
    Write-Step '合并远端更新(rebase)...'
    $m = git rebase $remoteRef 2>&1
    if ($LASTEXITCODE -ne 0) {
      Write-Bad '合并出现冲突，请手动处理:'
      git diff --name-only --diff-filter=U 2>&1 | ForEach-Object { if($_.Trim()){Write-Host "    冲突: $_" -ForegroundColor Red} }
      Write-Host '    处理: 改文件 -> git add . -> git rebase --continue' -ForegroundColor Yellow
      Write-Host '    放弃: git rebase --abort' -ForegroundColor Yellow
      exit 2
    }
    Write-Ok '合并成功'
    if ($stashed) {
      Write-Step '恢复本地改动...'
      $p = git stash pop 2>&1
      if ($LASTEXITCODE -eq 0) { Write-Ok '已恢复' } else { Write-Warn2 '恢复时有冲突，改动仍在 stash 里'; $p | ForEach-Object{Write-Host "     $_" -ForegroundColor Yellow} }
    }
    Write-Ok '下载完成。改过插件代码请重启 DSH 生效。'
  }
}
finally { Pop-Location }
