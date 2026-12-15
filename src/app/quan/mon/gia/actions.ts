"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AuthError, requireSeller } from "@/lib/auth/guards";
import { LOGIN_PATH } from "@/lib/auth/routes";
import { redirectUnlessComboShop } from "@/lib/quan/sale-mode";
import { saveShopPriceTiers } from "@/lib/quan/price-tiers";

export interface PriceTierFormState {
  /** Tăng sau mỗi lần gửi để form nạp lại các ô tick theo kết quả. */
  version: number;
  error: string | null;
  success: string | null;
  /** Id các mức chung đang được tick (sau khi lưu, hoặc như đã gửi nếu lỗi). */
  checkedIds: string[];
}

/** shopId luôn lấy từ phiên, không bao giờ từ dữ liệu client gửi lên. */
async function sellerShopIdOrRedirect(): Promise<string> {
  let shopId: string;
  try {
    shopId = (await requireSeller()).user.shopId;
  } catch (err) {
    if (err instanceof AuthError) redirect(LOGIN_PATH);
    throw err;
  }
  // Quán bán món lẻ không dùng suất mẫu / mức giá.
  await redirectUnlessComboShop(shopId);
  return shopId;
}

export async function savePriceTiersAction(
  prev: PriceTierFormState,
  formData: FormData,
): Promise<PriceTierFormState> {
  const shopId = await sellerShopIdOrRedirect();
  const ids = formData.getAll("priceTierId").map((v) => (typeof v === "string" ? v : ""));
  const version = (typeof prev?.version === "number" ? prev.version : 0) + 1;

  const result = await saveShopPriceTiers(shopId, ids);
  if (!result.ok) {
    return { version, error: result.message, success: null, checkedIds: ids };
  }

  revalidatePath("/quan/mon/gia");
  return {
    version,
    error: null,
    success: "Đã lưu mức giá.",
    checkedIds: result.tiers.map((t) => t.priceTierId),
  };
}
