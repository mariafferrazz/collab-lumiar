import assert from "node:assert/strict";
import test from "node:test";

import {
  assertLocalOrdersApproval,
  assertLocalOrdersTarget,
  LOCAL_ORDERS_MIGRATION_SHA256,
  requiredLocalOrdersApproval,
} from "../scripts/lib/local-orders-migration-guard";

test("runner de pedidos separa destino persistente e ensaio descartável", () => {
  const persistent = assertLocalOrdersTarget({
    mode: "persistent",
    environment: "local",
    target: "local-orders-persistent",
    databaseUrl:
      "postgresql://collab_local_admin:placeholder@127.0.0.1:55432/collab_local_admin",
  });
  const rehearsal = assertLocalOrdersTarget({
    mode: "rehearsal",
    environment: "test",
    target: "local-orders-rehearsal",
    databaseUrl:
      "postgresql://collab_restore_runner:placeholder@127.0.0.1:65432/collab_restore_validation",
  });
  assert.equal(persistent.port, "55432");
  assert.equal(rehearsal.pathname, "/collab_restore_validation");
  assert.throws(() =>
    assertLocalOrdersTarget({
      mode: "persistent",
      environment: "local",
      target: "local-orders-persistent",
      databaseUrl:
        "postgresql://collab_local_admin:placeholder@postgres.railway.internal:5432/collab_local_admin",
    }),
  );
  assert.throws(() =>
    assertLocalOrdersTarget({
      mode: "persistent",
      environment: "test",
      target: "local-orders-rehearsal",
      databaseUrl:
        "postgresql://collab_restore_runner:placeholder@127.0.0.1:65432/collab_restore_validation",
    }),
  );
});

test("autorização de pedidos distingue ensaio de aplicação persistente", () => {
  assert.equal(
    requiredLocalOrdersApproval("rehearsal"),
    `REHEARSE_COLLAB_LOCAL_ORDERS:${LOCAL_ORDERS_MIGRATION_SHA256}`,
  );
  assert.equal(
    requiredLocalOrdersApproval("persistent"),
    `APPLY_COLLAB_LOCAL_ORDERS:${LOCAL_ORDERS_MIGRATION_SHA256}`,
  );
  assert.doesNotThrow(() =>
    assertLocalOrdersApproval(
      "rehearsal",
      requiredLocalOrdersApproval("rehearsal"),
    ),
  );
  assert.throws(() =>
    assertLocalOrdersApproval(
      "persistent",
      requiredLocalOrdersApproval("rehearsal"),
    ),
  );
});
