import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * DB-backed E2E tests run only when DATABASE_URL is set. Make sure that
 * database has the schema first (a fresh CI Postgres has no tables), so the
 * tests never fail with Prisma P2021. `migrate deploy` is idempotent.
 */
export default function globalSetup(): void {
  if (!process.env.DATABASE_URL) return;
  const prismaBin = path.resolve(
    __dirname,
    "..",
    "node_modules",
    ".bin",
    process.platform === "win32" ? "prisma.cmd" : "prisma",
  );
  execFileSync(prismaBin, ["migrate", "deploy"], {
    cwd: path.resolve(__dirname, ".."),
    stdio: "inherit",
    env: process.env,
  });
}
