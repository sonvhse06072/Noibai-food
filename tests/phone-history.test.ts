import { describe, expect, it } from "vitest";
import {
  forgetPhone,
  loadPhoneHistory,
  matchSavedPhones,
  MAX_SAVED_PHONES,
  PHONE_HISTORY_KEY,
  rememberPhone,
  SUGGEST_MIN_DIGITS,
  type PhoneStorage,
} from "@/lib/order/phone-history";

function memoryStorage(init: Record<string, string> = {}): PhoneStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
  };
}

describe("số điện thoại đã đặt trên máy này", () => {
  it("máy chưa đặt đơn nào (localStorage trống): gõ 7 số đầu của số đặt ở máy khác không có gợi ý", () => {
    const storage = memoryStorage();
    expect(SUGGEST_MIN_DIGITS).toBe(7);
    expect(matchSavedPhones(loadPhoneHistory(storage), "0901234")).toEqual([]);
    expect(matchSavedPhones(loadPhoneHistory(null), "0901234")).toEqual([]);
  });

  it("số đã đặt trên máy này được gợi ý từ 7 chữ số, kèm điểm giao lần trước", () => {
    const storage = memoryStorage();
    rememberPhone("0901234567", "pointA", storage);
    const list = loadPhoneHistory(storage);
    expect(matchSavedPhones(list, "090123")).toEqual([]);
    expect(matchSavedPhones(list, "0901234")).toEqual([{ phone: "0901234567", deliveryPointId: "pointA" }]);
    expect(matchSavedPhones(list, "+84 901 234")).toHaveLength(1);
    expect(matchSavedPhones(list, "0901234567")).toHaveLength(1);
    expect(matchSavedPhones(list, "0901239")).toEqual([]);
    expect(matchSavedPhones(list, "0901234abc")).toEqual([]);
  });

  it("đặt lại cùng số thì đưa lên đầu và cập nhật điểm giao, không trùng", () => {
    const storage = memoryStorage();
    rememberPhone("0901234567", "pointA", storage);
    rememberPhone("0907654321", "pointA", storage);
    rememberPhone("090 123 4567", "pointB", storage);
    expect(loadPhoneHistory(storage)).toEqual([
      { phone: "0901234567", deliveryPointId: "pointB" },
      { phone: "0907654321", deliveryPointId: "pointA" },
    ]);
  });

  it("giữ tối đa 5 số, bỏ số cũ nhất", () => {
    const storage = memoryStorage();
    for (let i = 0; i < 8; i++) rememberPhone(`090000000${i}`, null, storage);
    const list = loadPhoneHistory(storage);
    expect(MAX_SAVED_PHONES).toBe(5);
    expect(list.map((e) => e.phone)).toEqual([
      "0900000007",
      "0900000006",
      "0900000005",
      "0900000004",
      "0900000003",
    ]);
    const stored = JSON.parse(storage.data.get(PHONE_HISTORY_KEY)!);
    expect(stored.phones).toHaveLength(5);
  });

  it("Xóa bỏ đúng số đó, các số khác giữ nguyên", () => {
    const storage = memoryStorage();
    rememberPhone("0900000001", "p1", storage);
    rememberPhone("0900000002", "p2", storage);
    rememberPhone("0900000003", "p3", storage);
    expect(forgetPhone("0900000002", storage)).toEqual([
      { phone: "0900000003", deliveryPointId: "p3" },
      { phone: "0900000001", deliveryPointId: "p1" },
    ]);
    expect(loadPhoneHistory(storage).map((e) => e.phone)).toEqual(["0900000003", "0900000001"]);
    // Xóa số không có thì không đổi gì.
    expect(forgetPhone("0999999999", storage)).toHaveLength(2);
    forgetPhone("0900000003", storage);
    forgetPhone("0900000001", storage);
    expect(storage.data.has(PHONE_HISTORY_KEY)).toBe(false);
  });

  it("dữ liệu hỏng hoặc sai phiên bản thì coi như trống; số sai và quá 5 bị bỏ khi đọc", () => {
    for (const text of ["{hỏng", "null", "[]", JSON.stringify({ v: 2, phones: [] }), JSON.stringify({ v: 1 })]) {
      expect(loadPhoneHistory(memoryStorage({ [PHONE_HISTORY_KEY]: text }))).toEqual([]);
    }
    const phones = [
      { phone: "123", deliveryPointId: "p" },
      { phone: "0900000001", deliveryPointId: 5 },
      { phone: "0900000001", deliveryPointId: "dup" },
      ...Array.from({ length: 6 }, (_, i) => ({ phone: `091000000${i}`, deliveryPointId: "p" })),
    ];
    const list = loadPhoneHistory(memoryStorage({ [PHONE_HISTORY_KEY]: JSON.stringify({ v: 1, phones }) }));
    expect(list).toHaveLength(5);
    expect(list[0]).toEqual({ phone: "0900000001", deliveryPointId: null });
  });

  it("không ghi số không hợp lệ; storage lỗi khi ghi không làm hỏng", () => {
    const storage = memoryStorage();
    expect(rememberPhone("abc", "p", storage)).toEqual([]);
    expect(storage.data.size).toBe(0);
    const broken: PhoneStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    expect(rememberPhone("0901234567", "p", broken)).toHaveLength(1);
  });
});
