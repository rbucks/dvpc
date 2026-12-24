import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ["pg"],
  // The PDF check runs in a worker that is loaded by path (see src/lib/domain/pdf.ts), so
  // the build cannot see that these files are needed.
  outputFileTracingIncludes: {
    "/api/tenants/**": [
      "src/workers/pdf-check.cjs",
      "node_modules/pdf-lib/dist/pdf-lib.min.js",
    ],
  },
  async rewrites() {
    return [{ source: "/slides", destination: "/slides/index.html" }];
  },
};

export default nextConfig;
