import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Tra cứu/sửa/hủy của khách dùng chung giới hạn 10 lượt/phút/IP (mọi request e2e cùng
 * 127.0.0.1) và bộ đếm nằm trong bộ nhớ server dev. Các spec dùng giới hạn này ghi lại
 * thời điểm lượt đầu của mình, spec sau chờ hết cửa sổ 60 s trước khi bắt đầu.
 */
const WINDOW_MS = 60_000;
const MARGIN_MS = 2_000;
const FILE = path.join(os.tmpdir(), "noibai-e2e-lookup-window.txt");

/** Gọi trước lượt tra cứu đầu tiên của spec/test. */
export function markLookupWindowStart(): void {
  writeFileSync(FILE, String(Date.now()));
}

/** Chờ đến khi cửa sổ của lần `markLookupWindowStart` gần nhất đã hết. */
export async function waitForLookupWindow(): Promise<void> {
  let started = 0;
  try {
    started = Number(readFileSync(FILE, "utf8")) || 0;
  } catch {
    return;
  }
  const waitMs = started + WINDOW_MS + MARGIN_MS - Date.now();
  if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
}
