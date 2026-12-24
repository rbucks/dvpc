import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ["pg"],
  async rewrites() {
    return [{ source: "/slides", destination: "/slides/index.html" }];
  },
};

export default nextConfig;
