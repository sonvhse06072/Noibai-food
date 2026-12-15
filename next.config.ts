import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone",
  // Chỉ ảnh hưởng `next dev` (E2E chạy trên dev server): giữ mọi trang đã biên dịch
  // trong bộ nhớ. Mặc định chỉ giữ 5 trang / 60 s; E2E dùng ~30 route song song nên
  // trang liên tục bị thải rồi biên dịch lại, mỗi lần đẩy sự kiện HMR tới mọi tab
  // đang mở và làm rơi điều hướng đang dở (vd. redirect sau đăng nhập).
  onDemandEntries: {
    maxInactiveAge: 60 * 60 * 1000,
    pagesBufferLength: 100,
  },
  experimental: {
    // Ảnh món tải lên qua server action (tối đa 5 MB, xem src/lib/upload).
    serverActions: { bodySizeLimit: "6mb" },
  },
};

export default nextConfig;
