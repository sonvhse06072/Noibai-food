import type { ReactNode } from "react";
import { requireRolePage } from "@/lib/auth/page-guard";

export const dynamic = "force-dynamic";

export default async function SellerLayout({ children }: { children: ReactNode }) {
  await requireRolePage("SELLER");
  return children;
}
