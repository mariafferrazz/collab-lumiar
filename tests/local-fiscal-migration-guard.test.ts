import assert from "node:assert/strict";
import test from "node:test";

import {
  assertLocalFiscalApproval,
  assertLocalFiscalTarget,
  LOCAL_FISCAL_MIGRATION_SHA256,
  requiredLocalFiscalApproval,
} from "../scripts/lib/local-fiscal-migration-guard";

test("runner fiscal aceita somente o PostgreSQL local persistente exato", () => {
  const target = assertLocalFiscalTarget({
    databaseUrl:
      "postgresql://collab_local_admin:placeholder@127.0.0.1:55432/collab_local_admin",
    environment: "local",
    target: "local-fiscal-persistent",
    mode: "persistent",
  });
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.port, "55432");
  assert.throws(() =>
    assertLocalFiscalTarget({
      databaseUrl:
        "postgresql://collab_local_admin:placeholder@railway.invalid:55432/collab_local_admin",
      environment: "local",
      target: "local-fiscal-persistent",
      mode: "persistent",
    }),
  );
});

test("autorização da 0007 é específica por modo e checksum", () => {
  assert.equal(
    requiredLocalFiscalApproval("persistent"),
    `APPLY_COLLAB_LOCAL_FISCAL:${LOCAL_FISCAL_MIGRATION_SHA256}`,
  );
  assert.equal(
    requiredLocalFiscalApproval("rehearsal"),
    `REHEARSE_COLLAB_LOCAL_FISCAL:${LOCAL_FISCAL_MIGRATION_SHA256}`,
  );
  assert.doesNotThrow(() =>
    assertLocalFiscalApproval(
      "persistent",
      requiredLocalFiscalApproval("persistent"),
    ),
  );
  assert.throws(() =>
    assertLocalFiscalApproval(
      "persistent",
      requiredLocalFiscalApproval("rehearsal"),
    ),
  );
});
