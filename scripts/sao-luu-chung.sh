# Phần dùng chung của scripts/sao-luu.sh và scripts/khoi-phuc.sh (được `source`, không chạy riêng).
#
# Cấu hình (biến môi trường; nếu chưa đặt thì đọc từ tệp .env ở gốc repo):
#   DATABASE_URL   chuỗi kết nối Postgres (dạng Prisma, tham số ?schema=... được bỏ khi gọi pg_dump)
#   UPLOAD_DIR     thư mục ảnh (mặc định ./uploads, đường dẫn tương đối tính từ gốc repo)
#   SAO_LUU_DIR    thư mục chứa bản sao lưu (mặc định <gốc repo>/backups)
#   SAO_LUU_GIU    số bản gần nhất được giữ (mặc định 7)
#   PG_DUMP, PG_RESTORE, PSQL   đường dẫn chương trình (mặc định tìm trong PATH)
#
# Mỗi bản sao lưu là một cặp tệp cùng mốc thời gian:
#   noibai-YYYYMMDD-HHMMSS.dump         pg_dump -Fc
#   noibai-YYYYMMDD-HHMMSS-anh.tar.gz   nội dung thư mục ảnh

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_PREFIX="noibai-"
STAMP_RE='^[0-9]{8}-[0-9]{6}$'

loi() {
  echo "LỖI: $*" >&2
  exit 1
}

# Đọc một biến từ .env (chỉ dòng KEY=VALUE đơn giản, bỏ dấu nháy bao ngoài). Không `source` .env.
doc_env() {
  local key="$1" file="$REPO_ROOT/.env" line val
  [ -f "$file" ] || return 0
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=" "$file" | tail -n 1 || true)"
  [ -n "$line" ] || return 0
  val="${line#*=}"
  val="${val#"${val%%[![:space:]]*}"}"
  val="${val%"${val##*[![:space:]]}"}"
  case "$val" in
    \"*\") val="${val#\"}"; val="${val%\"}" ;;
    \'*\') val="${val#\'}"; val="${val%\'}" ;;
  esac
  printf '%s' "$val"
}

# Bỏ các tham số chỉ Prisma hiểu (libpq từ chối tham số lạ như ?schema=public).
chuan_hoa_url() {
  local url="$1" base query part kept=""
  case "$url" in
    *\?*) base="${url%%\?*}"; query="${url#*\?}" ;;
    *) printf '%s' "$url"; return ;;
  esac
  local IFS='&'
  for part in $query; do
    case "${part%%=*}" in
      schema | connection_limit | pool_timeout | pgbouncer | statement_cache_size | socket_timeout) ;;
      "") ;;
      *) kept="${kept:+$kept&}$part" ;;
    esac
  done
  printf '%s' "$base${kept:+?$kept}"
}

# Che mật khẩu khi in chuỗi kết nối.
an_mat_khau() {
  printf '%s' "$1" | sed -E 's#(://[^:/@]*):[^@]*@#\1:***@#'
}

can_chuong_trinh() {
  local ten="$1" bin="$2"
  command -v "$bin" >/dev/null 2>&1 ||
    loi "Không tìm thấy $ten ('$bin'). Cài gói PostgreSQL client (Ubuntu/Debian: sudo apt install postgresql-client) hoặc đặt biến ${3} trỏ tới chương trình."
}

nap_cau_hinh() {
  DATABASE_URL="${DATABASE_URL:-$(doc_env DATABASE_URL)}"
  UPLOAD_DIR="${UPLOAD_DIR:-$(doc_env UPLOAD_DIR)}"
  UPLOAD_DIR="${UPLOAD_DIR:-./uploads}"
  case "$UPLOAD_DIR" in
    /*) ;;
    *) UPLOAD_DIR="$REPO_ROOT/${UPLOAD_DIR#./}" ;;
  esac
  SAO_LUU_DIR="${SAO_LUU_DIR:-$REPO_ROOT/backups}"
  SAO_LUU_GIU="${SAO_LUU_GIU:-7}"
  PG_DUMP="${PG_DUMP:-pg_dump}"
  PG_RESTORE="${PG_RESTORE:-pg_restore}"
  PSQL="${PSQL:-psql}"

  [ -n "$DATABASE_URL" ] || loi "Chưa có DATABASE_URL (đặt biến môi trường hoặc khai báo trong .env)."
  PG_URL="$(chuan_hoa_url "$DATABASE_URL")"
  [[ "$SAO_LUU_GIU" =~ ^[1-9][0-9]*$ ]] || loi "SAO_LUU_GIU phải là số nguyên >= 1 (đang là '$SAO_LUU_GIU')."
}

# Thử kết nối; lỗi thì dừng kèm thông báo của psql.
kiem_tra_ket_noi() {
  local err
  if ! err="$(PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-10}" "$PSQL" "$PG_URL" -X -q -A -t -c 'SELECT 1' 2>&1 >/dev/null)"; then
    loi "Không kết nối được cơ sở dữ liệu $(an_mat_khau "$PG_URL").
Chi tiết: $err
Kiểm tra Postgres đã chạy chưa và DATABASE_URL (máy, cổng, tài khoản, mật khẩu, tên DB) có đúng không."
  fi
}

# Số đơn hàng trong DB (bảng "Order"); in "?" nếu chưa có bảng.
dem_don() {
  "$PSQL" "$PG_URL" -X -q -A -t -c 'SELECT count(*) FROM "Order"' 2>/dev/null || printf '?'
}

# Số tệp (ảnh) trong một thư mục, tính cả thư mục con.
dem_anh() {
  if [ -d "$1" ]; then find "$1" -type f | wc -l | tr -d ' '; else printf '0'; fi
}

# In các mốc thời gian đang có trong thư mục sao lưu, cũ trước mới sau.
liet_ke_moc() {
  local f name stamp
  [ -d "$SAO_LUU_DIR" ] || return 0
  for f in "$SAO_LUU_DIR/$BACKUP_PREFIX"*; do
    [ -e "$f" ] || continue
    name="${f##*/}"
    stamp="${name#"$BACKUP_PREFIX"}"
    stamp="${stamp%.dump}"
    stamp="${stamp%-anh.tar.gz}"
    [[ "$stamp" =~ $STAMP_RE ]] && printf '%s\n' "$stamp"
  done | sort -u
}
