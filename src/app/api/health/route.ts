import { checkHealth } from "@/lib/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public health check (no login): 200 when the database answers, 503 otherwise. */
export async function GET(): Promise<Response> {
  return checkHealth();
}
