# Phần dùng chung của scripts/sao-luu.sh và scripts/khoi-phuc.sh (được `source`, không chạy riêng).
#
# Cấu hình (biến môi trường; nếu chưa đặt thì đọc từ tệp .env ở gốc repo):
#   DATABASE_URL   chuỗi kết nối Postgres (dạng Prisma, tham số ?schema=... được bỏ khi gọi pg_dump)
#   UPLOAD_DIR     thư mục ảnh (mặc định ./uploads, đường dẫn tương đối tính từ gốc repo)
#   SAO_LUU_DIR    thư mục chứa bản sao lưu (mặc định <gốc repo>/backups)
#   SAO_LUU_GIU    số bản gần nhất được giữ (mặc định 7)
#   PG_DUMP, PG_RESTORE, PSQL   đường dẫn chương trình cụ thể
#   PG_BIN_DIR     thư mục chứa pg_dump/pg_restore/psql (vd /usr/lib/postgresql/16/bin)
#
# Chọn công cụ: PG_DUMP/PG_RESTORE/PSQL nếu đặt; không thì PG_BIN_DIR; không thì
# /usr/lib/postgresql/<bản chính của server>/bin nếu có; còn lại là bản trong PATH.
# pg_dump và pg_restore phải CÙNG bản chính với server, khác bản thì dừng trước khi ghi gì
# (vd pg_restore 18 chạy lên server 16 lỗi "transaction_timeout" và để lại DB rỗng).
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

PG_LIB_ROOT="/usr/lib/postgresql"

can_chuong_trinh() {
  local ten="$1" bin="$2" goi="postgresql-client${SERVER_MAJOR:+-$SERVER_MAJOR}"
  command -v "$bin" >/dev/null 2>&1 ||
    loi "Không tìm thấy $ten ('$bin'). Cài gói $goi (Ubuntu/Debian: sudo apt install $goi), hoặc đặt PG_BIN_DIR là thư mục chứa $ten, hoặc đặt biến ${3} trỏ tới chương trình."
}

# Bản chính của một công cụ Postgres: "pg_dump (PostgreSQL) 16.4 (Ubuntu ...)" -> 16.
ban_chinh_cong_cu() {
  "$1" --version 2>/dev/null | sed -nE 's/.*\(PostgreSQL\) ([0-9]+).*/\1/p' | head -n 1
}

# In đường dẫn công cụ $1 theo thứ tự: biến riêng ($2, vd PG_DUMP) > PG_BIN_DIR >
# /usr/lib/postgresql/<bản chính $3>/bin > PATH.
chon_cong_cu() {
  local ten="$1" rieng="$2" major="${3:-}"
  if [ -n "$rieng" ]; then
    printf '%s' "$rieng"
  elif [ -n "${PG_BIN_DIR:-}" ]; then
    printf '%s' "${PG_BIN_DIR%/}/$ten"
  elif [ -n "$major" ] && [ -x "$PG_LIB_ROOT/$major/bin/$ten" ]; then
    printf '%s' "$PG_LIB_ROOT/$major/bin/$ten"
  else
    printf '%s' "$ten"
  fi
}

# Chọn pg_dump hoặc pg_restore (đặt biến $2) và bắt buộc cùng bản chính với server.
# Gọi sau kiem_tra_ket_noi (cần SERVER_MAJOR).
chuan_bi_cong_cu() {
  local ten="$1" bien="$2" rieng bin m
  case "$bien" in
    PG_DUMP) rieng="$PG_DUMP_RIENG" ;;
    PG_RESTORE) rieng="$PG_RESTORE_RIENG" ;;
  esac
  bin="$(chon_cong_cu "$ten" "$rieng" "$SERVER_MAJOR")"
  can_chuong_trinh "$ten" "$bin" "$bien"
  m="$(ban_chinh_cong_cu "$bin")"
  [ -n "$m" ] || loi "Không đọc được phiên bản của $ten ('$bin' --version)."
  if [ "$m" != "$SERVER_MAJOR" ]; then
    loi "$ten không cùng bản với server: server Postgres là bản $SERVER_MAJOR, còn $ten ('$(command -v "$bin")') là bản $m.
Chưa ghi gì. $ten phải cùng bản chính với server (bản khác có thể tạo bản sao lưu không khôi phục được hoặc khôi phục ra DB rỗng).
Cách sửa: cài gói postgresql-client-$SERVER_MAJOR (Ubuntu/Debian: sudo apt install postgresql-client-$SERVER_MAJOR; script tự dùng $PG_LIB_ROOT/$SERVER_MAJOR/bin),
hoặc đặt PG_BIN_DIR là thư mục bin của Postgres bản $SERVER_MAJOR (hoặc $bien trỏ thẳng tới $ten bản $SERVER_MAJOR)."
  fi
  printf -v "$bien" '%s' "$bin"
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
  # Giá trị người dùng đặt (rỗng = tự chọn theo bản server, xem chuan_bi_cong_cu).
  PG_DUMP_RIENG="${PG_DUMP:-}"
  PG_RESTORE_RIENG="${PG_RESTORE:-}"
  PSQL_RIENG="${PSQL:-}"
  SERVER_MAJOR=""

  [ -n "$DATABASE_URL" ] || loi "Chưa có DATABASE_URL (đặt biến môi trường hoặc khai báo trong .env)."
  PG_URL="$(chuan_hoa_url "$DATABASE_URL")"
  [[ "$SAO_LUU_GIU" =~ ^[1-9][0-9]*$ ]] || loi "SAO_LUU_GIU phải là số nguyên >= 1 (đang là '$SAO_LUU_GIU')."
}

# Kết nối và đọc bản chính của server (SERVER_MAJOR); lỗi thì dừng kèm thông báo của psql.
# psql chỉ dùng để đọc (SELECT), bản nào cũng được; sau khi biết bản server thì ưu tiên psql cùng bản.
kiem_tra_ket_noi() {
  local out num newest
  PSQL="$(chon_cong_cu psql "$PSQL_RIENG")"
  if [ -z "$PSQL_RIENG" ] && [ -z "${PG_BIN_DIR:-}" ] && ! command -v "$PSQL" >/dev/null 2>&1; then
    newest="$(ls -d "$PG_LIB_ROOT"/*/bin/psql 2>/dev/null | sort -V | tail -n 1 || true)"
    [ -z "$newest" ] || PSQL="$newest"
  fi
  can_chuong_trinh psql "$PSQL" PSQL
  if ! out="$(PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-10}" "$PSQL" "$PG_URL" -X -q -A -t -c 'SHOW server_version_num' 2>&1)"; then
    loi "Không kết nối được cơ sở dữ liệu $(an_mat_khau "$PG_URL").
Chi tiết: $out
Kiểm tra Postgres đã chạy chưa và DATABASE_URL (máy, cổng, tài khoản, mật khẩu, tên DB) có đúng không."
  fi
  num="$(printf '%s' "$out" | tr -d '[:space:]')"
  [[ "$num" =~ ^[0-9]{5,6}$ ]] || loi "Không đọc được phiên bản server Postgres (nhận được '$num')."
  SERVER_MAJOR=$((num / 10000))
  if [ -z "$PSQL_RIENG" ] && [ -z "${PG_BIN_DIR:-}" ] && [ -x "$PG_LIB_ROOT/$SERVER_MAJOR/bin/psql" ]; then
    PSQL="$PG_LIB_ROOT/$SERVER_MAJOR/bin/psql"
  fi
  echo "Server Postgres bản $SERVER_MAJOR."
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

# Tạo thư mục sao lưu (nếu chưa có) và đặt quyền 700: bản sao lưu chứa tên và SĐT khách.
chuan_bi_thu_muc_sao_luu() {
  (umask 077 && mkdir -p "$SAO_LUU_DIR") || loi "Không tạo được thư mục sao lưu $SAO_LUU_DIR."
  chmod 700 "$SAO_LUU_DIR" || loi "Không đặt được quyền 700 cho thư mục sao lưu $SAO_LUU_DIR."
}

# Chọn mốc thời gian mới cho bản sao lưu (đặt biến MOC_MOI); trùng giây với bản đã có thì đợi.
chon_moc_moi() {
  while :; do
    MOC_MOI="$(date +%Y%m%d-%H%M%S)"
    [ -e "$SAO_LUU_DIR/${BACKUP_PREFIX}${MOC_MOI}.dump" ] ||
      [ -e "$SAO_LUU_DIR/${BACKUP_PREFIX}${MOC_MOI}-anh.tar.gz" ] || break
    sleep 1
  done
}

# Tạo cặp tệp sao lưu cho mốc $1 (không xóa bản cũ). Chạy trong subshell: lỗi thì trả mã khác 0,
# không để lại tệp dở. Tệp tạo ra có quyền 600 (umask 077).
tao_ban_sao_luu() (
  umask 077
  stamp="$1"
  dump="$SAO_LUU_DIR/${BACKUP_PREFIX}${stamp}.dump"
  anh="$SAO_LUU_DIR/${BACKUP_PREFIX}${stamp}-anh.tar.gz"
  empty_dir=""
  # Ghi ra tệp .part rồi mới đổi tên, để bản hỏng giữa chừng không bị coi là bản sao lưu.
  trap 'rm -f "$dump.part" "$anh.part"; [ -z "$empty_dir" ] || rmdir "$empty_dir" 2>/dev/null || true' EXIT

  echo "Đang sao lưu cơ sở dữ liệu $(an_mat_khau "$PG_URL") ..."
  "$PG_DUMP" -Fc --no-owner --no-privileges -f "$dump.part" "$PG_URL" ||
    loi "pg_dump không thành công (xem thông báo ở trên). Chưa tạo bản sao lưu nào."

  echo "Đang nén thư mục ảnh $UPLOAD_DIR ..."
  src_dir="$UPLOAD_DIR"
  if [ ! -d "$UPLOAD_DIR" ]; then
    echo "CẢNH BÁO: không có thư mục ảnh $UPLOAD_DIR; bản sao lưu ảnh sẽ rỗng. Kiểm tra UPLOAD_DIR nếu quán đã có ảnh." >&2
    empty_dir="$(mktemp -d)"
    src_dir="$empty_dir"
  fi
  tar -czf "$anh.part" -C "$src_dir" . || loi "Nén thư mục ảnh không thành công. Chưa tạo bản sao lưu nào."

  # Gọi kèm `|| ...` nên set -e không có hiệu lực ở đây: kiểm tra từng bước.
  chmod 600 "$dump.part" "$anh.part" || loi "Không đặt được quyền 600 cho tệp sao lưu."
  mv "$dump.part" "$dump" && mv "$anh.part" "$anh" || { rm -f "$dump"; loi "Không lưu được tệp sao lưu."; }

  echo "Đã sao lưu: $(dem_don) đơn, $(dem_anh "$UPLOAD_DIR") ảnh."
  echo "  $dump"
  echo "  $anh"
)
