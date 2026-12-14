# Chạy Nội Bài Food trên Windows: bật app + DB, seed demo lần đầu, mở trình duyệt.
# Cách dùng: nhấp phải > "Run with PowerShell", hoặc: powershell -ExecutionPolicy Bypass -File scripts\windows\chay.ps1
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$Url = 'http://localhost:3000'
$TimeoutSeconds = 180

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

# Chạy lệnh docker, hiện kết quả ra màn hình; thất bại (theo mã thoát) thì dừng.
function Invoke-Docker {
    $a = $args
    Invoke-Native { & docker @a | Out-Host } | Out-Null
    if ($script:NativeExit -ne 0) { Stop-Loi "Lệnh 'docker $($a -join ' ')' không thành công (mã $($script:NativeExit))." }
}

Set-Location (Join-Path $PSScriptRoot '..\..')

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Stop-Loi 'Không tìm thấy Docker. Hãy cài Docker Desktop rồi chạy lại.'
}
Invoke-Native { & docker info *> $null } | Out-Null
if ($script:NativeExit -ne 0) {
    Stop-Loi 'Docker Desktop chưa chạy. Hãy mở Docker Desktop, đợi biểu tượng báo "Running" rồi chạy lại.'
}
if (-not (Test-Path -LiteralPath '.env')) {
    Stop-Loi 'Chưa có tệp .env. Hãy sao chép .env.example thành .env, điền giá trị rồi chạy lại.'
}

Write-Host 'Đang khởi động ứng dụng (lần đầu có thể mất vài phút)...'
Invoke-Docker compose up -d --build

# Seed demo lần đầu: chỉ khi bảng món ăn chưa có dòng nào.
$count = Invoke-Native { & docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "SELECT count(*) FROM \"Dish\""' 2>$null }
if ($script:NativeExit -ne 0) {
    Stop-Loi 'Không kiểm tra được cơ sở dữ liệu. Chạy "docker compose logs" để xem chi tiết.'
}
if ((($count | Out-String).Trim()) -eq '0') {
    Write-Host 'Cơ sở dữ liệu còn trống, đang nạp dữ liệu demo...'
    Invoke-Docker compose --profile seed run --rm seed --demo
} else {
    Write-Host 'Đã có dữ liệu, bỏ qua bước nạp demo.'
}

Write-Host "Đang chờ $Url sẵn sàng (tối đa $TimeoutSeconds giây)..."
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$ready = $false
while ((Get-Date) -lt $deadline) {
    try {
        $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5
        if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { $ready = $true; break }
    } catch {
        if ($_.Exception.Response) { $ready = $true; break }
    }
    Start-Sleep -Seconds 3
}
if (-not $ready) {
    Stop-Loi "Quá $TimeoutSeconds giây mà $Url vẫn chưa sẵn sàng. Chạy 'docker compose logs app' để xem nguyên nhân."
}

Write-Host "Sẵn sàng! Đang mở $Url" -ForegroundColor Green
Start-Process $Url
