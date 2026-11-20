import { spawnSync } from "node:child_process";
import path from "node:path";

const nextCli = path.resolve(
  process.cwd(),
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
);
const typeScriptCli = path.resolve(
  process.cwd(),
  "node_modules",
  "typescript",
  "bin",
  "tsc",
);
const environment = {
  ...process.env,
  COLLAB_NEXT_DIST_DIR: ".next-performance-typecheck",
};

for (const [command, arguments_] of [
  [nextCli, ["typegen"]],
  [typeScriptCli, ["--noEmit"]],
]) {
  const result = spawnSync(process.execPath, [command, ...arguments_], {
    cwd: process.cwd(),
    env: environment,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    break;
  }
}
