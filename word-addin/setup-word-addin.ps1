# Cài đặt Word Add-in vào Microsoft Word (hỗ trợ cả Shared Folder & Developer Registry)
$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ManifestSrc = Join-Path $ScriptDir "manifest.xml"
$CatalogDir = Join-Path $env:LOCALAPPDATA "TroLiDoHoaWordAddin"
$ShareName = "TroLiDoHoaAddin"
$CatalogGuid = "{D4F8A1B2-7C3E-4E9A-8B12-1F2E3D4C5B6A}"
$AddinGuid = "9c5a8d23-4f1b-4e7a-8d32-8b6c4f9a2135"
$OldLocalGuid = "8b4f7c12-3e9a-4d6f-9c21-7a5b3e8f1024"

if (-not (Test-Path $ManifestSrc)) {
    throw "Khong tim thay file manifest.xml tai: $ManifestSrc"
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "   CAI DAT WORD ADD-IN: TRO LY DO HOA TOAN HOC" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Tạo thư mục catalog riêng trong AppData\Local và chép manifest.xml vào
New-Item -ItemType Directory -Force -Path $CatalogDir | Out-Null
Copy-Item -Path $ManifestSrc -Destination (Join-Path $CatalogDir "manifest.xml") -Force
icacls $CatalogDir /grant "Everyone:(OI)(CI)R" /T 2>&1 | Out-Null

# 2. Dọn đăng ký Developer Registry cũ (tránh trùng lặp ID với Shared Folder)
$wefDevKey = "HKCU:\Software\Microsoft\Office\16.0\WEF\Developer"
if (Test-Path $wefDevKey) {
    Remove-ItemProperty -Path $wefDevKey -Name $OldLocalGuid -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $wefDevKey -Name $AddinGuid -ErrorAction SilentlyContinue
}

# 3. Tạo Shared Folder & đăng ký TrustedCatalogs (hiển thị mục "Shared Folder" / "Thư mục dùng chung" trong Word)
$existingShare = Get-SmbShare -Name $ShareName -ErrorAction SilentlyContinue
if (-not $existingShare) {
    try {
        New-SmbShare -Name $ShareName -Path $CatalogDir -ReadAccess "Everyone" -ErrorAction Stop | Out-Null
        Write-Host "[OK] Da tao Shared Folder: \\$env:COMPUTERNAME\$ShareName" -ForegroundColor Green
    } catch {
        Write-Host "[!] Can quyen Administrator de tao Shared Folder cho Word." -ForegroundColor Yellow
        Write-Host "    Vui long chuot phai vao CAI_DAT_WORD_ADDIN.bat -> Run as administrator." -ForegroundColor Yellow
    }
} else {
    Write-Host "[OK] Shared Folder da san sang: \\$env:COMPUTERNAME\$ShareName" -ForegroundColor Green
}

$trustedKey = "HKCU:\Software\Microsoft\Office\16.0\WEF\TrustedCatalogs\$CatalogGuid"
if (-not (Test-Path $trustedKey)) { New-Item -Path $trustedKey -Force | Out-Null }
New-ItemProperty -Path $trustedKey -Name "Id" -Value $CatalogGuid -PropertyType String -Force | Out-Null
New-ItemProperty -Path $trustedKey -Name "Url" -Value "\\$env:COMPUTERNAME\$ShareName" -PropertyType String -Force | Out-Null
New-ItemProperty -Path $trustedKey -Name "Flags" -Value 1 -PropertyType DWord -Force | Out-Null

Write-Host ""
Write-Host "CACH MO TRONG MICROSOFT WORD:" -ForegroundColor Cyan
Write-Host "1. Dong hoan toan Microsoft Word (neu dang mo) roi mo lai."
Write-Host "2. Vao tab Insert (Chen) -> Add-ins (Tien ich bo sung) -> My Add-ins (Tien ich cua toi)."
Write-Host "3. Chon tab 'SHARED FOLDER' (Thu muc dung chung) -> Chon 'Tro Ly Do Hoa Toan Hoc' -> Add."
Write-Host "4. Nut 'Tro Ly Do Hoa' se xuat hien ngay tren tab Home (Trang chu)!"
