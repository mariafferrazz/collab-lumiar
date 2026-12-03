import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("valida autorização, renovação e feed do Instagram com API simulada", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--test",
      "tests/instagram-integration-worker.ts",
    ],
    { encoding: "utf8", timeout: 20_000 },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
