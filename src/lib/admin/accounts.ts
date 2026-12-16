import { Prisma, Role, type PrismaClient } from "@prisma/client";
import {
  BCRYPT_COST,
  hashPassword,
  MAX_PASSWORD_BYTES,
} from "@/lib/auth/password";
import { loginAttemptWhereForUser } from "@/lib/auth/ratelimit";
import { normalizeUsername } from "@/lib/auth/username";
import { prisma } from "@/lib/db";

export const MIN_PASSWORD_LENGTH = 8;

const USERNAME_REGEX = /^[a-z0-9][a-z0-9._-]{2,49}$/;

export interface SellerAccountSummary {
  id: string;
  username: string;
  displayName: string;
  isLocked: boolean;
  shopId: string | null;
  shopName: string | null;
  shopSlug: string | null;
  shopIsLocked: boolean | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateSellerAccountInput {
  shopId: string;
  username: string;
  displayName: string;
  password: string;
  confirmPassword?: string;
}

export interface ValidatedCreateSellerAccountInput {
  shopId: string;
  username: string;
  displayName: string;
  password: string;
}

export type CreateAccountFieldName =
  | "shopId"
  | "username"
  | "displayName"
  | "password"
  | "confirmPassword";

export type CreateAccountFieldErrors = Partial<
  Record<CreateAccountFieldName, string>
>;

export type CreateAccountValidationResult =
  | { ok: true; data: ValidatedCreateSellerAccountInput }
  | { ok: false; message: string; fieldErrors: CreateAccountFieldErrors };

export type CreateAccountResult =
  | { ok: true; account: SellerAccountSummary }
  | { ok: false; message: string; fieldErrors: CreateAccountFieldErrors };

export interface ResetPasswordInput {
  password: string;
  confirmPassword?: string;
}

export type ResetPasswordFieldName = "password" | "confirmPassword";

export type ResetPasswordFieldErrors = Partial<
  Record<ResetPasswordFieldName, string>
>;

export type ResetPasswordValidationResult =
  | { ok: true; data: { password: string } }
  | { ok: false; message: string; fieldErrors: ResetPasswordFieldErrors };

export type ResetPasswordResult =
  | { ok: true; account: SellerAccountSummary; revokedSessions: number }
  | { ok: false; message: string; fieldErrors: ResetPasswordFieldErrors };

export type LockAccountResult =
  | { ok: true; account: SellerAccountSummary; revokedSessions: number }
  | { ok: false; message: string };

interface AccountWithShopRecord {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  isLocked: boolean;
  shopId: string | null;
  createdAt: Date;
  updatedAt: Date;
  shop: {
    id: string;
    name: string;
    slug: string;
    isLocked: boolean;
  } | null;
}

export interface AccountTxDb {
  account: Pick<PrismaClient["account"], "findUnique" | "update">;
  session: Pick<PrismaClient["session"], "deleteMany">;
  loginAttempt?: Pick<PrismaClient["loginAttempt"], "deleteMany">;
}

export interface AccountDb {
  account: Pick<
    PrismaClient["account"],
    "findMany" | "findUnique" | "create" | "update"
  >;
  shop: Pick<PrismaClient["shop"], "findUnique">;
  session: Pick<PrismaClient["session"], "deleteMany">;
  loginAttempt?: Pick<PrismaClient["loginAttempt"], "deleteMany">;
  $transaction?: <T>(fn: (tx: AccountTxDb) => Promise<T>) => Promise<T>;
}

export interface AccountServiceDeps {
  db?: AccountDb;
  bcryptCost?: number;
}

const ACCOUNT_SUMMARY_SELECT = {
  id: true,
  username: true,
  displayName: true,
  role: true,
  isLocked: true,
  shopId: true,
  createdAt: true,
  updatedAt: true,
  shop: {
    select: {
      id: true,
      name: true,
      slug: true,
      isLocked: true,
    },
  },
} as const;

function toSummary(record: AccountWithShopRecord): SellerAccountSummary {
  return {
    id: record.id,
    username: record.username,
    displayName: record.displayName,
    isLocked: record.isLocked,
    shopId: record.shopId,
    shopName: record.shop?.name ?? null,
    shopSlug: record.shop?.slug ?? null,
    shopIsLocked: record.shop?.isLocked ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function validatePasswordFields(
  password: string,
  confirmPassword: string | undefined,
): ResetPasswordFieldErrors {
  const fieldErrors: ResetPasswordFieldErrors = {};

  if (!password) {
    fieldErrors.password = "Vui lòng nhập mật khẩu.";
  } else if (password.length < MIN_PASSWORD_LENGTH) {
    fieldErrors.password = `Mật khẩu cần có ít nhất ${MIN_PASSWORD_LENGTH} ký tự.`;
  } else if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
    fieldErrors.password = `Mật khẩu tối đa ${MAX_PASSWORD_BYTES} byte.`;
  }

  if (confirmPassword !== undefined) {
    if (!confirmPassword) {
      fieldErrors.confirmPassword = "Vui lòng nhập lại mật khẩu.";
    } else if (!fieldErrors.password && confirmPassword !== password) {
      fieldErrors.confirmPassword = "Mật khẩu nhập lại không khớp.";
    }
  }

  return fieldErrors;
}

export function validateCreateSellerAccountInput(
  raw: CreateSellerAccountInput,
): CreateAccountValidationResult {
  const fieldErrors: CreateAccountFieldErrors = {};

  const shopId = (raw.shopId ?? "").trim();
  if (!shopId) {
    fieldErrors.shopId = "Vui lòng chọn quán.";
  }

  const displayName = (raw.displayName ?? "").trim();
  if (!displayName) {
    fieldErrors.displayName = "Vui lòng nhập tên hiển thị.";
  } else if (displayName.length > 120) {
    fieldErrors.displayName = "Tên hiển thị tối đa 120 ký tự.";
  }

  const username = normalizeUsername(raw.username ?? "");
  if (!username) {
    fieldErrors.username = "Vui lòng nhập tên đăng nhập.";
  } else if (username.length < 3 || username.length > 50) {
    fieldErrors.username = "Tên đăng nhập cần dài từ 3 đến 50 ký tự.";
  } else if (!USERNAME_REGEX.test(username)) {
    fieldErrors.username =
      "Tên đăng nhập bắt đầu bằng chữ thường không dấu hoặc số, chỉ gồm chữ thường, số, dấu chấm (.), gạch dưới (_) hoặc gạch ngang (-).";
  }

  const passwordErrors = validatePasswordFields(
    raw.password ?? "",
    raw.confirmPassword,
  );
  Object.assign(fieldErrors, passwordErrors);

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: "Vui lòng kiểm tra lại thông tin tài khoản.",
      fieldErrors,
    };
  }

  return {
    ok: true,
    data: {
      shopId,
      username,
      displayName,
      password: raw.password,
    },
  };
}

export function validateResetPasswordInput(
  raw: ResetPasswordInput,
): ResetPasswordValidationResult {
  const fieldErrors = validatePasswordFields(
    raw.password ?? "",
    raw.confirmPassword,
  );

  if (Object.keys(fieldErrors).length > 0) {
    return {
      ok: false,
      message: "Vui lòng kiểm tra lại mật khẩu mới.",
      fieldErrors,
    };
  }

  return {
    ok: true,
    data: {
      password: raw.password,
    },
  };
}

function isUniqueError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

function isRecordNotFoundError(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025"
  );
}

async function runInTx<T>(
  db: AccountDb,
  fn: (tx: AccountTxDb) => Promise<T>,
): Promise<T> {
  if (db.$transaction) {
    return db.$transaction(fn);
  }
  return fn(db);
}

export async function listSellerAccounts(
  deps?: AccountServiceDeps,
): Promise<SellerAccountSummary[]> {
  const db = deps?.db ?? prisma;
  const rows = await db.account.findMany({
    where: { role: Role.SELLER },
    orderBy: [{ createdAt: "desc" }, { username: "asc" }],
    select: ACCOUNT_SUMMARY_SELECT,
  });
  return rows.map((row) => toSummary(row as AccountWithShopRecord));
}

export async function getSellerAccountById(
  id: string,
  deps?: AccountServiceDeps,
): Promise<SellerAccountSummary | null> {
  const trimmed = id.trim();
  if (!trimmed) return null;
  const db = deps?.db ?? prisma;
  const row = await db.account.findUnique({
    where: { id: trimmed },
    select: ACCOUNT_SUMMARY_SELECT,
  });
  if (!row || row.role !== Role.SELLER) return null;
  return toSummary(row as AccountWithShopRecord);
}

export async function createSellerAccount(
  raw: CreateSellerAccountInput,
  deps?: AccountServiceDeps,
): Promise<CreateAccountResult> {
  const validated = validateCreateSellerAccountInput(raw);
  if (!validated.ok) return validated;

  const db = deps?.db ?? prisma;

  const shop = await db.shop.findUnique({
    where: { id: validated.data.shopId },
  });
  if (!shop) {
    return {
      ok: false,
      message: "Quán đã chọn không tồn tại.",
      fieldErrors: { shopId: "Quán đã chọn không tồn tại." },
    };
  }

  const existing = await db.account.findUnique({
    where: { username: validated.data.username },
    select: { id: true },
  });
  if (existing) {
    return {
      ok: false,
      message: "Tên đăng nhập này đã được sử dụng.",
      fieldErrors: { username: "Tên đăng nhập này đã tồn tại." },
    };
  }

  const passwordHash = await hashPassword(
    validated.data.password,
    deps?.bcryptCost ?? BCRYPT_COST,
  );

  try {
    const created = await db.account.create({
      data: {
        username: validated.data.username,
        displayName: validated.data.displayName,
        passwordHash,
        role: Role.SELLER,
        isLocked: false,
        shopId: shop.id,
      },
      select: ACCOUNT_SUMMARY_SELECT,
    });
    return { ok: true, account: toSummary(created as AccountWithShopRecord) };
  } catch (err) {
    if (isUniqueError(err)) {
      return {
        ok: false,
        message: "Tên đăng nhập này đã được sử dụng.",
        fieldErrors: { username: "Tên đăng nhập này đã tồn tại." },
      };
    }
    throw err;
  }
}

export async function resetSellerPassword(
  accountId: string,
  raw: ResetPasswordInput,
  deps?: AccountServiceDeps,
): Promise<ResetPasswordResult> {
  const validated = validateResetPasswordInput(raw);
  if (!validated.ok) return validated;

  const trimmedId = accountId.trim();
  if (!trimmedId) {
    return {
      ok: false,
      message: "Không tìm thấy tài khoản quán.",
      fieldErrors: {},
    };
  }

  const db = deps?.db ?? prisma;
  const current = await db.account.findUnique({
    where: { id: trimmedId },
    select: { id: true, role: true, username: true },
  });
  if (!current || current.role !== Role.SELLER) {
    return {
      ok: false,
      message: "Không tìm thấy tài khoản quán.",
      fieldErrors: {},
    };
  }

  const passwordHash = await hashPassword(
    validated.data.password,
    deps?.bcryptCost ?? BCRYPT_COST,
  );

  try {
    const { updated, revokedSessions } = await runInTx(db, async (tx) => {
      const updatedAccount = await tx.account.update({
        where: { id: trimmedId },
        data: { passwordHash },
        select: ACCOUNT_SUMMARY_SELECT,
      });
      const deleted = await tx.session.deleteMany({
        where: { accountId: trimmedId },
      });
      if (tx.loginAttempt) {
        await tx.loginAttempt.deleteMany({
          where: loginAttemptWhereForUser(current.username),
        });
      }
      return {
        updated: updatedAccount as AccountWithShopRecord,
        revokedSessions: deleted.count,
      };
    });

    return {
      ok: true,
      account: toSummary(updated),
      revokedSessions,
    };
  } catch (err) {
    if (isRecordNotFoundError(err)) {
      return {
        ok: false,
        message: "Không tìm thấy tài khoản quán.",
        fieldErrors: {},
      };
    }
    throw err;
  }
}

export async function setSellerAccountLocked(
  accountId: string,
  isLocked: boolean,
  deps?: AccountServiceDeps,
): Promise<LockAccountResult> {
  const trimmedId = accountId.trim();
  if (!trimmedId) {
    return { ok: false, message: "Không tìm thấy tài khoản quán." };
  }

  const db = deps?.db ?? prisma;
  const current = await db.account.findUnique({
    where: { id: trimmedId },
    select: { id: true, role: true },
  });
  if (!current || current.role !== Role.SELLER) {
    return { ok: false, message: "Không tìm thấy tài khoản quán." };
  }

  try {
    const { updated, revokedSessions } = await runInTx(db, async (tx) => {
      const updatedAccount = await tx.account.update({
        where: { id: trimmedId },
        data: { isLocked },
        select: ACCOUNT_SUMMARY_SELECT,
      });
      let revoked = 0;
      if (isLocked) {
        const deleted = await tx.session.deleteMany({
          where: { accountId: trimmedId },
        });
        revoked = deleted.count;
      }
      return {
        updated: updatedAccount as AccountWithShopRecord,
        revokedSessions: revoked,
      };
    });

    return {
      ok: true,
      account: toSummary(updated),
      revokedSessions,
    };
  } catch (err) {
    if (isRecordNotFoundError(err)) {
      return { ok: false, message: "Không tìm thấy tài khoản quán." };
    }
    throw err;
  }
}
