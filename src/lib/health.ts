import { prisma } from "@/lib/db";

export interface HealthDeps {
  /** Runs `SELECT 1`; throws when the database is unreachable. */
  ping?: () => Promise<unknown>;
}

const HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
} as const;

/**
 * Health check for docker compose / monitoring: 200 `{"status":"ok"}` when the
 * database answers `SELECT 1`, 503 `{"status":"unavailable"}` otherwise. The
 * body never carries versions, hosts or error text; the cause only goes to the
 * server log (error name and code, no connection string).
 */
export async function checkHealth(deps: HealthDeps = {}): Promise<Response> {
  const ping = deps.ping ?? (() => prisma.$queryRaw`SELECT 1`);
  try {
    await ping();
    return new Response(JSON.stringify({ status: "ok" }), { status: 200, headers: HEADERS });
  } catch (err) {
    const e = err as { name?: unknown; code?: unknown; errorCode?: unknown };
    console.error("health check failed", {
      name: typeof e?.name === "string" ? e.name : typeof err,
      code: typeof e?.code === "string" ? e.code : typeof e?.errorCode === "string" ? e.errorCode : undefined,
    });
    return new Response(JSON.stringify({ status: "unavailable" }), {
      status: 503,
      headers: HEADERS,
    });
  }
}
