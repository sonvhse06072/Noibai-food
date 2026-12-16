# Sao lưu Nội Bài Food chạy bằng Docker Desktop: cơ sở dữ liệu (pg_dump -Fc) và thư mục ảnh (tar.gz).
# Giữ N bản gần nhất, bản cũ hơn bị xóa. Ứng dụng phải đang chạy (scripts\windows\chay.ps1).
# Cách dùng: powershell -ExecutionPolicy Bypass -File scripts\windows\sao-luu.ps1 [-Giu 7] [-ThuMuc D:\sao-luu]
#   -Giu N       số bản gần nhất được giữ (mặc định 7)
#   -ThuMuc DIR  nơi lưu bản sao lưu (mặc định thư mục backups trong repo)
#   -KhongXoaBanCu  không xóa bản cũ (khoi-phuc.ps1 dùng khi tự sao lưu trước khi khôi phục)
# Mỗi bản là một cặp tệp: noibai-YYYYMMDD-HHMMSS.dump và noibai-YYYYMMDD-HHMMSS-anh.tar.gz
# (cùng dạng với scripts/sao-luu.sh). Khôi phục: scripts\windows\khoi-phuc.ps1
param(
    [int]$Giu = 7,
    [string]$ThuMuc = '',
    [switch]$KhongXoaBanCu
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

if ($Giu -lt 1) { Stop-Loi "-Giu phải là số nguyên >= 1 (đang là $Giu)." }
if (-not $ThuMuc) { $ThuMuc = Join-Path $RepoRoot 'backups' }

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Stop-Loi 'Không tìm thấy Docker. Hãy cài Docker Desktop rồi chạy lại.'
}
Invoke-Native { & docker info *> $null } | Out-Null
if ($script:NativeExit -ne 0) {
    Stop-Loi 'Docker Desktop chưa chạy. Hãy mở Docker Desktop, đợi báo "Running" rồi chạy lại.'
}
foreach ($svc in @('postgres', 'app')) {
    if (-not (Test-ServiceRunning $svc)) {
        Stop-Loi "Dịch vụ '$svc' chưa chạy. Chạy scripts\windows\chay.ps1 trước rồi sao lưu lại."
    }
}
Invoke-Native { & docker compose exec -T postgres sh -c 'command -v pg_dump' *> $null } | Out-Null
if ($script:NativeExit -ne 0) {
    Stop-Loi 'Không tìm thấy pg_dump trong container postgres.'
}
$err = Invoke-Native { & docker compose exec -T postgres sh -c 'psql -U $POSTGRES_USER -d $POSTGRES_DB -XqtA -c ''SELECT 1''' 2>&1 }
if ($script:NativeExit -ne 0) {
    Stop-Loi "Không kết nối được cơ sở dữ liệu trong container postgres. Chi tiết: $(($err | Out-String).Trim())"
}

New-Item -ItemType Directory -Force -Path $ThuMuc | Out-Null
$ThuMuc = (Resolve-Path -LiteralPath $ThuMuc).Path

# Mốc thời gian là tên bản sao lưu; trùng giây với bản đã có thì đợi sang giây sau.
while ($true) {
    $Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $DumpName = "noibai-$Stamp.dump"
    $AnhName = "noibai-$Stamp-anh.tar.gz"
    $Dump = Join-Path $ThuMuc $DumpName
    $Anh = Join-Path $ThuMuc $AnhName
    if (-not (Test-Path -LiteralPath $Dump) -and -not (Test-Path -LiteralPath $Anh)) { break }
    Start-Sleep -Seconds 1
}

# Ghi ra tệp .part rồi mới đổi tên, để bản hỏng giữa chừng không bị coi là bản sao lưu.
try {
    Write-Host 'Đang sao lưu cơ sở dữ liệu...'
    Invoke-Native { & docker compose exec -T postgres sh -c "pg_dump -Fc --no-owner --no-privileges -U `$POSTGRES_USER -d `$POSTGRES_DB -f /tmp/$DumpName" | Out-Host } | Out-Null
    if ($script:NativeExit -ne 0) { Stop-Loi 'pg_dump không thành công (xem thông báo ở trên). Chưa tạo bản sao lưu nào.' }
    Invoke-Native { & docker compose cp "postgres:/tmp/$DumpName" "$Dump.part" | Out-Host } | Out-Null
    if ($script:NativeExit -ne 0) { Stop-Loi 'Không chép được tệp cơ sở dữ liệu ra khỏi container.' }

    Write-Host 'Đang nén thư mục ảnh...'
    Invoke-Native { & docker compose exec -T app sh -c "mkdir -p /app/uploads && tar -czf /tmp/$AnhName -C /app/uploads ." | Out-Host } | Out-Null
    if ($script:NativeExit -ne 0) { Stop-Loi 'Nén thư mục ảnh không thành công. Chưa tạo bản sao lưu nào.' }
    Invoke-Native { & docker compose cp "app:/tmp/$AnhName" "$Anh.part" | Out-Host } | Out-Null
    if ($script:NativeExit -ne 0) { Stop-Loi 'Không chép được tệp ảnh ra khỏi container.' }

    Move-Item -LiteralPath "$Dump.part" -Destination $Dump
    Move-Item -LiteralPath "$Anh.part" -Destination $Anh
} finally {
    Invoke-Native { & docker compose exec -T postgres rm -f "/tmp/$DumpName" *> $null } | Out-Null
    Invoke-Native { & docker compose exec -T app rm -f "/tmp/$AnhName" *> $null } | Out-Null
    Remove-Item -LiteralPath "$Dump.part", "$Anh.part" -Force -ErrorAction SilentlyContinue
}

$SoDon = Invoke-Native { 'SELECT count(*) FROM "Order";' | & docker compose exec -T postgres sh -c 'psql -U $POSTGRES_USER -d $POSTGRES_DB -XqtA' 2>$null }
if ($script:NativeExit -ne 0) { $SoDon = '?' }
$SoAnh = Invoke-Native { & docker compose exec -T app sh -c 'find /app/uploads -type f | wc -l' 2>$null }
if ($script:NativeExit -ne 0) { $SoAnh = '?' }
Write-Host "Đã sao lưu: $(($SoDon | Out-String).Trim()) đơn, $(($SoAnh | Out-String).Trim()) ảnh." -ForegroundColor Green
Write-Host "  $Dump"
Write-Host "  $Anh"

if ($KhongXoaBanCu) { exit 0 }

# Giữ N mốc mới nhất, xóa cả cặp tệp của các mốc cũ hơn.
$Moc = @(Get-ChildItem -LiteralPath $ThuMuc -File |
    ForEach-Object { if ($_.Name -match '^noibai-(\d{8}-\d{6})(\.dump|-anh\.tar\.gz)$') { $Matches[1] } } |
    Sort-Object -Unique)
$Xoa = $Moc.Count - $Giu
for ($i = 0; $i -lt $Xoa; $i++) {
    $s = $Moc[$i]
    Remove-Item -LiteralPath (Join-Path $ThuMuc "noibai-$s.dump"), (Join-Path $ThuMuc "noibai-$s-anh.tar.gz") -Force -ErrorAction SilentlyContinue
    Write-Host "Đã xóa bản cũ noibai-$s"
}
Write-Host "Đang giữ $([Math]::Min($Moc.Count, $Giu)) bản (tối đa $Giu) trong $ThuMuc."
exit 0
