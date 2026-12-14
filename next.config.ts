import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      { source: "/live", destination: "/live.html" },
      { source: "/live/view", destination: "/live-view.html" },
    ];
  },
  async headers() {
    const noStore = [{ key: "Cache-Control", value: "no-store, max-age=0" }];
    return [
      { source: "/live", headers: noStore },
      { source: "/live.html", headers: noStore },
      { source: "/live/view", headers: noStore },
      { source: "/live-view.html", headers: noStore },
      { source: "/live-config.json", headers: noStore },
    ];
  },
};

export default nextConfig;
