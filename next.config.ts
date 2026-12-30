import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Bundled by Wrangler instead, which picks the build of the driver made for Workers.
  serverExternalPackages: ["postgres"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
