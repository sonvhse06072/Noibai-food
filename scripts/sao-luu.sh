#!/usr/bin/env bash
# Sao lưu Nội Bài Food: cơ sở dữ liệu (pg_dump -Fc) và thư mục ảnh (tar.gz), giữ N bản gần nhất.
#
# Cách dùng: scripts/sao-luu.sh [--giu N] [--thu-muc DIR]
#   --giu N        giữ N bản gần nhất (mặc định SAO_LUU_GIU hoặc 7); bản cũ hơn bị xóa
#   --thu-muc DIR  nơi lưu bản sao lưu (mặc định SAO_LUU_DIR hoặc <repo>/backups)
# Cấu hình khác (DATABASE_URL, UPLOAD_DIR, ...) xem scripts/sao-luu-chung.sh.
# Khôi phục: scripts/khoi-phuc.sh
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sao-luu-chung.sh"

while [ $# -gt 0 ]; do
  case "$1" in
    --giu) [ $# -ge 2 ] || loi "Thiếu giá trị cho --giu."; SAO_LUU_GIU="$2"; shift 2 ;;
    --thu-muc) [ $# -ge 2 ] || loi "Thiếu giá trị cho --thu-muc."; SAO_LUU_DIR="$2"; shift 2 ;;
    -h | --help) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) loi "Tham số không hợp lệ: $1 (xem --help)." ;;
  esac
done

nap_cau_hinh
can_chuong_trinh pg_dump "$PG_DUMP" PG_DUMP
can_chuong_trinh psql "$PSQL" PSQL
command -v tar >/dev/null 2>&1 || loi "Không tìm thấy tar."
kiem_tra_ket_noi

mkdir -p "$SAO_LUU_DIR" || loi "Không tạo được thư mục sao lưu $SAO_LUU_DIR."

# Mốc thời gian là tên bản sao lưu; trùng giây với bản đã có thì đợi sang giây sau.
while :; do
  STAMP="$(date +%Y%m%d-%H%M%S)"
  DUMP="$SAO_LUU_DIR/${BACKUP_PREFIX}${STAMP}.dump"
  ANH="$SAO_LUU_DIR/${BACKUP_PREFIX}${STAMP}-anh.tar.gz"
  [ -e "$DUMP" ] || [ -e "$ANH" ] || break
  sleep 1
done

# Ghi ra tệp .part rồi mới đổi tên, để bản hỏng giữa chừng không bị coi là bản sao lưu.
cleanup() { rm -f "$DUMP.part" "$ANH.part"; [ -z "${EMPTY_DIR:-}" ] || rmdir "$EMPTY_DIR" 2>/dev/null || true; }
trap cleanup EXIT

echo "Đang sao lưu cơ sở dữ liệu $(an_mat_khau "$PG_URL") ..."
if ! "$PG_DUMP" -Fc --no-owner --no-privileges -f "$DUMP.part" "$PG_URL"; then
  loi "pg_dump không thành công (xem thông báo ở trên). Chưa tạo bản sao lưu nào."
fi

echo "Đang nén thư mục ảnh $UPLOAD_DIR ..."
SRC_DIR="$UPLOAD_DIR"
if [ ! -d "$UPLOAD_DIR" ]; then
  echo "CẢNH BÁO: không có thư mục ảnh $UPLOAD_DIR; bản sao lưu ảnh sẽ rỗng. Kiểm tra UPLOAD_DIR nếu quán đã có ảnh." >&2
  EMPTY_DIR="$(mktemp -d)"
  SRC_DIR="$EMPTY_DIR"
fi
tar -czf "$ANH.part" -C "$SRC_DIR" . || loi "Nén thư mục ảnh không thành công. Chưa tạo bản sao lưu nào."

mv "$DUMP.part" "$DUMP"
mv "$ANH.part" "$ANH"

SO_DON="$(dem_don)"
SO_ANH="$(dem_anh "$UPLOAD_DIR")"
echo "Đã sao lưu: $SO_DON đơn, $SO_ANH ảnh."
echo "  $DUMP"
echo "  $ANH"

# Giữ N mốc mới nhất, xóa cả cặp tệp của các mốc cũ hơn.
mapfile -t MOC < <(liet_ke_moc)
XOA=$((${#MOC[@]} - SAO_LUU_GIU))
for ((i = 0; i < XOA; i++)); do
  rm -f "$SAO_LUU_DIR/${BACKUP_PREFIX}${MOC[i]}.dump" "$SAO_LUU_DIR/${BACKUP_PREFIX}${MOC[i]}-anh.tar.gz"
  echo "Đã xóa bản cũ ${BACKUP_PREFIX}${MOC[i]}"
done
echo "Đang giữ $((${#MOC[@]} - (XOA > 0 ? XOA : 0))) bản (tối đa $SAO_LUU_GIU) trong $SAO_LUU_DIR."
