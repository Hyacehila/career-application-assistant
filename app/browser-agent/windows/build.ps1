param([switch]$StageOnly)
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$repo = (Resolve-Path (Join-Path $project '../..')).Path
$build = Join-Path $repo ('.local/desktop-build/' + [Guid]::NewGuid().ToString('N'))
$out = Join-Path $build 'CareerDesk'
$runtime = Join-Path $out 'runtime'
New-Item -Force -ItemType Directory -Path $runtime,(Join-Path $out 'windows') | Out-Null
$node = (Get-Command node.exe).Source
Copy-Item -LiteralPath $node -Destination $runtime
$nodeVersion = & $node --version
$license = Join-Path $repo ".local/desktop-build/node-$nodeVersion-LICENSE.txt"
if (!(Test-Path -LiteralPath $license)) {
    $download = Join-Path $build 'node-license-download.txt'
    Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" -OutFile $download
    Copy-Item -LiteralPath $download -Destination $license
}
Copy-Item -LiteralPath $license -Destination (Join-Path $runtime 'LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '使用说明.md') -Destination $out
& $node (Join-Path $PSScriptRoot 'stage-engines.mjs') $out
if($LASTEXITCODE -ne 0){throw '浏览器引擎打包失败'}
foreach($module in @('chrome','engine','vercel','entry','agent','model','session','attachments')){
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot ($module+'.mjs')) -Destination (Join-Path $out 'windows')
}
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
& $csc /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Security.dll /reference:System.Web.Extensions.dll "/out:$out/CareerDesk.exe" (Join-Path $PSScriptRoot 'CareerDesk.cs') (Join-Path $PSScriptRoot 'MaterialImport.cs')
if ($LASTEXITCODE -ne 0) { throw '桌面程序编译失败。' }
if($StageOnly){Write-Output $out;return}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = Join-Path $build 'CareerDesk-win-x64.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($out,$archive,[IO.Compression.CompressionLevel]::Fastest,$true)
Write-Output $archive
