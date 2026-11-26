import { spawnSync } from "node:child_process";
import path from "node:path";

const requestedDistDir = process.env.COLLAB_NEXT_DIST_DIR?.trim();
const distDir = requestedDistDir || ".next-performance-build";
if (!/^\.next-performance-[a-z0-9-]+$/u.test(distDir)) {
  throw new Error(
    "COLLAB_NEXT_DIST_DIR deve usar o formato .next-performance-<nome>.",
  );
}

const nextCli = path.resolve(
  process.cwd(),
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
);
const result = spawnSync(process.execPath, [nextCli, "build"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    COLLAB_NEXT_DIST_DIR: distDir,
  },
  stdio: "inherit",
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
