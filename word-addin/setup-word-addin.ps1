# Cài đặt 1 chạm Word Add-in (Bản Web HTTPS: https://trolidohoa-three.vercel.app/)
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ManifestPath = Join-Path $ScriptDir "manifest.xml"
$wefDevKey = "HKCU:\Software\Microsoft\Office\16.0\WEF\Developer"
$addinGuid = "9c5a8d23-4f1b-4e7a-8d32-8b6c4f9a2135"
$oldLocalGuid = "8b4f7c12-3e9a-4d6f-9c21-7a5b3e8f1024"

if (-not (Test-Path $ManifestPath)) {
    throw "Khong tim thay file manifest.xml tai: $ManifestPath"
}

if (-not (Test-Path $wefDevKey)) {
    New-Item -Path $wefDevKey -Force | Out-Null
}

# Dọn bản cũ nếu có và đăng ký bản mới
Remove-ItemProperty -Path $wefDevKey -Name $oldLocalGuid -ErrorAction SilentlyContinue
New-ItemProperty -Path $wefDevKey -Name $addinGuid -Value $ManifestPath -PropertyType String -Force | Out-Null

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "   CAI DAT THANH CONG: WORD ADD-IN TRO LY DO HOA TOAN" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "CACH MO TRONG MICROSOFT WORD:" -ForegroundColor Yellow
Write-Host "1. Mo Microsoft Word -> Tab Chen (Insert) -> Add-ins -> My Add-ins."
Write-Host "2. Chon tab 'Developer Add-ins' -> Chon 'Tro Ly Do Hoa Toan Hoc'."
Write-Host "3. Nut 'Tro Ly Do Hoa' se xuat hien ngay tren tab Home (Trang chu)!"
Write-Host ""
Write-Host "Khi khong dung nua, chay GO_BO_WORD_ADDIN.bat de go bo sach se." -ForegroundColor Gray
