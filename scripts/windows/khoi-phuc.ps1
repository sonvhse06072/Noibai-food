# Khôi phục Nội Bài Food (chạy bằng Docker Desktop) từ một bản do sao-luu.ps1 hoặc scripts/sao-luu.sh tạo ra.
# GHI ĐÈ toàn bộ dữ liệu trong cơ sở dữ liệu và toàn bộ ảnh đã tải lên. Ứng dụng phải đang chạy.
# Cách dùng: powershell -ExecutionPolicy Bypass -File scripts\windows\khoi-phuc.ps1 [-Ban 20261216-213000] [-ThuMuc DIR] [-Yes]
#   -Ban     mốc thời gian hoặc đường dẫn tệp .dump / -anh.tar.gz; bỏ trống = bản mới nhất
#   -ThuMuc  thư mục sao lưu (mặc định thư mục backups trong repo)
#   -Yes     không hỏi xác nhận
param(
    [string]$Ban = '',
    [string]$ThuMuc = '',
    [switch]$Yes
)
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

# Lệnh trong container không dùng dấu nháy kép: PowerShell 5.1 truyền sai dấu " lồng trong tham số.
function Test-ServiceRunning([string]$Service) {
    $id = Invoke-Native { & docker compose ps -q --status running $Service 2>$null }
    return ($script:NativeExit -eq 0 -and (($id | Out-String).Trim()) -ne '')
}

Set-Location (Join-Path $PSScriptRoot '..\..')
$RepoRoot = (Get-Location).Path
if (-not $ThuMuc) { $ThuMuc = Join-Path $RepoRoot 'backups' }

# Xác định cặp tệp của bản cần khôi phục.
if (-not $Ban) {
    if (-not (Test-Path -LiteralPath $ThuMuc)) { Stop-Loi "Không có thư mục sao lưu $ThuMuc." }
    $Stamp = Get-ChildItem -LiteralPath $ThuMuc -File |
        ForEach-Object { if ($_.Name -match '^noibai-(\d{8}-\d{6})(\.dump|-anh\.tar\.gz)$') { $Matches[1] } } |
        Sort-Object -Unique | Select-Object -Last 1
    if (-not $Stamp) { Stop-Loi "Không có bản sao lưu nào trong $ThuMuc." }
} else {
    if ($Ban -match '[\\/]' -or $Ban -match '\.(dump|tar\.gz)$') {
        $parent = Split-Path -Parent $Ban
        if ($parent) { $ThuMuc = $parent }
        $Ban = Split-Path -Leaf $Ban
    }
    if ($Ban -notmatch '^(noibai-)?(\d{8}-\d{6})(\.dump|-anh\.tar\.gz)?$') {
        Stop-Loi "'$Ban' không phải bản sao lưu hợp lệ (cần dạng noibai-YYYYMMDD-HHMMSS)."
    }
    $Stamp = $Matches[2]
}
$DumpName = "noibai-$Stamp.dump"
$AnhName = "noibai-$Stamp-anh.tar.gz"
$Dump = Join-Path $ThuMuc $DumpName
$Anh = Join-Path $ThuMuc $AnhName
if (-not (Test-Path -LiteralPath $Dump -PathType Leaf)) { Stop-Loi "Thiếu tệp cơ sở dữ liệu $Dump." }
if (-not (Test-Path -LiteralPath $Anh -PathType Leaf)) { Stop-Loi "Thiếu tệp ảnh $Anh." }
$Dump = (Resolve-Path -LiteralPath $Dump).Path
$Anh = (Resolve-Path -LiteralPath $Anh).Path

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Stop-Loi 'Không tìm thấy Docker. Hãy cài Docker Desktop rồi chạy lại.'
}
Invoke-Native { & docker info *> $null } | Out-Null
if ($script:NativeExit -ne 0) {
    Stop-Loi 'Docker Desktop chưa chạy. Hãy mở Docker Desktop, đợi báo "Running" rồi chạy lại.'
}
foreach ($svc in @('postgres', 'app')) {
    if (-not (Test-ServiceRunning $svc)) {
        Stop-Loi "Dịch vụ '$svc' chưa chạy. Chạy scripts\windows\chay.ps1 trước rồi khôi phục lại."
    }
}
Invoke-Native { & docker compose exec -T postgres sh -c 'command -v pg_restore' *> $null } | Out-Null
if ($script:NativeExit -ne 0) {
    Stop-Loi 'Không tìm thấy pg_restore trong container postgres.'
}
$err = Invoke-Native { & docker compose exec -T postgres sh -c 'psql -U $POSTGRES_USER -d $POSTGRES_DB -XqtA -c ''SELECT 1''' 2>&1 }
if ($script:NativeExit -ne 0) {
    Stop-Loi "Không kết nối được cơ sở dữ liệu trong container postgres. Chi tiết: $(($err | Out-String).Trim())"
}

Write-Host "Sẽ khôi phục bản noibai-$Stamp :"
Write-Host "  $Dump"
Write-Host "  $Anh"
Write-Host 'CẢNH BÁO: toàn bộ dữ liệu hiện có (đơn hàng, món, tài khoản quán, ảnh) sẽ bị thay bằng dữ liệu trong bản sao lưu.' -ForegroundColor Yellow
if (-not $Yes) {
    $answer = Read-Host 'Gõ đúng chữ KHOIPHUC (viết hoa) để đồng ý; nhấn Enter hoặc gõ gì khác để hủy'
    if ($answer -cne 'KHOIPHUC') {
        Write-Host 'Đã hủy. Dữ liệu không bị thay đổi.'
        exit 0
    }
}

$TmpDump = '/tmp/khoi-phuc.dump'
$TmpAnh = '/tmp/khoi-phuc-anh.tar.gz'
$TmpDir = '/tmp/khoi-phuc-anh'
try {
    Invoke-Native { & docker compose cp $Dump "postgres:$TmpDump" | Out-Host } | Out-Null
    if ($script:NativeExit -ne 0) { Stop-Loi 'Không chép được tệp cơ sở dữ liệu vào container.' }
    Invoke-Native { & docker compose cp $Anh "app:$TmpAnh" | Out-Host } | Out-Null
    if ($script:NativeExit -ne 0) { Stop-Loi 'Không chép được tệp ảnh vào container.' }

    # Giải nén ảnh ra thư mục tạm trước, để tệp ảnh hỏng không làm mất ảnh hiện có.
    Invoke-Native { & docker compose exec -T app sh -c "rm -rf $TmpDir && mkdir -p $TmpDir && tar -xzf $TmpAnh -C $TmpDir" | Out-Host } | Out-Null
    if ($script:NativeExit -ne 0) { Stop-Loi 'Tệp ảnh bị hỏng hoặc không giải nén được; chưa thay đổi gì.' }

    Write-Host 'Đang khôi phục cơ sở dữ liệu...'
    Invoke-Native { & docker compose exec -T postgres sh -c "pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error -U `$POSTGRES_USER -d `$POSTGRES_DB $TmpDump" | Out-Host } | Out-Null
    if ($script:NativeExit -ne 0) {
        Stop-Loi 'pg_restore không thành công (xem thông báo ở trên). Cơ sở dữ liệu giữ nguyên như trước; ảnh chưa bị thay đổi.'
    }

    Write-Host 'Đang khôi phục ảnh...'
    Invoke-Native { & docker compose exec -T app sh -c "mkdir -p /app/uploads && find /app/uploads -mindepth 1 -maxdepth 1 -exec rm -rf {} + && cp -R $TmpDir/. /app/uploads/" | Out-Host } | Out-Null
    if ($script:NativeExit -ne 0) { Stop-Loi 'Chép ảnh vào /app/uploads không thành công. Cơ sở dữ liệu đã được khôi phục; chạy lại script để chép lại ảnh.' }
} finally {
    Invoke-Native { & docker compose exec -T -u root postgres rm -f $TmpDump *> $null } | Out-Null
    Invoke-Native { & docker compose exec -T -u root app rm -rf $TmpAnh $TmpDir *> $null } | Out-Null
}

$SoDon = Invoke-Native { 'SELECT count(*) FROM "Order";' | & docker compose exec -T postgres sh -c 'psql -U $POSTGRES_USER -d $POSTGRES_DB -XqtA' 2>$null }
if ($script:NativeExit -ne 0) { $SoDon = '?' }
$SoAnh = Invoke-Native { & docker compose exec -T app sh -c 'find /app/uploads -type f | wc -l' 2>$null }
if ($script:NativeExit -ne 0) { $SoAnh = '?' }
Write-Host "Đã khôi phục: $(($SoDon | Out-String).Trim()) đơn, $(($SoAnh | Out-String).Trim()) ảnh." -ForegroundColor Green
