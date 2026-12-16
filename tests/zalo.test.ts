import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildAuthorizeUrl,
  codeChallengeS256,
  exchangeCode,
  fetchProfile,
  generatePkce,
  generateState,
  isZaloConfigured,
} from "@/lib/zalo";

let server: Server;
let base: string;
let lastTokenReq: { headers: Record<string, unknown>; body: string } | null = null;
let lastMeReq: { url: string; token: unknown } | null = null;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/v4/access_token") {
        lastTokenReq = { headers: req.headers, body };
        const p = new URLSearchParams(body);
        if (p.get("code") === "good") res.end(JSON.stringify({ access_token: "tok123" }));
        else {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: -14003, error_name: "bad code" }));
        }
      } else if (req.url?.startsWith("/v2.0/me")) {
        lastMeReq = { url: req.url, token: req.headers["access_token"] };
        res.end(
          JSON.stringify({ id: "z1", name: "Nguyễn A", picture: { data: { url: "https://p/x.jpg" } } }),
        );
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("isZaloConfigured", () => {
  const full = { ZALO_APP_ID: "a", ZALO_APP_SECRET: "b", ZALO_REDIRECT_URI: "https://x/cb" };
  it("true khi đủ 3 biến", () => expect(isZaloConfigured(full)).toBe(true));
  for (const k of Object.keys(full)) {
    it(`false khi thiếu ${k}`, () => {
      expect(isZaloConfigured({ ...full, [k]: undefined })).toBe(false);
      expect(isZaloConfigured({ ...full, [k]: "" })).toBe(false);
    });
  }
});

describe("PKCE / state", () => {
  it("code_challenge khớp RFC 7636 Appendix B", () => {
    expect(codeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });
  it("generatePkce nhất quán và state khác nhau", () => {
    const p = generatePkce();
    expect(p.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(p.codeChallenge).toBe(codeChallengeS256(p.codeVerifier));
    expect(generateState()).not.toBe(generateState());
  });
});

describe("buildAuthorizeUrl", () => {
  it("dựng URL cấp quyền", () => {
    const u = new URL(
      buildAuthorizeUrl({ appId: "a", redirectUri: "https://x/cb", codeChallenge: "c", state: "s" }),
    );
    expect(u.origin + u.pathname).toBe("https://oauth.zaloapp.com/v4/permission");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      app_id: "a",
      redirect_uri: "https://x/cb",
      code_challenge: "c",
      code_challenge_method: "S256",
      state: "s",
    });
  });
});

describe("exchangeCode / fetchProfile (máy chủ giả)", () => {
  it("đổi code thành công", async () => {
    const t = await exchangeCode({ appId: "a", appSecret: "sec", code: "good", codeVerifier: "v" }, base);
    expect(t).toBe("tok123");
    expect(lastTokenReq?.headers["secret_key"]).toBe("sec");
    const p = new URLSearchParams(lastTokenReq?.body);
    expect(p.get("code_verifier")).toBe("v");
    expect(p.get("grant_type")).toBe("authorization_code");
  });
  it("đổi code thất bại thì ném lỗi không lộ token/secret", async () => {
    const err = await exchangeCode(
      { appId: "a", appSecret: "sec", code: "bad", codeVerifier: "v" },
      base,
    ).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain("sec");
  });
  it("đọc hồ sơ", async () => {
    expect(await fetchProfile("tok123", base)).toEqual({
      zaloId: "z1",
      name: "Nguyễn A",
      pictureUrl: "https://p/x.jpg",
    });
    expect(lastMeReq?.url).toContain("fields=id%2Cname%2Cpicture");
    expect(lastMeReq?.token).toBe("tok123");
  });
});
