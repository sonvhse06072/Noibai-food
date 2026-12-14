"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AuthError, requireSeller } from "@/lib/auth/guards";
import { LOGIN_PATH } from "@/lib/auth/routes";
import { saveShopPriceTiers, type PriceTierRowErrors } from "@/lib/quan/price-tiers";

export interface PriceTierFormState {
  /** Tăng sau mỗi lần gửi để form nạp lại các dòng (lỗi theo dòng khớp chỉ số). */
  version: number;
  error: string | null;
  success: string | null;
  rowErrors: PriceTierRowErrors;
  values: string[];
}

/** shopId luôn lấy từ phiên, không bao giờ từ dữ liệu client gửi lên. */
async function sellerShopIdOrRedirect(): Promise<string> {
  try {
    const session = await requireSeller();
    return session.user.shopId;
  } catch (err) {
    if (err instanceof AuthError) redirect(LOGIN_PATH);
    throw err;
  }
}

export async function savePriceTiersAction(
  prev: PriceTierFormState,
  formData: FormData,
): Promise<PriceTierFormState> {
  const shopId = await sellerShopIdOrRedirect();
  const values = formData.getAll("price").map((v) => (typeof v === "string" ? v : ""));
  const version = (typeof prev?.version === "number" ? prev.version : 0) + 1;

  const result = await saveShopPriceTiers(shopId, values);
  if (!result.ok) {
    return { version, error: result.message, success: null, rowErrors: result.rowErrors, values };
  }

  revalidatePath("/quan/mon/gia");
  return {
    version,
    error: null,
    success: "Đã lưu mức giá.",
    rowErrors: {},
    values: result.tiers.map((t) => String(t.priceVnd)),
  };
}
