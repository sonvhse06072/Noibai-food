"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export const EVENTS_URL = "/api/quan/events";
/** Server gửi `ping` mỗi 15 giây; quá lâu không nhận gì thì coi như mất kết nối. */
const WATCHDOG_MS = 40_000;
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 15_000;

type LiveState = "connecting" | "connected" | "reconnecting";

/** Thời gian chờ trước lần nối lại thứ `attempt` (bắt đầu từ 0). */
export function reconnectDelay(attempt: number): number {
  return Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** Math.max(0, attempt));
}

/** Hai tiếng "ting" ngắn bằng WebAudio. Lỗi (trình duyệt chặn) thì bỏ qua. */
function playChime(ctx: AudioContext | null): boolean {
  if (!ctx || ctx.state !== "running") return false;
  try {
    const start = ctx.currentTime;
    [880, 1320].forEach((freq, i) => {
      const t = start + i * 0.18;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.32);
    });
    return true;
  } catch {
    return false;
  }
}

function eventType(data: unknown): string | null {
  if (typeof data !== "string") return null;
  try {
    const parsed = JSON.parse(data) as { type?: unknown };
    return typeof parsed?.type === "string" ? parsed.type : null;
  } catch {
    return null;
  }
}

/**
 * Nghe SSE của quán: có đơn mới/đơn gộp thì kêu chuông và tải lại danh sách
 * (`router.refresh()`, không tải lại trang). Máy khác của cùng quán đổi trạng
 * thái đơn thì chỉ tải lại danh sách. Mất kết nối thì tự nối lại và tải
 * lại cả danh sách để không sót đơn đặt trong lúc ngắt.
 */
export function OrderLive() {
  const router = useRouter();
  const [state, setState] = useState<LiveState>("connecting");
  const [bellOn, setBellOn] = useState(false);
  const [bellError, setBellError] = useState(false);
  const audioRef = useRef<AudioContext | null>(null);
  const [eventCount, setEventCount] = useState(0);

  useEffect(() => {
    let es: EventSource | null = null;
    let disposed = false;
    let attempt = 0;
    let everConnected = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let watchdog: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (watchdog) clearTimeout(watchdog);
      reconnectTimer = null;
      watchdog = null;
    };

    const armWatchdog = () => {
      if (watchdog) clearTimeout(watchdog);
      watchdog = setTimeout(() => scheduleReconnect(), WATCHDOG_MS);
    };

    function scheduleReconnect(delay = reconnectDelay(attempt)) {
      if (disposed) return;
      es?.close();
      es = null;
      clearTimers();
      setState("reconnecting");
      reconnectTimer = setTimeout(connect, delay);
      attempt++;
    }

    function connect() {
      if (disposed) return;
      clearTimers();
      const source = new EventSource(EVENTS_URL);
      es = source;
      armWatchdog();
      // Server gửi `ready` khi mở, `order` khi có đơn và `ping` định kỳ.
      source.addEventListener("ready", () => {
        if (es !== source) return;
        armWatchdog();
        attempt = 0;
        setState("connected");
        // Nối lại sau khi mất: tải lại cả danh sách để thấy đơn đặt trong lúc ngắt.
        if (everConnected) router.refresh();
        everConnected = true;
      });
      source.addEventListener("order", (ev) => {
        if (es !== source) return;
        armWatchdog();
        // Đổi trạng thái từ máy khác của quán: chỉ tải lại, không kêu chuông.
        if (eventType((ev as MessageEvent).data) !== "ORDER_STATUS") {
          playChime(audioRef.current);
        }
        setEventCount((n) => n + 1);
        router.refresh();
      });
      source.addEventListener("ping", armWatchdog);
      source.onerror = () => {
        if (es !== source) return;
        // Tự quản lý việc nối lại (EventSource có thể bỏ cuộc khi server trả lỗi).
        scheduleReconnect();
      };
    }

    // Điện thoại mất mạng: luồng cũ có thể treo im lặng, nên đóng ngay và thử nối lại.
    const onOffline = () => {
      if (!disposed) scheduleReconnect();
    };
    const onOnline = () => {
      if (disposed) return;
      attempt = 0;
      scheduleReconnect(0);
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    connect();

    return () => {
      disposed = true;
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      clearTimers();
      es?.close();
      es = null;
    };
  }, [router]);

  const enableBell = useCallback(async () => {
    setBellError(false);
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error("no audio");
      const ctx = audioRef.current ?? new Ctor();
      audioRef.current = ctx;
      if (ctx.state !== "running") await ctx.resume();
      if (ctx.state !== "running") throw new Error("blocked");
      playChime(ctx);
      setBellOn(true);
    } catch {
      setBellError(true);
    }
  }, []);

  useEffect(
    () => () => {
      void audioRef.current?.close().catch(() => undefined);
      audioRef.current = null;
    },
    [],
  );

  return (
    <div
      data-testid="order-live"
      data-state={state}
      data-events={eventCount}
      className="flex flex-wrap items-center gap-2 text-sm"
    >
      <span
        data-testid="live-status"
        className={`inline-flex items-center gap-1 font-semibold ${
          state === "connected" ? "text-emerald-700" : "text-amber-700"
        }`}
      >
        <span
          aria-hidden
          className={`inline-block h-2 w-2 rounded-full ${
            state === "connected" ? "bg-emerald-600" : "bg-amber-500"
          }`}
        />
        {state === "connected"
          ? "Đang nhận đơn trực tiếp"
          : state === "connecting"
            ? "Đang kết nối…"
            : "Mất kết nối, đang nối lại…"}
      </span>
      {bellOn ? (
        <span data-testid="bell-on" className="text-stone-600">
          Chuông đã bật
        </span>
      ) : (
        <button
          type="button"
          onClick={enableBell}
          data-testid="bell-enable"
          className="min-h-[44px] rounded-lg border border-amber-600 bg-white px-3 text-sm font-bold text-amber-800 hover:bg-amber-50"
        >
          Bật chuông
        </button>
      )}
      {bellError ? (
        <span role="status" className="w-full text-xs text-stone-600">
          Trình duyệt chưa cho phát chuông; đơn mới vẫn hiện nhãn Mới.
        </span>
      ) : null}
    </div>
  );
}
