@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.workbuddy\binaries\node\versions\22.23.4-6;%PATH%"
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0"
