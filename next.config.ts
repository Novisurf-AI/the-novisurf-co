import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/live", destination: "/live.html" }];
  },
  async headers() {
    const noStore = [{ key: "Cache-Control", value: "no-store, max-age=0" }];
    return [
      { source: "/live", headers: noStore },
      { source: "/live.html", headers: noStore },
    ];
  },
};

export default nextConfig;
