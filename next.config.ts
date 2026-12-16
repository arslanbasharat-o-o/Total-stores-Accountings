import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow CI/build verification to use a separate output tree without
  // overwriting a developer's active `.next` directory.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  reactStrictMode: true,
  devIndicators: false,
  outputFileTracingRoot: process.cwd(),
  experimental: {
    scrollRestoration: true,
    serverActions: {
      bodySizeLimit: "25mb",
    },
  },
  serverExternalPackages: ["exceljs", "pdf-parse", "pdfjs-dist"],
  outputFileTracingIncludes: {
    "/api/**": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
  },
  output: "standalone",
};

export default nextConfig;
