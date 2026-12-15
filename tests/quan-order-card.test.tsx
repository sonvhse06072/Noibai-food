import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/app/quan/don/actions", () => ({
  advanceOrderStatusAction: vi.fn(),
  markOrderSeenAction: vi.fn(),
}));

const { isOrderUnseen, OrderCard, orderSeenVersion } = await import(
  "@/app/quan/don/order-card"
);

function sampleCard(overrides: Partial<Parameters<typeof OrderCard>[0]["order"]> = {}) {
  return {
    id: "ord-1",
    code: "AB12CD34",
    status: "NEW",
    statusLabel: "Đơn mới",
    buttonLabel: "Nhận làm",
    phone: "0912345678",
    deliveryPointName: "Cổng A",
    deliveryChanged: false,
    unseen: true,
    updatedAt: "2026-12-14T03:00:00.000Z",
    portions: 1,
    totalVnd: 45000,
    items: [
      { id: "it-1", ordererName: "Lan", itemName: "Cơm gà", quantity: 1, note: null },
    ],
    ...overrides,
  };
}

describe("OrderCard unseen derivation", () => {
  let prevReact: typeof React | undefined;
  beforeAll(() => {
    prevReact = (globalThis as { React?: typeof React }).React;
    (globalThis as { React?: typeof React }).React = React;
  });
  afterAll(() => {
    if (prevReact === undefined) delete (globalThis as { React?: typeof React }).React;
    else (globalThis as { React?: typeof React }).React = prevReact;
  });

  it("mở đơn -> đã xem -> khách đặt gộp (updatedAt mới, unseen=true) -> hiện lại Mới", () => {
    const t1 = "2026-12-14T03:00:00.000Z";
    const t2 = "2026-12-14T03:05:00.000Z";

    // Ban đầu chưa xem.
    const initial = { unseen: true, updatedAt: t1 };
    expect(isOrderUnseen(initial, null)).toBe(true);

    // Mở đơn: lạc quan đánh dấu đã xem cho phiên bản hiện tại.
    const optimistic = orderSeenVersion(initial);
    expect(isOrderUnseen(initial, optimistic)).toBe(false);

    // Server refresh trả unseen=false (useEffect xóa optimistic -> null).
    const afterSeen = { unseen: false, updatedAt: t1 };
    expect(isOrderUnseen(afterSeen, null)).toBe(false);

    // Khách đặt gộp cùng số -> server trả unseen=true và updatedAt mới (t2).
    const afterMerge = { unseen: true, updatedAt: t2 };
    expect(isOrderUnseen(afterMerge, null)).toBe(true);
    // Kể cả khi race condition trước lúc useEffect kịp reset optimistic cũ (t1),
    // phiên bản t2 vẫn lập tức hiện Mới.
    expect(isOrderUnseen(afterMerge, optimistic)).toBe(true);

    // Khi lỗi mạng/server: hoàn lại optimistic về null -> hiện lại Mới.
    expect(isOrderUnseen(initial, null)).toBe(true);
  });

  it("render nhãn Mới theo prop order.unseen", () => {
    const htmlUnseen = renderToStaticMarkup(<OrderCard order={sampleCard({ unseen: true })} />);
    expect(htmlUnseen).toContain('data-testid="order-new-badge"');
    expect(htmlUnseen).toContain("Mới");

    const htmlSeen = renderToStaticMarkup(<OrderCard order={sampleCard({ unseen: false })} />);
    expect(htmlSeen).not.toContain('data-testid="order-new-badge"');
  });

  it("đơn khách đã sửa: nhãn Đã sửa kèm phần thay đổi", () => {
    const html = renderToStaticMarkup(
      <OrderCard
        order={sampleCard({ edited: true, changeSummary: "Cơm gà (Lan): 2 → 1 suất" })}
      />,
    );
    expect(html).toContain('data-testid="order-amended"');
    expect(html).toContain("Đã sửa");
    expect(html).toContain("Khách sửa: Cơm gà (Lan): 2 → 1 suất");
  });

  it("đơn khách đã hủy: nhãn Đã hủy, không có Đã sửa và không có nút đổi trạng thái", () => {
    const html = renderToStaticMarkup(
      <OrderCard
        order={sampleCard({
          status: "CANCELLED",
          statusLabel: "Đã hủy",
          buttonLabel: null,
          edited: true,
          changeSummary: "Khách hủy đơn.",
        })}
      />,
    );
    expect(html).toContain("Đã hủy");
    expect(html).toContain("Khách hủy đơn.");
    expect(html).not.toContain('data-testid="order-amended"');
    expect(html).not.toContain('data-testid="order-advance"');
  });

  it("đơn chưa sửa không có nhãn Đã sửa", () => {
    const html = renderToStaticMarkup(<OrderCard order={sampleCard()} />);
    expect(html).not.toContain('data-testid="order-amended"');
    expect(html).not.toContain('data-testid="order-change-summary"');
  });

  it("hiện ghi chú từng suất, không hiện giá suất/món lẻ, tổng là giá đã chụp", () => {
    const html = renderToStaticMarkup(
      <OrderCard
        order={sampleCard({
          portions: 3,
          totalVnd: 97500,
          items: [
            { id: "it-1", ordererName: "Lan", itemName: "Cơm gà", quantity: 2, note: "Ít cơm, nhiều rau" },
            { id: "it-2", ordererName: "Minh", itemName: "Suất tự chọn: Trứng", quantity: 1, note: null },
          ],
        })}
      />,
    );
    expect(html.match(/data-testid="order-item-note"/g)).toHaveLength(1);
    expect(html).toContain("Ghi chú: Ít cơm, nhiều rau");
    expect(html).toContain('Tổng: <span data-testid="order-card-total" class="whitespace-nowrap tabular-nums">97.500\u00A0đ</span>');
    // Chỉ một con số tiền (tổng đơn), không có giá từng món/suất.
    expect(html.match(/\d[\d.]*\s*(đ|₫)/g)).toHaveLength(1);
  });
  it("dòng món lẻ: '3 × Trà đá — 5.000 đ', tổng dòng bên phải, kèm ghi chú; đủ 3 dòng", () => {
    const html = renderToStaticMarkup(
      <OrderCard
        order={sampleCard({
          items: [
            { id: "a", ordererName: "Lan", itemName: "Cơm gà", quantity: 1, note: null },
            { id: "b", ordererName: "Lan", itemName: "Trà đá", quantity: 3, unitPriceVnd: 5000, retail: true, note: "ít đá" },
            { id: "c", ordererName: "Lan", itemName: "Chả", quantity: 2, unitPriceVnd: 12000, retail: true, note: null },
          ],
        })}
      />,
    );
    expect(html.match(/data-testid="order-item"/g)).toHaveLength(3);
    expect(html).toContain("3 × Trà đá — 5.000\u00A0đ");
    expect(html).toContain("2 × Chả — 12.000\u00A0đ");
    expect(html).toContain("15.000\u00A0đ");
    expect(html).toContain("24.000\u00A0đ");
    // Giá không bao giờ tách dòng giữa số và "đ".
    expect(html).not.toMatch(/\d đ/);
    expect(html).toContain("Ghi chú: ít đá");
    expect(html).not.toContain("đ/suất");
    expect(html).not.toContain("đ/món");
  });
  it("tóm tắt số lượng: chỉ món lẻ ghi 'món', trộn ghi 'suất, món', chỉ suất ghi 'suất'", () => {
    const retail = (id: string, quantity: number) => ({
      id, ordererName: "Lan", itemName: "Món", quantity, unitPriceVnd: 5000, retail: true, note: null,
    });
    const only = renderToStaticMarkup(
      <OrderCard order={sampleCard({ items: [retail("a", 3), retail("b", 2), retail("c", 1)] })} />,
    );
    expect(only).toContain("6 món");
    expect(only).not.toContain("suất");
    const mixed = renderToStaticMarkup(
      <OrderCard
        order={sampleCard({
          items: [
            { id: "a", ordererName: "Lan", itemName: "Cơm gà", quantity: 2, note: null },
            retail("b", 3),
          ],
        })}
      />,
    );
    expect(mixed).toContain("2 suất, 3 món");
    expect(renderToStaticMarkup(<OrderCard order={sampleCard()} />)).toContain("1 suất");
  });

  it("đơn 3 bún chả + 2 trà đá + 1 quẩy cùng một tên: tên hiện đúng một lần ở đầu đơn", () => {
    const html = renderToStaticMarkup(
      <OrderCard
        order={sampleCard({
          totalVnd: 150000,
          items: [
            { id: "a", ordererName: "Lan", itemName: "Bún chả", quantity: 3, unitPriceVnd: 45000, retail: true, note: null },
            { id: "b", ordererName: " Lan ", itemName: "Trà đá", quantity: 2, unitPriceVnd: 5000, retail: true, note: null },
            { id: "c", ordererName: "Lan", itemName: "Quẩy", quantity: 1, unitPriceVnd: 5000, retail: true, note: null },
          ],
        })}
      />,
    );
    expect(html).toContain('data-testid="order-orderer"');
    expect(html).toContain("Người đặt: <strong>Lan</strong>");
    expect(html.match(/Lan/g)).toHaveLength(1);
    expect(html).not.toContain('data-testid="order-item-orderer"');
  });
  it("đơn gộp nhiều tên giữ tên theo từng dòng, không có dòng Người đặt", () => {
    const html = renderToStaticMarkup(
      <OrderCard
        order={sampleCard({
          items: [
            { id: "a", ordererName: "Lan", itemName: "Bún chả", quantity: 3, unitPriceVnd: 45000, retail: true, note: null },
            { id: "b", ordererName: "Minh", itemName: "Trà đá", quantity: 2, unitPriceVnd: 5000, retail: true, note: null },
            { id: "c", ordererName: "Lan", itemName: "Cơm gà", quantity: 1, note: null },
          ],
        })}
      />,
    );
    expect(html).not.toContain('data-testid="order-orderer"');
    expect(html.match(/data-testid="order-item-orderer"/g)).toHaveLength(3);
    expect(html).toContain(" · Minh");
    expect(html).toContain(" — Lan");
  });
});
