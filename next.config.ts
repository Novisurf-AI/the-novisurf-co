import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/live", destination: "/live.html" }];
  },
};

export default nextConfig;
