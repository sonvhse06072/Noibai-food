// Logic thuần cho nút "Thêm vào màn hình chính" (WO #220), tách riêng để unit test.

/** Khóa localStorage lưu thời điểm bấm "Để sau". */
export const INSTALL_DISMISS_KEY = "install-prompt:dismissed-at";

/** Bấm "Để sau" thì ẩn gợi ý trong 14 ngày. */
export const INSTALL_DISMISS_MS = 14 * 24 * 60 * 60 * 1000;

/** Còn trong thời gian "Để sau" (giá trị lưu là mốc ms; hỏng/không có thì coi như chưa bấm). */
export function isInstallDismissed(stored: string | null, now: number): boolean {
  if (!stored) return false;
  const at = Number(stored);
  if (!Number.isFinite(at)) return false;
  return now - at >= 0 && now - at < INSTALL_DISMISS_MS;
}

/**
 * Safari trên iPhone/iPad: không có `beforeinstallprompt`, phải thêm qua nút Chia sẻ.
 * iPadOS báo userAgent như Mac nên nhận ra qua màn hình cảm ứng.
 * Trình duyệt khác trên iOS (Chrome, Firefox, Edge…) không tính.
 */
export function isIosSafari(userAgent: string, maxTouchPoints = 0): boolean {
  const iosDevice =
    /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  if (!iosDevice) return false;
  if (/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|YaBrowser|DuckDuckGo|FBAN|FBAV|Instagram|Line\//.test(userAgent)) {
    return false;
  }
  return /Safari\//.test(userAgent) && /Version\//.test(userAgent);
}
