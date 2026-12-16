import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireRolePage } from "@/lib/auth/page-guard";

export const metadata: Metadata = { title: "Quán" };

export const dynamic = "force-dynamic";

export default async function SellerHomePage() {
  await requireRolePage("SELLER");
  redirect("/quan/mon");
}
