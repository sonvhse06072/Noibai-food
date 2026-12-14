"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { lookupOrdersByPhone, type LookupResult } from "@/lib/khach/lookup";

export interface LookupFormState {
  phone: string;
  result: LookupResult | null;
}

export async function lookupOrdersAction(
  _prev: LookupFormState,
  formData: FormData,
): Promise<LookupFormState> {
  const raw = formData.get("sdt");
  const phone = typeof raw === "string" ? raw : "";
  const result = await lookupOrdersByPhone(phone, { ip: clientIp(await headers()) });
  return { phone, result };
}
