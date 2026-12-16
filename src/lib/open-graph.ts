import type { Metadata } from "next";
import { APP_NAME } from "@/lib/app-info";

const DEFAULT_IMAGE = { url: "/icons/icon-512.png", width: 512, height: 512, alt: APP_NAME };

/**
 * Open Graph đầy đủ cho một trang. Next thay cả khối `openGraph` của layout cha
 * (không gộp từng trường), nên mỗi trang phải tự khai báo lại siteName/locale/ảnh.
 * `image` là ảnh quán (có thể là đường dẫn tương đối, `metadataBase` sẽ đổi thành URL đầy đủ).
 */
export function openGraphFor({
  title,
  description,
  image,
  imageAlt,
}: {
  title: string;
  description: string;
  image?: string | null;
  imageAlt?: string;
}): NonNullable<Metadata["openGraph"]> {
  return {
    type: "website",
    locale: "vi_VN",
    siteName: APP_NAME,
    title,
    description,
    images: [image ? { url: image, alt: imageAlt ?? title } : DEFAULT_IMAGE],
  };
}
