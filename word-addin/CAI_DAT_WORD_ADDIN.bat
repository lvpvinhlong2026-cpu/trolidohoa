@echo off
chcp 65001 >nul
:: Tự động xin quyền Administrator nếu chưa có để tạo Shared Folder cho Word
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Dang yeu cau quyen Administrator de dang ky Shared Folder cho Microsoft Word...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-word-addin.ps1"
echo.
pause
