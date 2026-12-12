import { createRequire } from "node:module";

export interface PrismaClientOptions {
  log?: Array<"query" | "info" | "warn" | "error">;
}

export interface PrismaClientInstance {
  $connect(): Promise<void>;
  $disconnect(): Promise<void>;
}

export type PrismaClientConstructor = new (
  options?: PrismaClientOptions,
) => PrismaClientInstance;

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClientInstance;
};

let productionClient: PrismaClientInstance | undefined;

function loadPrismaClientConstructor(): PrismaClientConstructor {
  const req = createRequire(import.meta.url);
  const mod = req("@prisma/client") as {
    PrismaClient?: PrismaClientConstructor;
  };
  if (!mod.PrismaClient) {
    throw new Error(
      "PrismaClient not found in @prisma/client. Run `npx prisma generate` first.",
    );
  }
  return mod.PrismaClient;
}

export function createPrismaClient(
  PrismaClientCtor: PrismaClientConstructor = loadPrismaClientConstructor(),
): PrismaClientInstance {
  return new PrismaClientCtor({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
}

export function getPrismaClient(
  PrismaClientCtor?: PrismaClientConstructor,
): PrismaClientInstance {
  if (process.env.NODE_ENV === "production") {
    if (!productionClient) {
      productionClient = createPrismaClient(PrismaClientCtor);
    }
    return productionClient;
  }

  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = createPrismaClient(PrismaClientCtor);
  }
  return globalForPrisma.prisma;
}

export const prisma: PrismaClientInstance = new Proxy(
  {} as PrismaClientInstance,
  {
    get(_target, prop, receiver) {
      const client = getPrismaClient();
      const value = Reflect.get(client, prop, receiver);
      return typeof value === "function" ? value.bind(client) : value;
    },
  },
);

export const db = prisma;
