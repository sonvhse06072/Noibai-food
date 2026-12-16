import { createHash, randomBytes } from "node:crypto";

export const ZALO_OAUTH_BASE = "https://oauth.zaloapp.com";
export const ZALO_GRAPH_BASE = "https://graph.zalo.me";

export interface ZaloConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
}

export interface ZaloProfile {
  zaloId: string;
  name: string;
  pictureUrl: string | null;
}

type Env = Record<string, string | undefined>;

export function getZaloConfig(env: Env = process.env): ZaloConfig | null {
  const appId = env.ZALO_APP_ID?.trim();
  const appSecret = env.ZALO_APP_SECRET?.trim();
  const redirectUri = env.ZALO_REDIRECT_URI?.trim();
  if (!appId || !appSecret || !redirectUri) return null;
  return { appId, appSecret, redirectUri };
}

export function isZaloConfigured(env: Env = process.env): boolean {
  return getZaloConfig(env) !== null;
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

export function codeChallengeS256(verifier: string): string {
  return b64url(createHash("sha256").update(verifier, "ascii").digest());
}

export function generatePkce(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = b64url(randomBytes(32));
  return { codeVerifier, codeChallenge: codeChallengeS256(codeVerifier) };
}

export function generateState(): string {
  return b64url(randomBytes(24));
}

export function buildAuthorizeUrl(
  params: { appId: string; redirectUri: string; codeChallenge: string; state: string },
  baseUrl: string = ZALO_OAUTH_BASE,
): string {
  const u = new URL("/v4/permission", baseUrl);
  u.searchParams.set("app_id", params.appId);
  u.searchParams.set("redirect_uri", params.redirectUri);
  u.searchParams.set("code_challenge", params.codeChallenge);
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("state", params.state);
  return u.toString();
}

/** Trả access token; không lưu, không log. Ném lỗi chung (không kèm token/secret) khi thất bại. */
export async function exchangeCode(
  params: { appId: string; appSecret: string; code: string; codeVerifier: string },
  baseUrl: string = ZALO_OAUTH_BASE,
): Promise<string> {
  const res = await fetch(new URL("/v4/access_token", baseUrl), {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      secret_key: params.appSecret,
    },
    body: new URLSearchParams({
      app_id: params.appId,
      code: params.code,
      grant_type: "authorization_code",
      code_verifier: params.codeVerifier,
    }).toString(),
  });
  let data: { access_token?: unknown } | null = null;
  try {
    data = (await res.json()) as { access_token?: unknown };
  } catch {
    data = null;
  }
  if (!res.ok || !data || typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("Zalo đổi mã thất bại");
  }
  return data.access_token;
}

export async function fetchProfile(
  accessToken: string,
  baseUrl: string = ZALO_GRAPH_BASE,
): Promise<ZaloProfile> {
  const url = new URL("/v2.0/me", baseUrl);
  url.searchParams.set("fields", "id,name,picture");
  const res = await fetch(url, { headers: { access_token: accessToken } });
  let data: {
    id?: unknown;
    name?: unknown;
    picture?: { data?: { url?: unknown } };
    error?: unknown;
  } | null = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data || data.error || typeof data.id !== "string" || !data.id) {
    throw new Error("Zalo lấy hồ sơ thất bại");
  }
  const pic = data.picture?.data?.url;
  return {
    zaloId: data.id,
    name: typeof data.name === "string" ? data.name : "",
    pictureUrl: typeof pic === "string" && pic ? pic : null,
  };
}
