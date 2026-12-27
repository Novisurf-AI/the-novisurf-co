import type { NextConfig } from "next";

// Static export so the site can be served from Cloudflare (Workers static assets / Pages).
// The old rewrites/headers for /live now live in public/_redirects and public/_headers,
// which Cloudflare reads at the edge.
const nextConfig: NextConfig = {
  output: "export",
  images: { unoptimized: true },
};

export default nextConfig;
