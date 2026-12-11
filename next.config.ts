import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // A stray lockfile in a parent directory must not become the tracing root.
  outputFileTracingRoot: path.resolve("."),
  eslint: { ignoreDuringBuilds: true },
  experimental: {
    optimizePackageImports: ["lucide-react", "recharts", "framer-motion"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Camera is only ever used in-browser; nothing is uploaded.
          { key: "Permissions-Policy", value: "camera=(self), microphone=()" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      // Cross-origin isolation where the live camera runs: the vision worker
      // can then use several CPU threads when the GPU path is not available.
      // "credentialless" keeps cross-origin models, scripts and camera
      // streams loading (without cookies). Sign-in (a popup) lives on other
      // pages, which keep the default policy.
      // A dedicated worker started by an isolated page must carry the same
      // embedder policy, or the browser refuses its script (and its chunks).
      {
        source: "/_next/static/:path*",
        headers: [{ key: "Cross-Origin-Embedder-Policy", value: "credentialless" }],
      },
      ...["/dashboard", "/dashboard/:path*", "/dev/eval"].map((source) => ({
        source,
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
        ],
      })),
    ];
  },
};

export default nextConfig;
