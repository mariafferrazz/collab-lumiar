import type { NextConfig } from "next";
import {
  ELISA_ORIGINALS,
  elisaOriginalUrl,
} from "./src/lib/media/elisa-originals";

const requestedDistDir = process.env.COLLAB_NEXT_DIST_DIR?.trim();

if (
  requestedDistDir &&
  !/^\.next-performance-[a-z0-9-]+$/.test(requestedDistDir)
) {
  throw new Error(
    "COLLAB_NEXT_DIST_DIR deve usar o formato .next-performance-<nome>.",
  );
}

const nextConfig: NextConfig = {
  ...(requestedDistDir ? { distDir: requestedDistDir } : {}),
  cacheComponents: true,
  partialPrefetching: true,
  async rewrites() {
    return Object.entries(ELISA_ORIGINALS).map(([asset, original]) => ({
      source: original.path,
      destination: elisaOriginalUrl(asset as keyof typeof ELISA_ORIGINALS),
    }));
  },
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
