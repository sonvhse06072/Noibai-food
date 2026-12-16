import { afterEach, describe, expect, it } from "vitest";
import { clientIp, DIRECT_CLIENT_KEY, parseTrustedProxyHops, trustedProxyWarning } from "@/lib/client-ip";

const originalHops = process.env.TRUSTED_PROXY_HOPS;

afterEach(() => {
  if (originalHops === undefined) {
    delete process.env.TRUSTED_PROXY_HOPS;
  } else {
    process.env.TRUSTED_PROXY_HOPS = originalHops;
  }
});

describe("parseTrustedProxyHops", () => {
  it("defaults to 0 for missing, zero, negative, or invalid values", () => {
    expect(parseTrustedProxyHops(undefined)).toBe(0);
    expect(parseTrustedProxyHops("")).toBe(0);
    expect(parseTrustedProxyHops("0")).toBe(0);
    expect(parseTrustedProxyHops("-1")).toBe(0);
    expect(parseTrustedProxyHops("abc")).toBe(0);
    expect(parseTrustedProxyHops("1.5")).toBe(0);
  });

  it("parses positive integers", () => {
    expect(parseTrustedProxyHops("1")).toBe(1);
    expect(parseTrustedProxyHops(" 2 ")).toBe(2);
  });
});

describe("clientIp", () => {
  it("ignores X-Forwarded-For and X-Real-IP when TRUSTED_PROXY_HOPS is 0 (default)", () => {
    delete process.env.TRUSTED_PROXY_HOPS;
    const h = new Headers({
      "x-forwarded-for": "198.51.100.1, 203.0.113.9",
      "x-real-ip": "198.51.100.2",
    });
    expect(clientIp(h)).toBe(DIRECT_CLIENT_KEY);

    process.env.TRUSTED_PROXY_HOPS = "0";
    expect(clientIp(h)).toBe(DIRECT_CLIENT_KEY);
  });

  it("with 1 trusted hop, ignores spoofed left-most X-Forwarded-For entries", () => {
    process.env.TRUSTED_PROXY_HOPS = "1";
    const h1 = new Headers({ "x-forwarded-for": "1.1.1.1, 203.0.113.10" });
    const h2 = new Headers({ "x-forwarded-for": "2.2.2.2, 3.3.3.3, 203.0.113.10" });
    const h3 = new Headers({ "x-forwarded-for": "203.0.113.10" });

    expect(clientIp(h1)).toBe("203.0.113.10");
    expect(clientIp(h2)).toBe("203.0.113.10");
    expect(clientIp(h3)).toBe("203.0.113.10");
  });

  it("with 2 trusted hops, takes the entry 2 positions from the right", () => {
    process.env.TRUSTED_PROXY_HOPS = "2";
    const h1 = new Headers({ "x-forwarded-for": "spoof-a, 203.0.113.20, 10.0.0.1" });
    const h2 = new Headers({ "x-forwarded-for": "spoof-b, 203.0.113.20, 10.0.0.1" });

    expect(clientIp(h1)).toBe("203.0.113.20");
    expect(clientIp(h2)).toBe("203.0.113.20");
  });

  it("falls back to direct when X-Forwarded-For is missing or has fewer than N entries", () => {
    process.env.TRUSTED_PROXY_HOPS = "1";
    expect(clientIp(new Headers({ "x-real-ip": "198.51.100.5" }))).toBe(DIRECT_CLIENT_KEY);

    process.env.TRUSTED_PROXY_HOPS = "2";
    expect(clientIp(new Headers({ "x-forwarded-for": "10.0.0.1" }))).toBe(DIRECT_CLIENT_KEY);
  });
});

describe("trustedProxyWarning", () => {
  it("warns in production when hops is 0 or unset", () => {
    expect(trustedProxyWarning("production", undefined)).toContain("TRUSTED_PROXY_HOPS");
    expect(trustedProxyWarning("production", "0")).not.toBeNull();
  });

  it("does not warn in production with hops >= 1", () => {
    expect(trustedProxyWarning("production", "1")).toBeNull();
    expect(trustedProxyWarning("production", "2")).toBeNull();
  });

  it("does not warn outside production", () => {
    expect(trustedProxyWarning("development", "0")).toBeNull();
    expect(trustedProxyWarning("test", undefined)).toBeNull();
  });
});
