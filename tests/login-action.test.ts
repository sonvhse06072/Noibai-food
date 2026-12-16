import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginResult } from "@/lib/auth/login";

const authenticate = vi.fn<(...args: unknown[]) => Promise<LoginResult>>();
vi.mock("@/lib/auth/login", () => ({ authenticate }));
vi.mock("@/lib/auth/session", () => ({
  createSession: vi.fn(async () => ({ token: "t" })),
  deleteSession: vi.fn(),
}));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ get: () => undefined, set: () => undefined })),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

const { loginAction } = await import("@/app/dang-nhap/actions");

function form(username: string, password: string) {
  const fd = new FormData();
  fd.set("username", username);
  fd.set("password", password);
  return fd;
}

describe("loginAction: thông báo lỗi", () => {
  beforeEach(() => authenticate.mockReset());

  it("quán đang khóa: báo đúng câu", async () => {
    authenticate.mockResolvedValue({ ok: false, reason: "shop_locked" });
    const res = await loginAction({ error: null, username: "" }, form("ban1", "dung"));
    expect(res).toEqual({ error: "Quán đang tạm khóa. Liên hệ quản trị.", username: "ban1" });
  });

  it("tài khoản khóa và sai mật khẩu giữ câu báo riêng", async () => {
    authenticate.mockResolvedValue({ ok: false, reason: "account_locked" });
    expect((await loginAction({ error: null, username: "" }, form("a", "b"))).error).toContain(
      "Tài khoản này đã bị khóa",
    );
    authenticate.mockResolvedValue({ ok: false, reason: "invalid_credentials" });
    expect((await loginAction({ error: null, username: "" }, form("a", "b"))).error).toBe(
      "Tên đăng nhập hoặc mật khẩu không đúng.",
    );
  });
});
