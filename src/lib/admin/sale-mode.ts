/** Client-safe sale modes (ITEM = "Món lẻ", COMBO = "Suất/combo"). */
export type SaleModeId = "ITEM" | "COMBO";

export const SALE_MODE_OPTIONS: readonly { id: SaleModeId; label: string }[] = [
  { id: "ITEM", label: "Món lẻ" },
  { id: "COMBO", label: "Suất/combo" },
];
