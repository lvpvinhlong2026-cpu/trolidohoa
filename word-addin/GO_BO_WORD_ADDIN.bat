@echo off
chcp 65001 >nul
echo Dang go bo Word Add-in khoi Microsoft Word...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall-word-addin.ps1"
echo.
pause
