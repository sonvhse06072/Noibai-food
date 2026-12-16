"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { authenticate } from "@/lib/auth/login";
import { clearSessionCookie, readSessionToken, setSessionCookie } from "@/lib/auth/cookie";
import { formatRetryAfter, homePathForRole, LOGIN_PATH } from "@/lib/auth/routes";
import { createSession, deleteSession } from "@/lib/auth/session";
import { clientIp } from "@/lib/client-ip";

export interface LoginFormState {
  error: string | null;
  username: string;
}

export async function loginAction(
  _prev: LoginFormState,
  formData: FormData,
): Promise<LoginFormState> {
  const rawUsername = formData.get("username");
  const rawPassword = formData.get("password");
  const username = typeof rawUsername === "string" ? rawUsername : "";
  const password = typeof rawPassword === "string" ? rawPassword : "";

  if (!username.trim() || !password) {
    return { error: "Vui lòng nhập tên đăng nhập và mật khẩu.", username };
  }

  const result = await authenticate(username, password, clientIp(await headers()));

  if (!result.ok) {
    switch (result.reason) {
      case "rate_limited":
        return {
          error: `Bạn đã nhập sai quá nhiều lần nên tạm thời bị chặn. Vui lòng thử lại sau ${formatRetryAfter(result.retryAfterSeconds)}.`,
          username,
        };
      case "account_locked":
        return {
          error: "Tài khoản này đã bị khóa. Vui lòng liên hệ quản trị viên.",
          username,
        };
      case "shop_locked":
        return { error: "Quán đang tạm khóa. Liên hệ quản trị.", username };
      default:
        return { error: "Tên đăng nhập hoặc mật khẩu không đúng.", username };
    }
  }

  const { token } = await createSession(result.user.id);
  setSessionCookie(await cookies(), token);
  redirect(homePathForRole(result.user.role));
}

export async function logoutAction(): Promise<void> {
  const store = await cookies();
  await deleteSession(readSessionToken(store));
  clearSessionCookie(store);
  redirect(LOGIN_PATH);
}
