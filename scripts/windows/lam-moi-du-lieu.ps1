# Xóa toàn bộ dữ liệu (kể cả ảnh đã tải lên) và nạp lại bộ demo.
# Cách dùng: powershell -ExecutionPolicy Bypass -File scripts\windows\lam-moi-du-lieu.ps1
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Stop-Loi([string]$msg) {
    Write-Host "LỖI: $msg" -ForegroundColor Red
    exit 1
}

# Chạy một lệnh ngoài (docker). Windows PowerShell 5.1 biến mọi dòng stderr thành lỗi dừng khi
# $ErrorActionPreference = 'Stop' và stderr bị chuyển hướng, nên tạm đặt 'Continue' khi chạy;
# thành công hay không chỉ dựa vào mã thoát ($script:NativeExit).
function Invoke-Native([scriptblock]$Command) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $out = & $Command
        $script:NativeExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $old
    }
    return $out
}

Set-Location (Join-Path $PSScriptRoot '..\..')

Write-Host 'CẢNH BÁO: thao tác này xóa TOÀN BỘ dữ liệu (đơn hàng, món, tài khoản quán, ảnh) và nạp lại bộ demo.' -ForegroundColor Yellow
$answer = Read-Host 'Gõ đúng chữ XOA (viết hoa) để đồng ý; nhấn Enter hoặc gõ gì khác để hủy'
if ($answer -cne 'XOA') {
    Write-Host 'Đã hủy. Dữ liệu không bị thay đổi.'
    exit 0
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Stop-Loi 'Không tìm thấy Docker. Hãy cài Docker Desktop rồi chạy lại.'
}
Invoke-Native { & docker info *> $null } | Out-Null
if ($script:NativeExit -ne 0) {
    Stop-Loi 'Docker Desktop chưa chạy. Hãy mở Docker Desktop rồi chạy lại.'
}
if (-not (Test-Path -LiteralPath '.env')) {
    Stop-Loi 'Chưa có tệp .env. Hãy sao chép .env.example thành .env rồi chạy lại.'
}

Write-Host 'Đang làm mới dữ liệu demo...'
Invoke-Native { & docker compose --profile seed run --rm --build seed --demo --reset | Out-Host } | Out-Null
if ($script:NativeExit -ne 0) {
    Stop-Loi "Làm mới dữ liệu không thành công (mã $($script:NativeExit)). Chạy 'docker compose logs' để xem chi tiết."
}
Write-Host 'Xong. Dữ liệu đã về bộ demo.' -ForegroundColor Green
