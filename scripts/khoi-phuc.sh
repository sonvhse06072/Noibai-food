#!/usr/bin/env bash
# Khôi phục Nội Bài Food từ một bản do scripts/sao-luu.sh tạo ra.
# GHI ĐÈ toàn bộ dữ liệu trong DATABASE_URL và toàn bộ nội dung thư mục ảnh UPLOAD_DIR.
#
# Trước khi ghi đè, script tự sao lưu dữ liệu hiện tại vào thư mục sao lưu (in tên bản vừa tạo);
# sao lưu trước không thành công thì dừng, không khôi phục.
#
# Cách dùng: scripts/khoi-phuc.sh [--yes] [--khong-sao-luu-truoc] [--thu-muc DIR] [BAN]
#   BAN                    mốc thời gian (vd 20261216-213000) hoặc đường dẫn tệp .dump/-anh.tar.gz;
#                          bỏ trống = bản mới nhất trong thư mục sao lưu
#   --thu-muc DIR          thư mục sao lưu (mặc định SAO_LUU_DIR hoặc <repo>/backups)
#   --yes                  không hỏi xác nhận
#   --khong-sao-luu-truoc  bỏ bước tự sao lưu dữ liệu hiện tại trước khi khôi phục
# Cấu hình khác (DATABASE_URL, UPLOAD_DIR, ...) xem scripts/sao-luu-chung.sh.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sao-luu-chung.sh"

YES=0
SAO_LUU_TRUOC=1
BAN=""
while [ $# -gt 0 ]; do
  case "$1" in
    -y | --yes) YES=1; shift ;;
    --khong-sao-luu-truoc) SAO_LUU_TRUOC=0; shift ;;
    --thu-muc) [ $# -ge 2 ] || loi "Thiếu giá trị cho --thu-muc."; SAO_LUU_DIR="$2"; shift 2 ;;
    -h | --help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) loi "Tham số không hợp lệ: $1 (xem --help)." ;;
    *) [ -z "$BAN" ] || loi "Chỉ được chọn một bản sao lưu."; BAN="$1"; shift ;;
  esac
done

nap_cau_hinh
# Đọc bản chính của server trước tiên; pg_restore (và pg_dump cho bước tự sao lưu) phải cùng bản,
# khác bản thì dừng ở đây, trước khi ghi gì.
kiem_tra_ket_noi
chuan_bi_cong_cu pg_restore PG_RESTORE
[ "$SAO_LUU_TRUOC" -eq 0 ] || chuan_bi_cong_cu pg_dump PG_DUMP

# Xác định cặp tệp của bản cần khôi phục (chọn trước khi tự sao lưu, nên bản mới tạo không bị chọn
# nhầm; lần tự sao lưu này cũng không xóa bản cũ nào).
BAN_DIR="$SAO_LUU_DIR"
case "$BAN" in
  "")
    STAMP="$(liet_ke_moc | tail -n 1)"
    [ -n "$STAMP" ] || loi "Không có bản sao lưu nào trong $SAO_LUU_DIR."
    ;;
  */* | *.dump | *.tar.gz)
    BAN_DIR="$(cd "$(dirname "$BAN")" 2>/dev/null && pwd)" || loi "Không có thư mục $(dirname "$BAN")."
    STAMP="$(basename "$BAN")"
    STAMP="${STAMP#"$BACKUP_PREFIX"}"
    STAMP="${STAMP%.dump}"
    STAMP="${STAMP%-anh.tar.gz}"
    ;;
  *) STAMP="${BAN#"$BACKUP_PREFIX"}" ;;
esac
[[ "$STAMP" =~ $STAMP_RE ]] || loi "'$BAN' không phải bản sao lưu hợp lệ (cần dạng ${BACKUP_PREFIX}YYYYMMDD-HHMMSS)."
DUMP="$BAN_DIR/${BACKUP_PREFIX}${STAMP}.dump"
ANH="$BAN_DIR/${BACKUP_PREFIX}${STAMP}-anh.tar.gz"
[ -f "$DUMP" ] || loi "Thiếu tệp cơ sở dữ liệu $DUMP."
[ -f "$ANH" ] || loi "Thiếu tệp ảnh $ANH."

command -v tar >/dev/null 2>&1 || loi "Không tìm thấy tar."
tar -tzf "$ANH" >/dev/null 2>&1 || loi "Tệp ảnh $ANH bị hỏng hoặc không phải tar.gz."
"$PG_RESTORE" -l "$DUMP" >/dev/null 2>&1 ||
  loi "Tệp $DUMP bị hỏng hoặc không đọc được bằng $PG_RESTORE (bản $SERVER_MAJOR). Có thể tệp được tạo bằng pg_dump bản mới hơn server; khi đó cần khôi phục vào server cùng bản với bản pg_dump đã tạo tệp."

case "$UPLOAD_DIR" in
  / | "$REPO_ROOT" | "$HOME") loi "UPLOAD_DIR=$UPLOAD_DIR không an toàn để ghi đè." ;;
esac

echo "Sẽ khôi phục bản ${BACKUP_PREFIX}${STAMP}:"
echo "  cơ sở dữ liệu: $(an_mat_khau "$PG_URL") (GHI ĐÈ toàn bộ dữ liệu hiện có)"
echo "  thư mục ảnh:   $UPLOAD_DIR (XÓA ảnh hiện có rồi chép ảnh trong bản sao lưu)"
if [ "$SAO_LUU_TRUOC" -eq 1 ]; then
  echo "Dữ liệu hiện tại sẽ được tự sao lưu vào $SAO_LUU_DIR trước khi khôi phục."
else
  echo "CẢNH BÁO: đã chọn --khong-sao-luu-truoc, dữ liệu hiện tại sẽ KHÔNG được sao lưu trước."
fi
if [ "$YES" -ne 1 ]; then
  read -r -p "Gõ đúng chữ KHOIPHUC (viết hoa) để đồng ý: " ANSWER || ANSWER=""
  [ "$ANSWER" = "KHOIPHUC" ] || { echo "Đã hủy. Dữ liệu không bị thay đổi."; exit 0; }
fi

if [ "$SAO_LUU_TRUOC" -eq 1 ]; then
  echo "Đang tự sao lưu dữ liệu hiện tại trước khi khôi phục ..."
  chuan_bi_thu_muc_sao_luu
  chon_moc_moi
  tao_ban_sao_luu "$MOC_MOI" ||
    loi "Sao lưu dữ liệu hiện tại không thành công nên KHÔNG khôi phục; dữ liệu chưa bị thay đổi."
  echo "Đã sao lưu trước khi khôi phục: ${BACKUP_PREFIX}${MOC_MOI}"
  echo "  Muốn quay lại dữ liệu trước khi khôi phục: scripts/khoi-phuc.sh ${MOC_MOI}"
fi

# Giải nén ảnh ra thư mục tạm trước, để lỗi giải nén không làm mất ảnh hiện có.
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
tar -xzf "$ANH" -C "$STAGE" || loi "Giải nén ảnh không thành công; chưa thay đổi gì."

echo "Đang khôi phục cơ sở dữ liệu ..."
if ! "$PG_RESTORE" --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error \
  -d "$PG_URL" "$DUMP"; then
  loi "pg_restore không thành công (xem thông báo ở trên). Cơ sở dữ liệu giữ nguyên như trước khi khôi phục; ảnh chưa bị thay đổi."
fi

echo "Đang khôi phục ảnh vào $UPLOAD_DIR ..."
mkdir -p "$UPLOAD_DIR" || loi "Không tạo được thư mục ảnh $UPLOAD_DIR."
find "$UPLOAD_DIR" -mindepth 1 -maxdepth 1 -exec rm -rf {} + || loi "Không xóa được ảnh cũ trong $UPLOAD_DIR."
(cd "$STAGE" && tar -cf - .) | tar -xf - -C "$UPLOAD_DIR" || loi "Chép ảnh vào $UPLOAD_DIR không thành công."

echo "Đã khôi phục: $(dem_don) đơn, $(dem_anh "$UPLOAD_DIR") ảnh."
