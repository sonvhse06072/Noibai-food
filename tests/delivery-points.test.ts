import { Prisma, type DeliveryPoint } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  createDeliveryPoint,
  getDeliveryPointById,
  listActiveDeliveryPoints,
  listAllDeliveryPoints,
  moveDeliveryPointOrder,
  setDeliveryPointHidden,
  updateDeliveryPoint,
  validateDeliveryPointInput,
  type DeliveryPointDb,
} from "@/lib/delivery-points";

function createFakeDeliveryPointDb(initial: Partial<DeliveryPoint>[] = []) {
  let seq = 0;
  const rows: DeliveryPoint[] = initial.map((item, idx) => {
    const now = new Date(1_700_000_000_000 + idx * 1000);
    return {
      id: item.id ?? `dp_${++seq}`,
      name: item.name ?? `Điểm ${seq}`,
      description: item.description ?? null,
      isHidden: item.isHidden ?? false,
      sortOrder: item.sortOrder ?? idx + 1,
      createdAt: item.createdAt ?? now,
      updatedAt: item.updatedAt ?? now,
    };
  });

  function sortRows(
    list: DeliveryPoint[],
    orderBy?: Record<string, "asc" | "desc">[],
  ): DeliveryPoint[] {
    if (!orderBy || orderBy.length === 0) return [...list];
    return [...list].sort((a, b) => {
      for (const clause of orderBy) {
        if (clause.sortOrder) {
          const diff = a.sortOrder - b.sortOrder;
          if (diff !== 0) return clause.sortOrder === "asc" ? diff : -diff;
        }
        if (clause.createdAt) {
          const diff = a.createdAt.getTime() - b.createdAt.getTime();
          if (diff !== 0) return clause.createdAt === "asc" ? diff : -diff;
        }
        if (clause.name) {
          const diff = a.name.localeCompare(b.name);
          if (diff !== 0) return clause.name === "asc" ? diff : -diff;
        }
      }
      return 0;
    });
  }

  const db: DeliveryPointDb = {
    deliveryPoint: {
      async findMany(args?: {
        where?: { isHidden?: boolean };
        orderBy?: Record<string, "asc" | "desc">[];
        take?: number;
      }) {
        let result = rows.filter((row) => {
          if (args?.where?.isHidden !== undefined) {
            return row.isHidden === args.where.isHidden;
          }
          return true;
        });
        result = sortRows(result, args?.orderBy);
        if (args?.take !== undefined) {
          result = result.slice(0, args.take);
        }
        return result.map((row) => ({ ...row }));
      },
      async findUnique({ where }: { where: { id?: string; name?: string } }) {
        const found = rows.find(
          (row) =>
            (where.id !== undefined && row.id === where.id) ||
            (where.name !== undefined && row.name === where.name),
        );
        return found ? { ...found } : null;
      },
      async create({ data }: { data: Record<string, unknown> }) {
        if (rows.some((r) => r.name === data.name)) {
          throw new Prisma.PrismaClientKnownRequestError("Unique constraint", {
            code: "P2002",
            clientVersion: "6.19.3",
          });
        }
        const now = new Date(1_700_000_000_000 + ++seq * 1000);
        const created: DeliveryPoint = {
          id: `dp_${seq}`,
          name: String(data.name),
          description: (data.description as string | null) ?? null,
          isHidden: Boolean(data.isHidden ?? false),
          sortOrder: Number(data.sortOrder ?? 0),
          createdAt: now,
          updatedAt: now,
        };
        rows.push(created);
        return { ...created };
      },
      async update({
        where,
        data,
      }: {
        where: { id?: string };
        data: Record<string, unknown>;
      }) {
        const idx = rows.findIndex((row) => row.id === where.id);
        if (idx === -1) {
          throw new Prisma.PrismaClientKnownRequestError("Not found", {
            code: "P2025",
            clientVersion: "6.19.3",
          });
        }
        rows[idx] = {
          ...rows[idx],
          ...data,
          updatedAt: new Date(),
        } as DeliveryPoint;
        return { ...rows[idx] };
      },
    } as unknown as DeliveryPointDb["deliveryPoint"],
  };

  return { rows, db };
}

describe("listActiveDeliveryPoints", () => {
  it("returns only non-hidden delivery points sorted by sortOrder ascending", async () => {
    const { db } = createFakeDeliveryPointDb([
      { id: "dp_c", name: "Cổng B", sortOrder: 3, isHidden: false },
      { id: "dp_hidden", name: "Điểm đã ẩn", sortOrder: 1, isHidden: true },
      { id: "dp_a", name: "Nhà ga T1", sortOrder: 2, isHidden: false },
      { id: "dp_b", name: "Nhà ga T2", sortOrder: 4, isHidden: false },
    ]);

    const active = await listActiveDeliveryPoints({ db });
    expect(active.map((p) => p.id)).toEqual(["dp_a", "dp_c", "dp_b"]);
    expect(active.some((p) => p.isHidden)).toBe(false);
  });

  it("breaks sortOrder ties by createdAt then name ascending", async () => {
    const t1 = new Date("2026-01-01T00:00:00Z");
    const t2 = new Date("2026-01-02T00:00:00Z");
    const { db } = createFakeDeliveryPointDb([
      { id: "dp_2", name: "Điểm B", sortOrder: 1, createdAt: t2 },
      { id: "dp_1", name: "Điểm A", sortOrder: 1, createdAt: t1 },
    ]);

    const active = await listActiveDeliveryPoints({ db });
    expect(active.map((p) => p.id)).toEqual(["dp_1", "dp_2"]);
  });

  it("returns empty list when all delivery points are hidden", async () => {
    const { db } = createFakeDeliveryPointDb([
      { id: "dp_1", name: "Ẩn 1", isHidden: true, sortOrder: 1 },
    ]);

    const active = await listActiveDeliveryPoints({ db });
    expect(active).toEqual([]);
  });
});

describe("validateDeliveryPointInput", () => {
  it("validates required name and normalizes optional fields", () => {
    const invalid = validateDeliveryPointInput({ name: "   " });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.fieldErrors.name).toBeDefined();
    }

    const valid = validateDeliveryPointInput({
      name: "  Nhà ga T1  ",
      description: "   ",
      sortOrder: "",
    });
    expect(valid).toEqual({
      ok: true,
      data: {
        name: "Nhà ga T1",
        description: null,
        sortOrder: null,
      },
    });
  });

  it("rejects invalid sortOrder values", () => {
    for (const bad of ["-1", "1.5", "abc", 10000, -5]) {
      const res = validateDeliveryPointInput({
        name: "Nhà ga T1",
        sortOrder: bad,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.fieldErrors.sortOrder).toBeDefined();
      }
    }
  });
});

describe("delivery point CRUD, visibility, and ordering", () => {
  it("creates delivery points with auto sortOrder and prevents duplicate names", async () => {
    const { db } = createFakeDeliveryPointDb();

    const first = await createDeliveryPoint(
      { name: "Nhà ga T1", description: "Cổng nhân viên" },
      { db },
    );
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.deliveryPoint.sortOrder).toBe(1);
    }

    const second = await createDeliveryPoint({ name: "Nhà ga T2" }, { db });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.deliveryPoint.sortOrder).toBe(2);
    }

    const dup = await createDeliveryPoint({ name: "Nhà ga T1" }, { db });
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.fieldErrors.name).toBeDefined();
    }
  });

  it("updates, hides/unhides, and fetches by id", async () => {
    const { db } = createFakeDeliveryPointDb([
      { id: "dp_1", name: "Điểm cũ", sortOrder: 1, isHidden: false },
    ]);

    const updated = await updateDeliveryPoint(
      "dp_1",
      { name: "Điểm mới", description: "Mô tả mới", sortOrder: 5 },
      { db },
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.deliveryPoint.name).toBe("Điểm mới");
      expect(updated.deliveryPoint.description).toBe("Mô tả mới");
      expect(updated.deliveryPoint.sortOrder).toBe(5);
    }

    const hidden = await setDeliveryPointHidden("dp_1", true, { db });
    expect(hidden.ok).toBe(true);
    expect(await listActiveDeliveryPoints({ db })).toHaveLength(0);
    expect(await listAllDeliveryPoints({ db })).toHaveLength(1);

    const shown = await setDeliveryPointHidden("dp_1", false, { db });
    expect(shown.ok).toBe(true);
    expect(await listActiveDeliveryPoints({ db })).toHaveLength(1);

    const fetched = await getDeliveryPointById("dp_1", { db });
    expect(fetched?.name).toBe("Điểm mới");
  });

  it("moves delivery points up and down even when sortOrder values tie", async () => {
    const { db } = createFakeDeliveryPointDb([
      { id: "dp_1", name: "Điểm 1", sortOrder: 1 },
      { id: "dp_2", name: "Điểm 2", sortOrder: 1 },
      { id: "dp_3", name: "Điểm 3", sortOrder: 2 },
    ]);

    const edgeUp = await moveDeliveryPointOrder("dp_1", "up", { db });
    expect(edgeUp).toEqual({ ok: true, moved: false });

    const moveDown = await moveDeliveryPointOrder("dp_1", "down", { db });
    expect(moveDown).toEqual({ ok: true, moved: true });

    const afterDown = await listAllDeliveryPoints({ db });
    expect(afterDown.map((p) => p.id)).toEqual(["dp_2", "dp_1", "dp_3"]);

    const moveUp = await moveDeliveryPointOrder("dp_3", "up", { db });
    expect(moveUp).toEqual({ ok: true, moved: true });

    const afterUp = await listAllDeliveryPoints({ db });
    expect(afterUp.map((p) => p.id)).toEqual(["dp_2", "dp_3", "dp_1"]);
  });
});
