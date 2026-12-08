import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("valida o cliente TikTok Shop server-only com API simulada", () => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--test",
      "tests/tiktok-shop-client-worker.ts",
    ],
    { encoding: "utf8", env, timeout: 30_000 },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
