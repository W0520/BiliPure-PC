$ErrorActionPreference = "Stop"

$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$GnuBase = if ($env:BILIPURE_GNU_BASE) { $env:BILIPURE_GNU_BASE } else { "C:\dev\bilipure-gnu" }
$DistDir = Join-Path $ProjectDir "release-dist"
$OrigTemp = $env:TEMP
$OrigTmp = $env:TMP

if (!(Test-Path "$GnuBase\rustup") -or !(Test-Path "$GnuBase\w64\bin\gcc.exe")) {
    Write-Error "未找到纯 ASCII GNU 工具链目录: $GnuBase"
    exit 1
}

# 构建前校验三处核心版本号一致性
$pkgVer = [string](Get-Content -LiteralPath (Join-Path $ProjectDir "package.json") -Raw -Encoding UTF8 | ConvertFrom-Json).version
$tauriVer = [string](Get-Content -LiteralPath (Join-Path $ProjectDir "src-tauri\tauri.conf.json") -Raw -Encoding UTF8 | ConvertFrom-Json).version
$cargoText = Get-Content -LiteralPath (Join-Path $ProjectDir "src-tauri\Cargo.toml") -Raw -Encoding UTF8
if ($cargoText -notmatch '(?ms)^\[package\].*?^version\s*=\s*"([^"]+)"') {
    throw "无法从 src-tauri/Cargo.toml 解析 [package].version"
}
$cargoVer = $Matches[1]
if (($pkgVer -ne $tauriVer) -or ($pkgVer -ne $cargoVer)) {
    throw "版本号不一致：package.json=$pkgVer, tauri.conf.json=$tauriVer, Cargo.toml=$cargoVer"
}

Write-Host "[1/3] 构建前端静态资源 (dist/)..." -ForegroundColor Cyan
Set-Location $ProjectDir
$ViteTmp = Join-Path $ProjectDir ".vite-tmp"
New-Item -ItemType Directory -Force -Path $ViteTmp | Out-Null
try {
    $env:TEMP = $ViteTmp
    $env:TMP = $ViteTmp
    npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    $env:TEMP = $OrigTemp
    $env:TMP = $OrigTmp
    Remove-Item -Recurse -Force $ViteTmp -ErrorAction SilentlyContinue
}

Write-Host "[2/3] 使用纯 ASCII GNU 工具链编译 Release 可执行文件..." -ForegroundColor Cyan
$env:TEMP = "$GnuBase\tmp"
$env:TMP = "$GnuBase\tmp"
$env:RUSTUP_HOME = "$GnuBase\rustup"
$env:CARGO_HOME = "$GnuBase\cargo"
$env:CARGO_TARGET_DIR = "$GnuBase\target"
$UserCargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
$env:PATH = "$UserCargoBin;$env:CARGO_HOME\bin;$GnuBase\w64\bin;$env:PATH"

New-Item -ItemType Directory -Force -Path "$GnuBase\tmp" | Out-Null
$NoBuildCfg = Join-Path "$GnuBase\tmp" "tauri-nobuild.json"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($NoBuildCfg, '{"build":{"beforeBuildCommand":null}}', $Utf8NoBom)
try {
    npx tauri build --target x86_64-pc-windows-gnu --no-bundle --config $NoBuildCfg
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    $env:TEMP = $OrigTemp
    $env:TMP = $OrigTmp
    Remove-Item -LiteralPath $NoBuildCfg -Force -ErrorAction SilentlyContinue
}

Write-Host "[3/3] 校验并同步输出至标准权限运行目录 $DistDir ..." -ForegroundColor Cyan
$ReleaseDir = "$GnuBase\target\x86_64-pc-windows-gnu\release"
$BuiltExe = Join-Path $ReleaseDir "bilipure-pc.exe"
$ObjdumpExe = "$GnuBase\w64\bin\objdump.exe"
if (Test-Path -LiteralPath $ObjdumpExe) {
    $objdumpLines = & $ObjdumpExe -p $BuiltExe
    if ($LASTEXITCODE -ne 0) {
        throw "构建门禁失败：objdump 执行失败 (exit=$LASTEXITCODE)"
    }
    $impOut = $objdumpLines | Select-String -Pattern "DLL Name:\s*(libgcc_s_seh-1\.dll|libstdc\+\+-6\.dll|libwinpthread-1\.dll)"
    if ($impOut) {
        throw "构建门禁失败：bilipure-pc.exe 误引入 MinGW 运行时 DLL：$($impOut -join ', ')"
    }
}

$runningProcs = Get-Process -Name "bilipure-pc" -ErrorAction SilentlyContinue | Where-Object {
    try { $_.Path -and $_.Path.StartsWith($DistDir, [System.StringComparison]::OrdinalIgnoreCase) } catch { $false }
}
if ($runningProcs) {
    Write-Host "检测到 $DistDir 内残留 bilipure-pc 进程，正在结束以解除文件占用..." -ForegroundColor Yellow
    $runningProcs | Stop-Process -Force
    Start-Sleep -Milliseconds 600
}
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

Copy-Item -LiteralPath $BuiltExe -Destination (Join-Path $DistDir "bilipure-pc.exe") -Force
Copy-Item -LiteralPath (Join-Path $ProjectDir "run-bilipure.bat") -Destination (Join-Path $DistDir "run-bilipure.bat") -Force
Copy-Item -LiteralPath (Join-Path $ProjectDir "README.md") -Destination (Join-Path $DistDir "README.md") -Force
Copy-Item -LiteralPath (Join-Path $ProjectDir "THIRD_PARTY_NOTICES.md") -Destination (Join-Path $DistDir "THIRD_PARTY_NOTICES.md") -Force
$LoaderDll = Get-ChildItem -LiteralPath $ReleaseDir -Recurse -Filter "WebView2Loader.dll" -File -ErrorAction SilentlyContinue | Where-Object { $_.FullName -match 'x64' } | Select-Object -First 1
if ($LoaderDll) {
    Copy-Item -LiteralPath $LoaderDll.FullName -Destination (Join-Path $DistDir "WebView2Loader.dll") -Force
}

$ExeHash = (Get-FileHash -LiteralPath (Join-Path $DistDir "bilipure-pc.exe") -Algorithm SHA256).Hash.ToUpperInvariant()
$SumsPath = Join-Path $DistDir "SHA256SUMS.txt"
[System.IO.File]::WriteAllText($SumsPath, "$ExeHash  bilipure-pc.exe`n", $Utf8NoBom)

Write-Host "构建完成 (v$pkgVer, SHA-256: $ExeHash)！请运行 $DistDir\bilipure-pc.exe 或双击 run-bilipure.bat" -ForegroundColor Green
