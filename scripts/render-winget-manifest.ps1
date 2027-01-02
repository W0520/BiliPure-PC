[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Version,

    [Parameter(Mandatory = $true)]
    [string]$InstallerSha256,

    [Parameter(Mandatory = $true)]
    [string]$ReleaseDate,

    [Parameter(Mandatory = $false)]
    [string]$SetupUrl = "",

    [Parameter(Mandatory = $false)]
    [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"

# 规范化并校验版本号（去除前导 v/V）
$cleanVersion = $Version.Trim() -replace '^[vV]', ''
if ($cleanVersion -notmatch '^\d+\.\d+\.\d+([-.+][0-9A-Za-z.-]+)?$') {
    throw "Invalid -Version '$Version'. Expected semantic version such as '0.6.0'."
}

# 校验 64 位十六进制 SHA-256 并统一大写
$cleanSha = $InstallerSha256.Trim().ToUpperInvariant()
if ($cleanSha -notmatch '^[0-9A-F]{64}$') {
    throw "Invalid -InstallerSha256 '$InstallerSha256'. Must be exactly 64 hexadecimal characters."
}

# 校验 YYYY-MM-DD 发布日期
$cleanDate = $ReleaseDate.Trim()
if ($cleanDate -notmatch '^\d{4}-\d{2}-\d{2}$') {
    throw "Invalid -ReleaseDate '$ReleaseDate'. Expected format 'YYYY-MM-DD'."
}
$parsedDate = [datetime]::MinValue
$dateOk = [datetime]::TryParseExact(
    $cleanDate,
    "yyyy-MM-dd",
    [System.Globalization.CultureInfo]::InvariantCulture,
    [System.Globalization.DateTimeStyles]::None,
    [ref]$parsedDate
)
if (-not $dateOk) {
    throw "Invalid calendar date for -ReleaseDate '$ReleaseDate'."
}

if ([string]::IsNullOrWhiteSpace($SetupUrl)) {
    $resolvedSetupUrl = "https://github.com/W0520/BiliPure-PC/releases/download/v$cleanVersion/BiliPure-PC-v$cleanVersion-x64-setup.exe"
} else {
    $resolvedSetupUrl = $SetupUrl.Trim()
    $parsedSetupUri = $null
    if (-not [System.Uri]::TryCreate($resolvedSetupUrl, [System.UriKind]::Absolute, [ref]$parsedSetupUri) -or
        $parsedSetupUri.Scheme -ne "https" -or
        $parsedSetupUri.Host -ne "github.com" -or
        -not $parsedSetupUri.AbsolutePath.StartsWith("/W0520/BiliPure-PC/releases/download/")) {
        throw "Invalid -SetupUrl '$SetupUrl'. Must be an HTTPS URL under https://github.com/W0520/BiliPure-PC/releases/download/."
    }
}

if ([string]::IsNullOrWhiteSpace($OutputDir)) {
    $resolvedOutputDir = Join-Path $env:TEMP ("winget-manifest-W0520.BiliPurePC-" + $cleanVersion)
} else {
    $resolvedOutputDir = $OutputDir.Trim()
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$templateDir = Join-Path $repoRoot "packaging\winget\templates"
if (-not (Test-Path -LiteralPath $templateDir)) {
    throw "WinGet template directory not found: $templateDir"
}

$templateFiles = @(
    "W0520.BiliPurePC.yaml",
    "W0520.BiliPurePC.installer.yaml",
    "W0520.BiliPurePC.locale.en-US.yaml",
    "W0520.BiliPurePC.locale.zh-CN.yaml"
)

if (-not (Test-Path -LiteralPath $resolvedOutputDir)) {
    New-Item -ItemType Directory -Force -Path $resolvedOutputDir | Out-Null
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$renderedPaths = @()

foreach ($fileName in $templateFiles) {
    $srcPath = Join-Path $templateDir $fileName
    if (-not (Test-Path -LiteralPath $srcPath)) {
        throw "Missing WinGet manifest template: $srcPath"
    }

    $content = [System.IO.File]::ReadAllText($srcPath, $utf8NoBom)
    $content = $content.Replace("<VERSION>", $cleanVersion)
    $content = $content.Replace("<SETUP_URL>", $resolvedSetupUrl)
    $content = $content.Replace("<SETUP_SHA256>", $cleanSha)
    $content = $content.Replace("<RELEASE_DATE>", $cleanDate)

    if ($content -match '<(VERSION|SETUP_URL|SETUP_SHA256|RELEASE_DATE)>') {
        throw "Unresolved placeholder found after rendering $fileName"
    }

    $dstPath = Join-Path $resolvedOutputDir $fileName
    [System.IO.File]::WriteAllText($dstPath, $content, $utf8NoBom)
    $renderedPaths += $dstPath
}

Write-Host "Rendered WinGet 1.10.0 manifests for W0520.BiliPurePC v${cleanVersion}:"
foreach ($p in $renderedPaths) {
    Write-Host "  - $p"
}
Write-Host ""
Write-Host "Next steps before opening a PR to microsoft/winget-pkgs:"
Write-Host "  1. winget validate --manifest `"$resolvedOutputDir`""
Write-Host "  2. Test install/uninstall inside Windows Sandbox (winget install --manifest `"$resolvedOutputDir`")"
Write-Host "  3. Copy files to manifests/w/W0520/BiliPurePC/$cleanVersion/ in your winget-pkgs fork"
