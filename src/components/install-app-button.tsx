"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  INSTALL_DISMISS_KEY,
  isInstallDismissed,
  isIosSafari,
} from "@/lib/install-prompt";

/** Sự kiện `beforeinstallprompt` (Chrome/Edge/Android); chưa có trong lib.dom. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice?: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type Mode = "hidden" | "prompt" | "ios";

function isStandalone(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches)
  );
}

function readDismissed(): boolean {
  try {
    return isInstallDismissed(window.localStorage.getItem(INSTALL_DISMISS_KEY), Date.now());
  } catch {
    return false;
  }
}

/**
 * Gợi ý "Thêm vào màn hình chính" dùng chung cho trang khách (/) và khu quán (/quan).
 * - Chrome/Edge/Android: hiện khi có `beforeinstallprompt`, bấm thì gọi `prompt()`.
 * - Safari iPhone/iPad: bấm thì mở hộp hướng dẫn dùng nút Chia sẻ.
 * - Không hiện khi đã chạy dạng app đã cài, hoặc trong 14 ngày sau khi bấm "Để sau".
 */
export function InstallAppButton({ className = "" }: { className?: string }) {
  const [mode, setMode] = useState<Mode>("hidden");
  const deferred = useRef<BeforeInstallPromptEvent | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (isStandalone() || readDismissed()) return;

    if (isIosSafari(window.navigator.userAgent, window.navigator.maxTouchPoints)) {
      setMode("ios");
      return;
    }

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      deferred.current = event as BeforeInstallPromptEvent;
      setMode("prompt");
    };
    const onInstalled = () => {
      deferred.current = null;
      setMode("hidden");
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (mode === "hidden") return null;

  async function onAdd() {
    if (mode === "ios") {
      dialogRef.current?.showModal();
      return;
    }
    const event = deferred.current;
    if (!event) return;
    // Mỗi sự kiện chỉ gọi prompt() được một lần; trình duyệt sẽ phát sự kiện mới nếu cần.
    deferred.current = null;
    setMode("hidden");
    try {
      await event.prompt();
      await event.userChoice;
    } catch {
      // Trình duyệt từ chối hiện hộp cài đặt: không làm gì thêm.
    }
  }

  function onLater() {
    try {
      window.localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now()));
    } catch {
      // localStorage bị chặn: chỉ ẩn trong lần xem này.
    }
    dialogRef.current?.close();
    setMode("hidden");
  }

  return (
    <aside
      aria-label="Thêm vào màn hình chính"
      data-testid="install-app"
      className={`rounded-2xl border border-amber-200 bg-amber-50 p-3 ${className}`}
    >
      <p className="text-sm text-stone-800">
        Mở nhanh Nội Bài Food từ màn hình điện thoại như một ứng dụng.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onAdd}
          className="min-h-[44px] rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800 active:bg-amber-900"
        >
          Thêm vào màn hình chính
        </button>
        <button
          type="button"
          onClick={onLater}
          className="min-h-[44px] min-w-[44px] rounded-lg border border-stone-300 bg-white px-4 text-base font-semibold text-stone-800 hover:bg-stone-100"
        >
          Để sau
        </button>
      </div>
      {mode === "ios" ? (
        <dialog
          ref={dialogRef}
          aria-labelledby={titleId}
          className="w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-white p-4 text-stone-900 backdrop:bg-stone-900/50"
        >
          <h2 id={titleId} className="text-lg font-bold">
            Thêm vào màn hình chính
          </h2>
          <p className="mt-2 text-base text-stone-800">
            {"Bấm nút Chia sẻ ở thanh dưới, chọn 'Thêm vào MH chính'."}
          </p>
          <form method="dialog" className="mt-4 flex justify-end">
            <button
              type="submit"
              className="min-h-[44px] min-w-[44px] rounded-lg bg-amber-700 px-4 text-base font-semibold text-white hover:bg-amber-800"
            >
              Đã hiểu
            </button>
          </form>
        </dialog>
      ) : null}
    </aside>
  );
}
