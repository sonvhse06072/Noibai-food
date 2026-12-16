import type { MetadataRoute } from "next";
import { NOINDEX_PATHS } from "@/lib/app-info";

/** `/robots.txt`: trang khách được lập chỉ mục; khu quản trị, khu quán và đăng nhập thì không. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: [...NOINDEX_PATHS] },
  };
}
