"use server";

import { headers } from "next/headers";
import { suggestPhones } from "@/lib/order/phone-suggest";

export async function suggestPhonesAction(prefix: string) {
  const h = await headers();
  const ip =
    h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  return suggestPhones(String(prefix ?? ""), { ip });
}
