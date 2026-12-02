# Gỡ bỏ hoàn toàn Word Add-in khỏi Microsoft Word và xóa chứng chỉ SSL cục bộ (nếu có)
$ErrorActionPreference = "SilentlyContinue"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CertsDir = Join-Path $ScriptDir "certs"
$wefDevKey = "HKCU:\Software\Microsoft\Office\16.0\WEF\Developer"
$vercelGuid = "9c5a8d23-4f1b-4e7a-8d32-8b6c4f9a2135"
$localGuid  = "8b4f7c12-3e9a-4d6f-9c21-7a5b3e8f1024"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "   GO BO WORD ADD-IN: TRO LY DO HOA TOAN HOC" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Xóa đăng ký Add-in khỏi Registry của Microsoft Office
if (Test-Path $wefDevKey) {
    Remove-ItemProperty -Path $wefDevKey -Name $vercelGuid -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $wefDevKey -Name $localGuid -ErrorAction SilentlyContinue
    Write-Host "[1/3] Da xoa dang ky Add-in khoi Microsoft Word (Registry)." -ForegroundColor Green
} else {
    Write-Host "[1/3] Khong tim thay khoa Registry Add-in (da sach)." -ForegroundColor Gray
}

# 2. Xóa chứng chỉ SSL tự ký cục bộ (nếu từng cài bản local)
$removedCerts = 0
foreach ($storePath in @("Cert:\CurrentUser\My", "Cert:\CurrentUser\Root")) {
    $certs = Get-ChildItem -Path $storePath | Where-Object { $_.FriendlyName -eq "TroLiDoHoaWordAddin" }
    foreach ($c in $certs) {
        Remove-Item -Path $c.PSPath -Force -ErrorAction SilentlyContinue
        $removedCerts++
    }
}
if ($removedCerts -gt 0) {
    Write-Host "[2/3] Da go bo $removedCerts chung chi SSL cuc bo (TroLiDoHoaWordAddin)." -ForegroundColor Green
} else {
    Write-Host "[2/3] Khong co chung chi SSL cuc bo nao can go bo." -ForegroundColor Gray
}

# 3. Xóa thư mục certs tạm nếu có
if (Test-Path $CertsDir) {
    Remove-Item -Path $CertsDir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "[3/3] Da don dep thu muc word-addin\certs." -ForegroundColor Green
} else {
    Write-Host "[3/3] Thu muc certs khong ton tai (da sach)." -ForegroundColor Gray
}

Write-Host ""
Write-Host "Da go bo hoan tat! Khoi dong lai Microsoft Word (neu dang mo) de cap nhat." -ForegroundColor Cyan
