import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireRolePage } from "@/lib/auth/page-guard";

export const metadata: Metadata = { title: "Quản trị" };

export const dynamic = "force-dynamic";

export default async function AdminHomePage() {
  await requireRolePage("ADMIN");
  redirect("/admin/quan");
}
