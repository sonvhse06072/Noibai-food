#!/usr/bin/env bash
# Sao lưu Nội Bài Food: cơ sở dữ liệu (pg_dump -Fc) và thư mục ảnh (tar.gz), giữ N bản gần nhất.
#
# Cách dùng: scripts/sao-luu.sh [--giu N] [--thu-muc DIR]
#   --giu N        giữ N bản gần nhất (mặc định SAO_LUU_GIU hoặc 7); bản cũ hơn bị xóa
#   --thu-muc DIR  nơi lưu bản sao lưu (mặc định SAO_LUU_DIR hoặc <repo>/backups)
# Cấu hình khác (DATABASE_URL, UPLOAD_DIR, ...) xem scripts/sao-luu-chung.sh.
# Khôi phục: scripts/khoi-phuc.sh
set -euo pipefail
# Bản sao lưu chứa tên và SĐT khách: thư mục 700, tệp 600.
umask 077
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
# Đọc bản chính của server trước tiên; pg_dump phải cùng bản, khác bản thì dừng trước khi ghi gì.
kiem_tra_ket_noi
chuan_bi_cong_cu pg_dump PG_DUMP
command -v tar >/dev/null 2>&1 || loi "Không tìm thấy tar."

chuan_bi_thu_muc_sao_luu
chon_moc_moi
tao_ban_sao_luu "$MOC_MOI" || exit 1

# Giữ N mốc mới nhất, xóa cả cặp tệp của các mốc cũ hơn.
mapfile -t MOC < <(liet_ke_moc)
XOA=$((${#MOC[@]} - SAO_LUU_GIU))
for ((i = 0; i < XOA; i++)); do
  rm -f "$SAO_LUU_DIR/${BACKUP_PREFIX}${MOC[i]}.dump" "$SAO_LUU_DIR/${BACKUP_PREFIX}${MOC[i]}-anh.tar.gz"
  echo "Đã xóa bản cũ ${BACKUP_PREFIX}${MOC[i]}"
done
echo "Đang giữ $((${#MOC[@]} - (XOA > 0 ? XOA : 0))) bản (tối đa $SAO_LUU_GIU) trong $SAO_LUU_DIR."
