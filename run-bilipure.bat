@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "%~dp0bilipure-pc.exe" (
    start "" "%~dp0bilipure-pc.exe"
    exit /b 0
)
if exist "%~dp0release-dist\bilipure-pc.exe" (
    cd /d "%~dp0release-dist"
    start "" "%~dp0release-dist\bilipure-pc.exe"
    exit /b 0
)
echo [BiliPure PC] 未找到 bilipure-pc.exe，请先完成构建或完整解压便携包。
pause
exit /b 1
