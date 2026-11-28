import assert from "node:assert/strict";
import test from "node:test";

import {
  assertLocalFinancialOperationsApproval,
  assertLocalFinancialOperationsTarget,
  LOCAL_FINANCIAL_OPERATIONS_MIGRATION_SHA256,
  requiredLocalFinancialOperationsApproval,
} from "../scripts/lib/local-financial-operations-migration-guard";

test("runner financeiro aceita somente o PostgreSQL local persistente exato", () => {
  const target = assertLocalFinancialOperationsTarget({
    databaseUrl:
      "postgresql://collab_local_admin:placeholder@127.0.0.1:55432/collab_local_admin",
    environment: "local",
    target: "local-financial-operations-persistent",
    mode: "persistent",
  });
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.port, "55432");
  assert.throws(() =>
    assertLocalFinancialOperationsTarget({
      databaseUrl:
        "postgresql://collab_local_admin:placeholder@railway.invalid:55432/collab_local_admin",
      environment: "local",
      target: "local-financial-operations-persistent",
      mode: "persistent",
    }),
  );
});

test("autorização da 0006 é específica por modo e checksum", () => {
  assert.equal(
    requiredLocalFinancialOperationsApproval("persistent"),
    `APPLY_COLLAB_LOCAL_FINANCIAL_OPERATIONS:${LOCAL_FINANCIAL_OPERATIONS_MIGRATION_SHA256}`,
  );
  assert.equal(
    requiredLocalFinancialOperationsApproval("rehearsal"),
    `REHEARSE_COLLAB_LOCAL_FINANCIAL_OPERATIONS:${LOCAL_FINANCIAL_OPERATIONS_MIGRATION_SHA256}`,
  );
  assert.doesNotThrow(() =>
    assertLocalFinancialOperationsApproval(
      "persistent",
      requiredLocalFinancialOperationsApproval("persistent"),
    ),
  );
  assert.throws(() =>
    assertLocalFinancialOperationsApproval(
      "persistent",
      requiredLocalFinancialOperationsApproval("rehearsal"),
    ),
  );
});
