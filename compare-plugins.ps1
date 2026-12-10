<#
  compare-plugins.ps1
  对比 GitHub (dsh-plugins) 与本地 D:\dsh-plugins 下的 5 个插件。
  用法：pwsh -File 'D:\dsh-plugins\compare-plugins.ps1'
#>

$repoDir   = 'D:\dsh-plugins'
$githubUrl = 'https://github.com/wx714713712a-tech/dsh-plugins.git'
$plugins   = @('dsh-all-transfer', 'dsh-recall', 'email-blaster', 'view-88cc585e', 'workspace-file-curator')

function Fetch-Latest {
    param([int]$attempt = 1, [int]$max = 3)
    & git -C $repoDir fetch --no-tags $githubUrl main 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { return $true }
    if ($attempt -lt $max) {
        Start-Sleep -Seconds 2
        return (Fetch-Latest -attempt ($attempt + 1) -max $max)
    }
    return $false
}

Write-Host '正在拉取 GitHub 最新版...' -ForegroundColor Cyan
if (-not (Fetch-Latest)) {
    Write-Host '拉取失败：网络连不上 GitHub，请重试。' -ForegroundColor Red
    exit 1
}
$ghHead = & git -C $repoDir log -1 --format='%h %ci %s' FETCH_HEAD
Write-Host "GitHub 最新版：$ghHead" -ForegroundColor Green
Write-Host ''

$changed = 0

foreach ($p in $plugins) {
    Write-Host "===== $p =====" -ForegroundColor White

    $ghJson = & git -C $repoDir show "FETCH_HEAD:$p/package.json" 2>$null
    $ghVer  = if ($ghJson) { ($ghJson -join "`n" | ConvertFrom-Json).version } else { '(GitHub上没有)' }
    $localPath = Join-Path $repoDir "$p\package.json"
    $loVer  = if (Test-Path $localPath) { ([System.IO.File]::ReadAllText($localPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json).version } else { '(本地没有)' }
    $same   = ($ghVer -eq $loVer)
    Write-Host ("  版本：GitHub=$ghVer  本地=$loVer  [" + $(if ($same) { '一致' } else { '不一致' }) + ']') -ForegroundColor $(if ($same) { 'Green' } else { 'Yellow' })

    $stat = & git -C $repoDir diff --stat FETCH_HEAD -- $p 2>$null
    if ($stat) {
        Write-Host '  内容：有差异（本地与 GitHub 不同）' -ForegroundColor Yellow
        $stat | ForEach-Object { Write-Host ("    $_") -ForegroundColor Yellow }
        $changed++
    } else {
        $untracked = & git -C $repoDir ls-files --others --exclude-standard -- $p 2>$null | Where-Object { $_ -notmatch 'node_modules' }
        if ($untracked) {
            Write-Host '  内容：本地新增了文件（未入库）' -ForegroundColor Yellow
            $untracked | ForEach-Object { Write-Host ("    + $_") -ForegroundColor Yellow }
            $changed++
        } else {
            Write-Host '  内容：完全一致' -ForegroundColor Green
        }
    }
}

Write-Host ''
if ($changed -eq 0) {
    Write-Host '结论：5 个插件 GitHub 和本地完全一致。' -ForegroundColor Green
} else {
    Write-Host "结论：有 $changed 个插件本地与 GitHub 不同（本地更新需上传，或 GitHub 更新需拉取）。" -ForegroundColor Yellow
}
