import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";

/** bcrypt cost factor used for new hashes. */
export const BCRYPT_COST = 12;

/** bcrypt only uses the first 72 bytes of input; reject longer passwords explicitly. */
export const MAX_PASSWORD_BYTES = 72;

export class PasswordTooLongError extends Error {
  constructor() {
    super(`Password must be at most ${MAX_PASSWORD_BYTES} bytes`);
    this.name = "PasswordTooLongError";
  }
}

function assertLength(plain: string): void {
  if (Buffer.byteLength(plain, "utf8") > MAX_PASSWORD_BYTES) {
    throw new PasswordTooLongError();
  }
}

export async function hashPassword(
  plain: string,
  cost: number = BCRYPT_COST,
): Promise<string> {
  if (plain.length === 0) {
    throw new Error("Password must not be empty");
  }
  assertLength(plain);
  return bcrypt.hash(plain, cost);
}

/** Returns false (never throws) for empty, over-long, or malformed input. */
export async function verifyPassword(
  plain: string,
  hash: string,
): Promise<boolean> {
  if (!plain || !hash) return false;
  if (Buffer.byteLength(plain, "utf8") > MAX_PASSWORD_BYTES) return false;
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | null = null;

/**
 * Runs a password comparison against a throwaway hash (always false). Use it when
 * the username does not exist so response time does not reveal which accounts exist.
 */
export async function verifyAgainstDummy(plain: string): Promise<false> {
  dummyHash ??= bcrypt.hash(randomBytes(16).toString("hex"), BCRYPT_COST);
  await verifyPassword(plain || "x", await dummyHash);
  return false;
}
