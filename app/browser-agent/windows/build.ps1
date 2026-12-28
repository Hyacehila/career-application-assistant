#requires -Version 7.2
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$repo = (Resolve-Path (Join-Path $project '../..')).Path
$cache = Join-Path $repo '.local/desktop-build'
$build = Join-Path $cache ([Guid]::NewGuid().ToString('N'))
$out = Join-Path $build 'CareerDesk'
$agent = Join-Path $out 'resources/agent'
$runtime = Join-Path $agent 'runtime'
$ui = Join-Path $out 'resources/app'
$windows = Join-Path $agent 'windows'
$practice = Join-Path $windows 'practice'
New-Item -ItemType Directory -Path $runtime,$practice,$ui | Out-Null

# Cache only public build dependencies. A failed download never becomes a cache hit.
function Get-CareerDeskDependency([string]$Name, [string]$Uri) {
    $target = Join-Path $cache $Name
    if (!(Test-Path -LiteralPath $target -PathType Leaf)) {
        $download = Join-Path $build $Name
        Invoke-WebRequest -Uri $Uri -OutFile $download -TimeoutSec 180
        Move-Item -LiteralPath $download -Destination $target
    }
    return $target
}

$node = (Get-Command node.exe).Source
$nodeVersion = & $node --version
if ((& $node -p "process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) < 24") -ne 'false') {
    throw 'Windows x64 构建需要 x64 版 Node.js 24 或更高版本。'
}
$license = Get-CareerDeskDependency "node-$nodeVersion-LICENSE.txt" "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE"
Copy-Item -LiteralPath $node -Destination $runtime
Copy-Item -LiteralPath $license -Destination (Join-Path $runtime 'LICENSE.txt')

# Evergreen Runtime is shared by Windows. Ship only the WinForms bindings,
# the x64 loader and their redistribution notices from the pinned NuGet SDK.
$sdkVersion = '1.0.4402.50'
$package = "microsoft.web.webview2.$sdkVersion.nupkg"
$sdk = Get-CareerDeskDependency $package "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/$package"
$files = @{
    'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
    'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
    'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
    'LICENSE.txt' = 'WebView2-LICENSE.txt'
    'NOTICE.txt' = 'WebView2-NOTICE.txt'
}
$archive = [IO.Compression.ZipFile]::OpenRead($sdk)
try {
    foreach ($entry in $files.GetEnumerator()) {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($entry.Key), (Join-Path $out $entry.Value))
    }
} finally { $archive.Dispose() }

foreach ($file in 'index.html','login.html','bridge.js','login.js','archive.js','settings.js','renderer.js','style.css') {
    Copy-Item -LiteralPath (Join-Path $project "desktop/$file") -Destination $ui
}
$icon = Join-Path $project 'desktop/logo.ico'
$bytes = [IO.File]::ReadAllBytes($icon)
# The tracked ICO contains a single PNG after its 22-byte directory.
[IO.File]::WriteAllBytes((Join-Path $ui 'logo.png'), $bytes[22..($bytes.Length-1)])
foreach ($file in 'sample.mjs','campus.html') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "practice/$file") -Destination $practice
}
# saxes 5.0.1 omits its license from the npm tarball.
$saxesNotice = Get-CareerDeskDependency 'saxes-5.0.1-LICENSE.txt' 'https://raw.githubusercontent.com/lddubeau/saxes/v5.0.1/LICENSE'
& $node (Join-Path $PSScriptRoot 'stage-engines.mjs') $agent $saxesNotice
if ($LASTEXITCODE -ne 0) { throw '浏览器引擎打包失败。' }
foreach ($module in 'chrome','engine','entry','agent','browser-use','model','session','desktop','archive','attachments','choices',
    'experiences','education','profile','profile-schema','resume-import','default-choices','default-values','date-calendar','mainland-cities','personal-fields','step-flow',
    'form-context','form-dom','form-fields','form-tools','picker','user-error','existing-chrome') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "$module.mjs") -Destination $windows
}
& $node --input-type=module -e "import {pathToFileURL} from 'node:url'; await import(pathToFileURL(process.argv[1]).href)" (Join-Path $windows 'agent.mjs')
if ($LASTEXITCODE -ne 0) { throw '打包后的 Agent 模块无法加载。' }
& $node --check (Join-Path $windows 'desktop.mjs')
if ($LASTEXITCODE -ne 0) { throw '工作台模块语法检查失败。' }

$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$version = [version](Get-Content -Raw -LiteralPath (Join-Path $project 'package.json') | ConvertFrom-Json).version
$assemblyInfo = Join-Path $build 'AssemblyInfo.cs'
@"
using System.Reflection;
[assembly: AssemblyTitle("CareerDesk")]
[assembly: AssemblyProduct("CareerDesk")]
[assembly: AssemblyVersion("$version")]
[assembly: AssemblyInformationalVersion("$version")]
"@ | Set-Content -LiteralPath $assemblyInfo -Encoding utf8
$sources = 'CareerDesk.cs','WebWindow.cs','LocalServices.cs','ModelTransport.cs','MaterialImport.cs','PdfOcr.cs' |
    ForEach-Object { Join-Path $PSScriptRoot $_ }
$references = 'System.Windows.Forms','System.Drawing','System.Security','System.Web.Extensions','System.Net.Http','System.Runtime','System.Runtime.WindowsRuntime','System.Runtime.InteropServices.WindowsRuntime' |
    ForEach-Object { "/reference:$_.dll" }
$metadata = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/UnionMetadata'
$winmd = Get-ChildItem -LiteralPath $metadata -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^10\.0\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending |
    ForEach-Object { Get-Item -LiteralPath (Join-Path $_.FullName 'Windows.winmd') -ErrorAction SilentlyContinue } |
    Select-Object -First 1
if (!$winmd) { throw '构建扫描简历支持需要 Windows 10 或 11 SDK 的 UnionMetadata。' }
$references += "/reference:$($winmd.FullName)"
& $csc /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ @references `
    "/reference:$out/Microsoft.Web.WebView2.Core.dll" "/reference:$out/Microsoft.Web.WebView2.WinForms.dll" `
    "/win32icon:$icon" "/win32manifest:$PSScriptRoot/CareerDesk.manifest" "/out:$out/CareerDesk.exe" $assemblyInfo @sources
if ($LASTEXITCODE -ne 0) { throw '桌面程序编译失败。' }
foreach ($file in 'CareerDesk.exe.config','使用说明.md') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $out
}
& $node (Join-Path $PSScriptRoot 'check-package.mjs') $out
if ($LASTEXITCODE -ne 0) { throw '桌面包内容检查未通过。' }
$zip = Join-Path $build "CareerDesk-$version-WebView2-win-x64.zip"
[IO.Compression.ZipFile]::CreateFromDirectory($out,$zip,[IO.Compression.CompressionLevel]::SmallestSize,$true)
Write-Output $zip
