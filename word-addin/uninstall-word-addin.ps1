# Gỡ bỏ hoàn toàn Word Add-in khỏi Microsoft Word (TrustedCatalogs, Shared Folder, Developer Registry)
$ErrorActionPreference = "SilentlyContinue"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CertsDir = Join-Path $ScriptDir "certs"
$CatalogDir = Join-Path $env:LOCALAPPDATA "TroLiDoHoaWordAddin"
$ShareName = "TroLiDoHoaAddin"
$CatalogGuid = "{D4F8A1B2-7C3E-4E9A-8B12-1F2E3D4C5B6A}"
$wefDevKey = "HKCU:\Software\Microsoft\Office\16.0\WEF\Developer"
$trustedKey = "HKCU:\Software\Microsoft\Office\16.0\WEF\TrustedCatalogs\$CatalogGuid"
$vercelGuid = "9c5a8d23-4f1b-4e7a-8d32-8b6c4f9a2135"
$localGuid  = "8b4f7c12-3e9a-4d6f-9c21-7a5b3e8f1024"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "   GO BO WORD ADD-IN: TRO LY DO HOA TOAN HOC" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Xóa TrustedCatalogs & Developer Registry
if (Test-Path $trustedKey) {
    Remove-Item -Path $trustedKey -Recurse -Force -ErrorAction SilentlyContinue
}
if (Test-Path $wefDevKey) {
    Remove-ItemProperty -Path $wefDevKey -Name $vercelGuid -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $wefDevKey -Name $localGuid -ErrorAction SilentlyContinue
}
Write-Host "[1/3] Da xoa dang ky Add-in khoi Microsoft Word (Registry)." -ForegroundColor Green

# 2. Gỡ bỏ Shared Folder và thư mục catalog
if (Get-SmbShare -Name $ShareName -ErrorAction SilentlyContinue) {
    Remove-SmbShare -Name $ShareName -Force -ErrorAction SilentlyContinue
    Write-Host "[2/3] Da go bo Shared Folder ($ShareName)." -ForegroundColor Green
} else {
    Write-Host "[2/3] Khong co Shared Folder nao can go bo." -ForegroundColor Gray
}
if (Test-Path $CatalogDir) {
    Remove-Item -Path $CatalogDir -Recurse -Force -ErrorAction SilentlyContinue
}

# 3. Dọn chứng chỉ SSL cục bộ nếu từng cài trước đây
foreach ($storePath in @("Cert:\CurrentUser\My", "Cert:\CurrentUser\Root")) {
    Get-ChildItem -Path $storePath | Where-Object { $_.FriendlyName -eq "TroLiDoHoaWordAddin" } | ForEach-Object {
        Remove-Item -Path $_.PSPath -Force -ErrorAction SilentlyContinue
    }
}
if (Test-Path $CertsDir) {
    Remove-Item -Path $CertsDir -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "[3/3] Da don dep sach se du lieu tam." -ForegroundColor Green

Write-Host ""
Write-Host "Da go bo hoan tat! Khoi dong lai Microsoft Word (neu dang mo)." -ForegroundColor Cyan
