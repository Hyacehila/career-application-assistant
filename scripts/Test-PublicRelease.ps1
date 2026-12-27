#requires -Version 5.1

[CmdletBinding()]
param(
    [switch] $Staged,
    [switch] $PolicySelfTest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:FailureCount = 0

$documentationFiles = @(
    'README.md',
    'README.zh-CN.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'CHANGELOG.md',
    'THIRD_PARTY_NOTICES.md',
    'app/README.md',
    'docs/README.md',
    'docs/README.zh-CN.md',
    'docs/getting-started.md',
    'docs/getting-started.zh-CN.md',
    'docs/application-workflow.md',
    'docs/application-workflow.zh-CN.md',
    'docs/mokahr-form-automation.md',
    'docs/security-and-privacy.md',
    'docs/security-and-privacy.zh-CN.md',
    'docs/development.md',
    'docs/development.zh-CN.md'
)

$communityFiles = @(
    'CONTRIBUTING.md',
    'SECURITY.md',
    'CHANGELOG.md'
)

$githubFiles = @(
    '.github/ISSUE_TEMPLATE/bug_report.yml',
    '.github/ISSUE_TEMPLATE/feature_request.yml',
    '.github/ISSUE_TEMPLATE/config.yml',
    '.github/workflows/ci.yml'
)

# These exact assets were published in earlier commits. Only the history
# scan recognizes them. The working tree and index reject all screenshots.
$historicalScreenshots = @(
    'docs/assets/screenshots/career-application-assistant-hero.png',
    'docs/assets/screenshots/demo-board.png',
    'docs/assets/screenshots/demo-assessment-detail.png'
)

$coreExactFiles = @(
    '.gitignore',
    'AGENTS.md',
    'LICENSE',
    'README.md',
    'README.zh-CN.md',
    'THIRD_PARTY_NOTICES.md',
    'job_search_preferences.example.md',
    'pyproject.toml',
    'resume_materials.example.md',
    'uv.lock'
)

$allowedExactFiles = @(
    $coreExactFiles
    $communityFiles
    $documentationFiles | Where-Object { $_ -like 'docs/*' }
    $githubFiles
) | Select-Object -Unique

$requiredFiles = @(
    $coreExactFiles
    $communityFiles
    $documentationFiles | Where-Object { $_ -like 'docs/*' }
    $githubFiles
    'app/README.md',
    'app/browser-agent/README.md',
    'app/browser-agent/package.json',
    'app/browser-agent/pnpm-lock.yaml',
    'app/browser-agent/desktop/index.html',
    'app/browser-agent/windows/build.ps1',
    'app/browser-agent/windows/CareerDesk.cs',
    'app/browser-agent/windows/check-package.mjs',
    'app/browser-agent/windows/test/campus.mjs',
    'app/browser-agent/windows/test/archive.mjs',
    'app/tests/test_public_documentation.py',
    'app/tests/test_public_scripts.py',
    'scripts/Initialize-PrivateOverlay.ps1',
    'scripts/Test-PrivateWorkspace.ps1',
    'scripts/Test-PublicRelease.ps1'
) | Select-Object -Unique

$forbiddenPathPatterns = @(
    '(^|/)resume_materials(?:_net)?\.md$',
    '(^|/)求职资料库_央企科技_金融科技版\.md$',
    '(^|/)job_search_preferences\.md$',
    '(^|/)\.resume\.sha256$',
    '(^|/)(private|private-workspace)(/|$)',
    '\.(pdf|jpe?g|png|gif|webp|svg|docx?|sqlite3?|db|mp3|mp4|m4a|m4v|mov|avi|webm|wav|ogg|oga|opus|flac|aac|wma|wmv|mkv|mpeg|mpg|flv|aif|aiff|mid|midi)$'
)

function Write-CheckResult {
    param(
        [Parameter(Mandatory = $true)]
        [string] $Name,
        [Parameter(Mandatory = $true)]
        [bool] $Passed
    )

    if ($Passed) {
        Write-Output "PASS: $Name"
        return
    }

    $script:FailureCount += 1
    Write-Output "FAIL: $Name"
}

function Test-ForbiddenPath {
    param([Parameter(Mandatory = $true)][string] $Path)

    $normalized = $Path.Replace('\', '/')
    $name = ($normalized -split '/')[-1]
    if (($name -match '^\.env(?:\.|$)' -and $name -cne '.env.example') -or
        $name -match '\.(?:pem|key|p12|pfx)$|^models\.bin$') {
        return $true
    }
    foreach ($pattern in $forbiddenPathPatterns) {
        if ($normalized -match $pattern) {
            return $true
        }
    }
    return $false
}

function Test-KeyLiteral {
    param(
        [AllowEmptyString()][string] $Text,
        [string] $Path = ''
    )

    # Strong provider prefixes take precedence over example/placeholder names.
    if ($Text -match '(?<![A-Za-z0-9])(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{20,})' -or
        $Text -cmatch '(?<![A-Za-z0-9])(?:(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35})(?![A-Za-z0-9])') {
        return $true
    }
    $configuration = $Path -match '(?:^|/)\.env\.example$|\.(?:ini|conf|config|properties|toml|ya?ml)$'
    $patterns = @(
        '(?i)\bBearer[ \t]+(?<value>[A-Za-z0-9._~+/=-]+)',
        '(?im)(?<![\w-])(?:[a-z0-9]+[-_])*api[-_.]?key["'']?[ \t]*[:=][ \t]*(?:(?<quote>["''\x60])(?<value>[^"''\x60\s]+)\k<quote>|(?<bare>[a-z0-9._~+/=:@-]+)(?=[ \t,;#}\r\n]|$))'
    )
    foreach ($pattern in $patterns) {
        foreach ($item in [regex]::Matches($Text, $pattern)) {
            $value = $item.Groups['value'].Value
            if ($item.Groups['bare'].Success) {
                $value = $item.Groups['bare'].Value
                # Unquoted language identifiers are expressions, not literals.
                if (-not $configuration -and $value -match '^[a-z_]\w*(?:\.[a-z_]\w*)*$') { continue }
            }
            if ($value -match '^(?:<[^<>]+>|(?:your|replace|insert|example|sample|synthetic|dummy|fake|test|mock|placeholder|redacted)(?:[-_.](?:api|access|secret|token|key|value|here|only|test|fixture|example|[0-9]+))*|change[-_]?me|token|api[_-]?key|none|null|undefined|x+|\*+)$' -or
                $value -match '^(?:process\.env\.|os\.environ|\$|%[A-Z0-9_]+%$|\{\{)') { continue }
            return $true
        }
    }
    return $false
}

function Test-AllowedPublicPath {
    param([Parameter(Mandatory = $true)][string] $Path)

    $normalized = $Path.Replace('\', '/')
    if (Test-ForbiddenPath -Path $normalized) {
        return $false
    }
    if ($normalized -in $allowedExactFiles) {
        return $true
    }
    return $normalized.StartsWith('app/', [StringComparison]::Ordinal) -or
        $normalized.StartsWith('scripts/', [StringComparison]::Ordinal)
}

function Test-BytePrefix {
    param(
        [Parameter(Mandatory = $true)][byte[]] $Bytes,
        [Parameter(Mandatory = $true)][byte[]] $Prefix,
        [int] $Offset = 0
    )

    if ($Bytes.Length -lt ($Offset + $Prefix.Length)) {
        return $false
    }
    for ($index = 0; $index -lt $Prefix.Length; $index += 1) {
        if ($Bytes[$Offset + $index] -ne $Prefix[$index]) {
            return $false
        }
    }
    return $true
}

function Test-MediaSignature {
    param([AllowNull()][byte[]] $Bytes)

    if ($null -eq $Bytes -or $Bytes.Length -eq 0) {
        return $false
    }

    $binarySignatures = @(
        [byte[]](0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
        [byte[]](0xff, 0xd8, 0xff),
        [Text.Encoding]::ASCII.GetBytes('GIF87a'),
        [Text.Encoding]::ASCII.GetBytes('GIF89a'),
        [Text.Encoding]::ASCII.GetBytes('OggS'),
        [Text.Encoding]::ASCII.GetBytes('fLaC'),
        [Text.Encoding]::ASCII.GetBytes('ID3'),
        [Text.Encoding]::ASCII.GetBytes('FLV'),
        [Text.Encoding]::ASCII.GetBytes('MThd'),
        [byte[]](0x1a, 0x45, 0xdf, 0xa3),
        [byte[]](0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c),
        [Text.Encoding]::ASCII.GetBytes('%PDF-')
    )
    foreach ($signature in $binarySignatures) {
        if (Test-BytePrefix -Bytes $Bytes -Prefix $signature) {
            return $true
        }
    }

    if ($Bytes.Length -ge 12 -and (Test-BytePrefix -Bytes $Bytes -Prefix ([Text.Encoding]::ASCII.GetBytes('RIFF')))) {
        $riffType = [Text.Encoding]::ASCII.GetString($Bytes, 8, 4)
        if ($riffType -in @('WEBP', 'WAVE', 'AVI ')) {
            return $true
        }
    }
    if ($Bytes.Length -ge 8 -and [Text.Encoding]::ASCII.GetString($Bytes, 4, 4) -eq 'ftyp') {
        return $true
    }
    if ($Bytes.Length -ge 2 -and $Bytes[0] -eq 0xff -and $Bytes[1] -in @(0xfb, 0xf3, 0xf2)) {
        return $true
    }
    if ($Bytes.Length -ge 2 -and $Bytes[0] -eq 0xff -and $Bytes[1] -in @(0xf1, 0xf9)) {
        return $true
    }
    if ($Bytes.Length -ge 4 -and (Test-BytePrefix -Bytes $Bytes -Prefix ([byte[]](0x00, 0x00, 0x01))) -and $Bytes[3] -in @(0xba, 0xb3)) {
        return $true
    }
    if ($Bytes.Length -ge 12 -and (Test-BytePrefix -Bytes $Bytes -Prefix ([Text.Encoding]::ASCII.GetBytes('FORM')))) {
        $formType = [Text.Encoding]::ASCII.GetString($Bytes, 8, 4)
        if ($formType -in @('AIFF', 'AIFC')) {
            return $true
        }
    }

    $prefixLength = [Math]::Min($Bytes.Length, 4096)
    $textPrefix = if ($Bytes.Length -ge 2 -and $Bytes[0] -eq 0xff -and $Bytes[1] -eq 0xfe) {
        [Text.Encoding]::Unicode.GetString($Bytes, 0, $prefixLength - ($prefixLength % 2))
    } elseif ($Bytes.Length -ge 2 -and $Bytes[0] -eq 0xfe -and $Bytes[1] -eq 0xff) {
        [Text.Encoding]::BigEndianUnicode.GetString($Bytes, 0, $prefixLength - ($prefixLength % 2))
    } elseif ($Bytes.Length -ge 4 -and $Bytes[1] -eq 0x00) {
        [Text.Encoding]::Unicode.GetString($Bytes, 0, $prefixLength - ($prefixLength % 2))
    } elseif ($Bytes.Length -ge 4 -and $Bytes[0] -eq 0x00) {
        [Text.Encoding]::BigEndianUnicode.GetString($Bytes, 0, $prefixLength - ($prefixLength % 2))
    } else {
        [Text.Encoding]::UTF8.GetString($Bytes, 0, $prefixLength)
    }
    return $textPrefix -match '(?is)^(?:\uFEFF)?\s*(?:<\?xml[^>]*>\s*)?(?:<!--.*?-->\s*)*(?:<!DOCTYPE\s+svg[^>]*>\s*)?<svg\b'
}

function Test-DocumentationTextSafe {
    param([AllowNull()][string] $Text)

    if ($null -eq $Text) {
        return $false
    }
    $forbiddenDocumentPatterns = @(
        '(?im)!\[[^\]]*\]\s*(?:\([^)]*\)|\[[^\]]*\])',
        '(?i)<\s*img\b',
        '(?i)shields\.io',
        '(?im)^\s*(?:```|~~~)\s*mermaid\b',
        '(?i)\bclass\s*=\s*["'']mermaid["'']',
        '(?i)\]\([^\)\r\n]*\.(?:png|jpe?g|gif|webp|svg|mp3|mp4|m4a|m4v|mov|avi|webm|wav|ogg|oga|opus|flac|aac|wma|wmv|mkv|mpeg|mpg|flv|aif|aiff|mid|midi)(?:[?#][^\)\r\n]*)?\)',
        '(?i)<(?:https?://|\.\.?/)[^>\r\n]+\.(?:png|jpe?g|gif|webp|svg|mp3|mp4|m4a|m4v|mov|avi|webm|wav|ogg|oga|opus|flac|aac|wma|wmv|mkv|mpeg|mpg|flv|aif|aiff|mid|midi)(?:[?#][^>\r\n]*)?>',
        '(?i)https?://[^\s<>\)]+\.(?:png|jpe?g|gif|webp|svg|mp3|mp4|m4a|m4v|mov|avi|webm|wav|ogg|oga|opus|flac|aac|wma|wmv|mkv|mpeg|mpg|flv|aif|aiff|mid|midi)(?:[?#][^\s<>\)]*)?'
    )
    foreach ($pattern in $forbiddenDocumentPatterns) {
        if ($Text -match $pattern) {
            return $false
        }
    }
    return $true
}

function Invoke-PolicySelfTest {
    $requiredPolicyPaths = @(
        'app/browser-agent/windows/build.ps1',
        'app/browser-agent/windows/check-package.mjs',
        'app/browser-agent/windows/test/campus.mjs',
        'app/browser-agent/windows/test/archive.mjs',
        'app/tests/test_public_documentation.py',
        'app/tests/test_public_scripts.py',
        'scripts/Initialize-PrivateOverlay.ps1'
    ) + $communityFiles + ($documentationFiles | Where-Object { $_ -like 'docs/*' }) + $githubFiles

    $allowedSamples = @(
        'README.md',
        'app/config/.env.example',
        'job_search_preferences.example.md',
        'app/browser-agent/windows/agent.mjs',
        'scripts/Test-PrivateWorkspace.ps1',
        'docs/security-and-privacy.zh-CN.md',
        '.github/ISSUE_TEMPLATE/config.yml',
        '.github/workflows/ci.yml'
    )
    $rejectedSamples = @(
        '.env.example',
        'app/.env',
        'app/config/.ENV.local',
        'app/.env.production',
        'app/.env.example.local',
        'scripts\secrets\MODELS.BIN',
        'scripts/client.PEM',
        'app/server.key',
        'scripts/client.p12',
        'app/keys/client.pfx',
        'private/resume_materials.md',
        'resume_materials_net.md',
        '求职资料库_央企科技_金融科技版.md',
        'private/job_search_preferences.md',
        'job_search_preferences.md',
        'docs/unreviewed.md',
        '.github/workflows/extra.yml',
        '.github/PULL_REQUEST_TEMPLATE.md',
        'app/preview.png',
        'docs/assets/screenshots/unapproved.png',
        'scripts/walkthrough.mp4'
    ) + $historicalScreenshots

    Write-CheckResult -Name 'policy-allowlist-positive' -Passed (
        @($allowedSamples | Where-Object { -not (Test-AllowedPublicPath -Path $_) }).Count -eq 0
    )
    Write-CheckResult -Name 'policy-allowlist-negative' -Passed (
        @($rejectedSamples | Where-Object { Test-AllowedPublicPath -Path $_ }).Count -eq 0
    )
    $sampleToken = 'Xf3' + 'kP8' + 'nZ9' + 'vS7' + 'jQ5' + 'mT4' + 'bY6' + 'wK2'
    $unsafeLiterals = @(
        ('sk-' + 'proj-' + $sampleToken),
        ('OPENAI_API_KEY=' + $sampleToken),
        ('"apiKey": "' + $sampleToken + '"'),
        ('Authorization: Bearer ' + $sampleToken),
        ('"x-api-key": "' + $sampleToken + '"')
    )
    $safeLiterals = @(
        'API_KEY=', 'apiKey: process.env.OPENAI_API_KEY', 'API_KEY=YOUR_API_KEY',
        'OPENAI_API_KEY=$env:OPENAI_API_KEY', 'Authorization: Bearer <token>',
        'Authorization: Bearer synthetic-token', 'x-api-key: $env:MY_KEY', 'const apiKey = otherKey;'
    )
    Write-CheckResult -Name 'policy-key-literals-blocked' -Passed (
        @($unsafeLiterals | Where-Object { -not (Test-KeyLiteral -Text $_ -Path 'app/.env.example') }).Count -eq 0
    )
    Write-CheckResult -Name 'policy-key-references-allowed' -Passed (
        @($safeLiterals | Where-Object { Test-KeyLiteral -Text $_ }).Count -eq 0
    )
    Write-CheckResult -Name 'policy-required-paths' -Passed (
        @($requiredPolicyPaths | Where-Object { $_ -notin $requiredFiles }).Count -eq 0
    )

    $mediaSamples = @(
        [byte[]](0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
        [byte[]](0xff, 0xd8, 0xff, 0xe0),
        [Text.Encoding]::ASCII.GetBytes('GIF89a fixture'),
        [Text.Encoding]::ASCII.GetBytes('RIFF0000WEBP'),
        [Text.Encoding]::UTF8.GetBytes('<?xml version="1.0"?><svg></svg>'),
        [Text.Encoding]::Unicode.GetBytes('<svg></svg>'),
        [Text.Encoding]::ASCII.GetBytes('0000ftypisom'),
        [Text.Encoding]::ASCII.GetBytes('OggSfixture'),
        [Text.Encoding]::ASCII.GetBytes('FLVfixture')
    )
    Write-CheckResult -Name 'policy-media-signatures-positive' -Passed (
        @($mediaSamples | Where-Object { -not (Test-MediaSignature -Bytes $_) }).Count -eq 0
    )
    Write-CheckResult -Name 'policy-media-signatures-negative' -Passed (
        -not (Test-MediaSignature -Bytes ([Text.Encoding]::UTF8.GetBytes('# Plain text')))
    )

    $unsafeDocuments = @(
        '![preview](preview.png)',
        '<img src="preview.example.test">',
        '[status](https://img.shields.io/example)',
        ('```mermaid' + "`n" + 'graph TD' + "`n" + '```'),
        '[recording](walkthrough.webm)',
        '<https://media.example.test/walkthrough.mp4>'
    )
    Write-CheckResult -Name 'policy-document-media-positive' -Passed (
        Test-DocumentationTextSafe -Text '# Text-only documentation`n[Guide](docs/README.md)'
    )
    Write-CheckResult -Name 'policy-document-media-negative' -Passed (
        @($unsafeDocuments | Where-Object {
            Test-DocumentationTextSafe -Text $_
        }).Count -eq 0
    )

    if ($script:FailureCount -eq 0) {
        Write-Output 'RESULT: PASS'
        exit 0
    }
    Write-Output "RESULT: FAIL ($($script:FailureCount) checks)"
    exit 1
}

if ($PolicySelfTest) {
    Invoke-PolicySelfTest
}

function Get-IndexText {
    param([Parameter(Mandatory = $true)][string] $Path)

    $contentLines = & git show (':' + $Path) 2>$null
    if ($LASTEXITCODE -ne 0) {
        return $null
    }
    return ($contentLines -join "`n")
}

function Get-WorkTreeText {
    param(
        [Parameter(Mandatory = $true)][string] $Root,
        [Parameter(Mandatory = $true)][string] $Path
    )

    $fullPath = Join-Path $Root $Path
    if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
        return $null
    }
    return Get-Content -LiteralPath $fullPath -Raw -Encoding UTF8
}

function Get-IndexBytes {
    param(
        [Parameter(Mandatory = $true)][string] $Root,
        [Parameter(Mandatory = $true)][string] $Path
    )

    if ($Path.Contains('"')) {
        return $null
    }
    $startInfo = [Diagnostics.ProcessStartInfo]::new()
    $startInfo.FileName = 'git'
    $startInfo.Arguments = "show --no-textconv `":$Path`""
    $startInfo.WorkingDirectory = $Root
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $startInfo
    $memory = [IO.MemoryStream]::new()
    try {
        $null = $process.Start()
        $process.StandardOutput.BaseStream.CopyTo($memory)
        $null = $process.StandardError.ReadToEnd()
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) {
            return $null
        }
        return ,$memory.ToArray()
    } finally {
        $memory.Dispose()
        $process.Dispose()
    }
}

function Get-WorkTreeBytes {
    param(
        [Parameter(Mandatory = $true)][string] $Root,
        [Parameter(Mandatory = $true)][string] $Path
    )

    $fullPath = Join-Path $Root $Path
    if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
        return $null
    }
    return ,[IO.File]::ReadAllBytes($fullPath)
}

if ($null -eq (Get-Command git -ErrorAction SilentlyContinue)) {
    throw 'Git is required.'
}

$scriptRepositoryCandidate = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$repositoryRoot = (& git -C $scriptRepositoryCandidate rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace(($repositoryRoot -join ''))) {
    throw 'Run this script inside the public Git repository.'
}
$repositoryRoot = ($repositoryRoot -join '').Trim()
Set-Location -LiteralPath $repositoryRoot

if ($Staged) {
    $stagedChanges = @(& git -c core.quotepath=false diff --cached --name-only)
    Write-CheckResult -Name 'staged-change-present' -Passed ($stagedChanges.Count -gt 0)
    $stagedPaths = @(& git -c core.quotepath=false diff --cached --name-only --diff-filter=ACMRT)
    Write-CheckResult -Name 'staged-path-allowlist' -Passed (
        @($stagedPaths | Where-Object { -not (Test-AllowedPublicPath -Path $_) }).Count -eq 0
    )
}

$trackedFiles = @(& git -c core.quotepath=false ls-files) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Sort-Object
$missingRequiredFiles = @($requiredFiles | Where-Object { $_ -notin $trackedFiles })
Write-CheckResult -Name 'required-public-files-present' -Passed ($missingRequiredFiles.Count -eq 0)
Write-CheckResult -Name 'tracked-file-allowlist' -Passed (
    @($trackedFiles | Where-Object { -not (Test-AllowedPublicPath -Path $_) }).Count -eq 0
)

$historyObjectLines = @(& git rev-list --objects --all 2>$null)
if ($LASTEXITCODE -ne 0) {
    throw 'Unable to inspect reachable Git objects.'
}
$historyPathsSafe = $true
foreach ($historyObjectLine in $historyObjectLines) {
    $separatorIndex = $historyObjectLine.IndexOf(' ')
    if ($separatorIndex -lt 0) {
        continue
    }
    $historicalPath = $historyObjectLine.Substring($separatorIndex + 1)
    if ([string]::IsNullOrWhiteSpace($historicalPath)) {
        continue
    }
    if ($historicalPath -cnotin $historicalScreenshots -and (Test-ForbiddenPath -Path $historicalPath)) {
        $historyPathsSafe = $false
        break
    }
}
Write-CheckResult -Name 'reachable-objects-have-no-private-paths' -Passed $historyPathsSafe

foreach ($trackedFile in $trackedFiles) {
    Write-CheckResult -Name "public-path:$trackedFile" -Passed (-not (Test-ForbiddenPath -Path $trackedFile))
}

$untrackedLines = @(
    @(& git status --porcelain --untracked-files=all) | Where-Object { $_ -match '^\?\?' }
)
Write-CheckResult -Name 'untracked-files-absent' -Passed ($untrackedLines.Count -eq 0)

$textExtensions = @('.md', '.ps1', '.txt', '.json', '.mjs', '.cjs', '.cs', '.yml', '.yaml', '.py', '.js', '.ts', '.tsx', '.css', '.html', '.gitignore', '.toml', '.ini', '.conf', '.config', '.properties')
$sensitivePatterns = @(
    '(?<!\d)1[3-9]\d{9}(?!\d)',
    '(?<!\d)\d{17}[\dXx](?!\d)',
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}',
    '(?<![0-9A-Fa-f])[0-9A-Fa-f]{64}(?![0-9A-Fa-f])',
    '(?i)(?<![A-Za-z0-9])[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\s\\]+',
    '(?i)(?:gh[pousr]_|sk-)[A-Za-z0-9_-]{20,}'
)
$sensitiveScanExempt = @('uv.lock')

foreach ($trackedFile in $trackedFiles) {
    [byte[]] $bytes = if ($Staged) {
        Get-IndexBytes -Root $repositoryRoot -Path $trackedFile
    } else {
        Get-WorkTreeBytes -Root $repositoryRoot -Path $trackedFile
    }
    $signatureSafe = $null -ne $bytes -and -not (Test-MediaSignature -Bytes $bytes)
    Write-CheckResult -Name "public-signature:$trackedFile" -Passed $signatureSafe

    $extension = [IO.Path]::GetExtension($trackedFile).ToLowerInvariant()
    $isTextFile = $textExtensions -contains $extension -or $trackedFile -in @('LICENSE', '.gitignore') -or
        $trackedFile -match '(^|/)\.env\.example$'
    if (-not $isTextFile) {
        continue
    }
    if ($trackedFile -in $sensitiveScanExempt) {
        Write-CheckResult -Name "public-content:$trackedFile" -Passed $true
        continue
    }

    $text = if ($Staged) {
        Get-IndexText -Path $trackedFile
    } else {
        Get-WorkTreeText -Root $repositoryRoot -Path $trackedFile
    }
    $contentSafe = $null -ne $text
    if ($contentSafe -and (Test-KeyLiteral -Text $text -Path $trackedFile)) {
        $contentSafe = $false
    }
    if ($contentSafe) {
        foreach ($pattern in $sensitivePatterns) {
            if ($text -match $pattern) {
                $contentSafe = $false
                break
            }
        }
    }
    Write-CheckResult -Name "public-content:$trackedFile" -Passed $contentSafe
}

foreach ($documentFile in $documentationFiles) {
    if ($documentFile -notin $trackedFiles) {
        continue
    }
    $documentText = if ($Staged) {
        Get-IndexText -Path $documentFile
    } else {
        Get-WorkTreeText -Root $repositoryRoot -Path $documentFile
    }
    Write-CheckResult -Name "text-only-document:$documentFile" -Passed (
        Test-DocumentationTextSafe -Text $documentText
    )
}

$agentsText = if ($Staged) { Get-IndexText -Path 'AGENTS.md' } else { Get-WorkTreeText -Root $repositoryRoot -Path 'AGENTS.md' }
$materialsText = if ($Staged) { Get-IndexText -Path 'resume_materials.example.md' } else { Get-WorkTreeText -Root $repositoryRoot -Path 'resume_materials.example.md' }
$preferencesText = if ($Staged) { Get-IndexText -Path 'job_search_preferences.example.md' } else { Get-WorkTreeText -Root $repositoryRoot -Path 'job_search_preferences.example.md' }
$e2eSpecText = if ($Staged) { Get-IndexText -Path 'app/browser-agent/windows/test/campus.mjs' } else { Get-WorkTreeText -Root $repositoryRoot -Path 'app/browser-agent/windows/test/campus.mjs' }
$archiveTestText = if ($Staged) { Get-IndexText -Path 'app/browser-agent/windows/test/archive.mjs' } else { Get-WorkTreeText -Root $repositoryRoot -Path 'app/browser-agent/windows/test/archive.mjs' }

$requiredAgentRules = @(
    'Settings → Computer use',
    'Allow once',
    'Allow all',
    '不创建新账号',
    '无需再次确认资料传输',
    '## 多条经历的填写顺序',
    '按结束时间从近到远排列',
    '背景调查授权始终停止询问',
    '不愿自我披露',
    '最终提交',
    'private/resume_materials_net.md',
    'private/求职资料库_央企科技_金融科技版.md',
    'private/job_search_preferences.md',
    '不设置固定页数或岗位数量上限',
    '不能把单个关键词结果视为全站结果',
    'app/',
    '## 完成前检查与复核摘要',
    '不得点击最终提交',
    '不自动归档或同步邮箱'
)
foreach ($rule in $requiredAgentRules) {
    Write-CheckResult -Name 'required-agent-rule' -Passed ($null -ne $agentsText -and $agentsText.Contains($rule))
}

$requiredE2ESafetyRules = @(
    @{ Name = 'e2e-final-submit-remains-zero'; Text = $e2eSpecText; Snippet = 'assert.equal(report.attempts,0)' },
    @{ Name = 'e2e-isolated-workspace'; Text = $e2eSpecText; Snippet = 'mkdtemp(path.join(tmpdir()' },
    @{ Name = 'archive-confirmation-required'; Text = $archiveTestText; Snippet = 'assert.throws(()=>newEntry(task,{...facts,confirmed})' },
    @{ Name = 'archive-private-fields-excluded'; Text = $archiveTestText; Snippet = 'assert.doesNotMatch(JSON.stringify(row)' }
)
foreach ($rule in $requiredE2ESafetyRules) {
    Write-CheckResult -Name $rule.Name -Passed ($null -ne $rule.Text -and $rule.Text.Contains($rule.Snippet))
}

$requiredMaterialSections = @(
    '## 投递默认值与授权',
    '### 招聘来源',
    '### 城市与面试',
    '### 到岗时间与实习周期',
    '### 经历与成果的填写顺序',
    '### 敏感个人信息填写授权',
    '### 站点填写与草稿保存授权',
    '### 简历附件替换授权',
    '### 声明与自愿披露授权'
)
foreach ($section in $requiredMaterialSections) {
    Write-CheckResult -Name 'required-template-section' -Passed ($null -ne $materialsText -and $materialsText.Contains($section))
}

$placeholderCount = if ($null -eq $materialsText) { 0 } else { [regex]::Matches($materialsText, '<[^>`r`n]+>').Count }
Write-CheckResult -Name 'template-has-placeholders' -Passed ($placeholderCount -ge 30)

$requiredPreferenceSections = @(
    '## 岗位范围',
    '## 优先方向',
    '## JD 判断偏好'
)
foreach ($section in $requiredPreferenceSections) {
    Write-CheckResult -Name 'required-preference-template-section' -Passed ($null -ne $preferencesText -and $preferencesText.Contains($section))
}

$preferencePlaceholderCount = if ($null -eq $preferencesText) { 0 } else { [regex]::Matches($preferencesText, '<[^>`r`n]+>').Count }
Write-CheckResult -Name 'preference-template-has-placeholders' -Passed ($preferencePlaceholderCount -ge 6)

if ($script:FailureCount -eq 0) {
    Write-Output 'RESULT: PASS'
    exit 0
}

Write-Output "RESULT: FAIL ($($script:FailureCount) checks)"
exit 1
