import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The hosted preview proxies the dev server through a sandbox domain, so Next's
  // dev-origin check must accept it. Production builds ignore this setting.
  allowedDevOrigins: ["*.e2b.app", "*.arena.dev", "localhost:3000"],
  poweredByHeader: false,
  transpilePackages: ["@sensei/shared", "@sensei/api-client"],
  experimental: {
    serverActions: {
      bodySizeLimit: "4mb",
    },
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-DNS-Prefetch-Control", value: "on" },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(), geolocation=(), payment=()",
          },
        ],
      },
      {
        // Callbacks are server-to-server; never cache them.
        source: "/api/v1/payments/callback/:path*",
        headers: [{ key: "Cache-Control", value: "no-store, max-age=0" }],
      },
    ];
  },
};

export default nextConfig;
