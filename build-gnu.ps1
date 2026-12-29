$ErrorActionPreference = "Stop"

$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$GnuBase = if ($env:BILIPURE_GNU_BASE) { $env:BILIPURE_GNU_BASE } else { "C:\dev\bilipure-gnu" }
$DistDir = Join-Path $ProjectDir "release-dist"

if (!(Test-Path "$GnuBase\rustup") -or !(Test-Path "$GnuBase\w64\bin\gcc.exe")) {
    Write-Error "未找到纯 ASCII GNU 工具链目录: $GnuBase"
    exit 1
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
Set-Content -LiteralPath $NoBuildCfg -Value '{"build":{"beforeBuildCommand":null}}' -Encoding UTF8
try {
    npx tauri build --target x86_64-pc-windows-gnu --no-bundle --config $NoBuildCfg
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Remove-Item -LiteralPath $NoBuildCfg -Force -ErrorAction SilentlyContinue
}

Write-Host "[3/3] 同步输出至标准权限运行目录 $DistDir ..." -ForegroundColor Cyan
$runningProc = Get-Process -Name "bilipure-pc" -ErrorAction SilentlyContinue
if ($runningProc) {
    Write-Host "检测到残留 bilipure-pc 进程，正在结束以解除文件占用..." -ForegroundColor Yellow
    $runningProc | Stop-Process -Force
    Start-Sleep -Milliseconds 600
}
$ReleaseDir = "$GnuBase\target\x86_64-pc-windows-gnu\release"
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

Copy-Item "$ReleaseDir\bilipure-pc.exe" "$DistDir\bilipure-pc.exe" -Force
$LoaderDll = Get-ChildItem $ReleaseDir -Recurse -Filter "WebView2Loader.dll" | Select-Object -First 1
if ($LoaderDll) {
    Copy-Item $LoaderDll.FullName "$DistDir\WebView2Loader.dll" -Force
}

Write-Host "构建完成！请运行 $DistDir\bilipure-pc.exe 或双击项目目录下的 run-bilipure.bat" -ForegroundColor Green
