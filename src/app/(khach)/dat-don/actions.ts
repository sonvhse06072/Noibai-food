"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { suggestPhones } from "@/lib/order/phone-suggest";

export async function suggestPhonesAction(prefix: string) {
  const h = await headers();
  return suggestPhones(String(prefix ?? ""), { ip: clientIp(h) });
}
