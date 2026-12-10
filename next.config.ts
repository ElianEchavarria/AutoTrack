import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // BullMQ loads its Lua scripts from node_modules at runtime; bundling breaks that.
  serverExternalPackages: ["bullmq"],
  // Pin the workspace root so a stray lockfile in a parent directory isn't picked up.
  turbopack: { root: process.cwd() },
  images: {
    // Google profile pictures shown in the header.
    remotePatterns: [{ protocol: "https", hostname: "lh3.googleusercontent.com" }],
  },
};

export default nextConfig;
