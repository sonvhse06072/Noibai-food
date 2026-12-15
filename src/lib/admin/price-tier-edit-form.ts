/**
 * Giá trị ô "Thứ tự" ở form sửa mức chung (trang /admin/muc-gia).
 *
 * Form sửa giữ nguyên state của `useActionState` qua các lần lưu, để thông báo
 * "Đã lưu thứ tự." còn hiện sau khi danh sách sắp lại. Vì vậy ô thứ tự không
 * lấy từ lúc dựng form mà tính lại mỗi lần render:
 * - lần lưu vừa rồi lỗi: giữ đúng chữ quản trị đã gõ để sửa tiếp;
 * - còn lại: lấy thứ tự hiện tại của mức từ server (sau khi lưu là giá trị mới).
 */
export function editTierSortOrderValue(
  state: { error: string | null; values: { sortOrder: string } },
  currentSortOrder: number,
): string {
  return state.error ? state.values.sortOrder : String(currentSortOrder);
}

/**
 * Key cho nhóm ô của form sửa: đổi khi có lần gửi mới hoặc khi giá trị cần hiện
 * đổi, để `defaultValue` được nạp lại; phần thông báo nằm ngoài nhóm ô nên không mất.
 */
export function editTierFieldsKey(version: number, sortOrderValue: string): string {
  return `${version}:${sortOrderValue}`;
}
