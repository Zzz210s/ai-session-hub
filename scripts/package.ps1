<#
  打包 Windows 发布产物

    pwsh -File scripts/package.ps1 <version>

  产物:
    dist/ai-session-hub-<version>-windows.zip   (解压后是 ai-session-hub-<version>/)
  内容:仓库文件,排除 .git / node_modules / .codegraph / dist / .ai-session-hub
#>
param(
  [Parameter(Mandatory = $true)][string]$Version
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$stageName = "ai-session-hub-$Version"
$dist = Join-Path $root "dist"
$stage = Join-Path $dist $stageName
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
$exclude = @(".git", "node_modules", ".codegraph", "dist", ".ai-session-hub")
Get-ChildItem -Path $root -Force | Where-Object { $exclude -notcontains $_.Name } | ForEach-Object {
  Copy-Item -LiteralPath $_.FullName -Destination $stage -Recurse -Force
}
$archive = Join-Path $dist "$stageName-windows.zip"
if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive -Force }
Compress-Archive -Path $stage -DestinationPath $archive -Force
Remove-Item -LiteralPath $stage -Recurse -Force
Write-Output $archive
