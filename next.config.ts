import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone",
  experimental: {
    // Ảnh món tải lên qua server action (tối đa 5 MB, xem src/lib/upload).
    serverActions: { bodySizeLimit: "6mb" },
  },
};

export default nextConfig;
