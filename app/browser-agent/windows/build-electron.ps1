$ErrorActionPreference='Stop'
$project=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $project
try{
    $binary=& node -p "require('electron')"
    if($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $binary -PathType Leaf)){throw '请先运行 pnpm exec install-electron。'}
    $engine=& (Join-Path $PSScriptRoot 'build.ps1') -StageOnly
    $build=Split-Path $engine
    $desktop=Join-Path $build 'CareerDesk-Desktop'
    New-Item -ItemType Directory $desktop | Out-Null
    Copy-Item -Path (Join-Path (Split-Path $binary) '*') -Destination $desktop -Recurse
    Rename-Item -LiteralPath (Join-Path $desktop 'electron.exe') -NewName 'CareerDesk.exe'
    Add-Type -Path (Join-Path $PSScriptRoot 'DesktopIcon.cs')
    [DesktopIcon]::Apply((Join-Path $desktop 'CareerDesk.exe'),(Join-Path $project 'desktop/logo.ico'))
    $assets=Join-Path $desktop 'resources/app'
    Copy-Item -LiteralPath (Join-Path $project 'desktop') -Destination $assets -Recurse
    Copy-Item -LiteralPath $engine -Destination (Join-Path $desktop 'resources/agent') -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '使用说明.md') -Destination $desktop
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive=Join-Path $build 'CareerDesk-Electron-win-x64.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($desktop,$archive,[IO.Compression.CompressionLevel]::Fastest,$true)
    Write-Output $archive
}finally{Pop-Location}
