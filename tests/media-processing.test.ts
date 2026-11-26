import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { it } from "node:test";

it("executa a suíte de mídia sob a condição server-only", () => {
  const worker = path.resolve("tests/media-processing-worker.ts");
  const result = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--import", "tsx", "--test", worker],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      env: process.env,
    },
  );

  assert.equal(
    result.status,
    0,
    `A suíte server-only falhou.\n${result.stdout}\n${result.stderr}`,
  );
});
