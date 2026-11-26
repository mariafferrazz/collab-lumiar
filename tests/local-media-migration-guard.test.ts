import assert from "node:assert/strict";
import test from "node:test";

import {
  assertLocalMediaApproval,
  assertLocalMediaTarget,
  LOCAL_MEDIA_MIGRATION_SHA256,
  requiredLocalMediaApproval,
} from "../scripts/lib/local-media-migration-guard";

test("runner de mídia separa destino persistente e ensaio descartável", () => {
  const persistent = assertLocalMediaTarget({
    mode: "persistent",
    environment: "local",
    target: "local-media-persistent",
    databaseUrl:
      "postgresql://collab_local_admin:placeholder@127.0.0.1:55432/collab_local_admin",
  });
  const rehearsal = assertLocalMediaTarget({
    mode: "rehearsal",
    environment: "test",
    target: "local-media-rehearsal",
    databaseUrl:
      "postgresql://collab_restore_runner:placeholder@127.0.0.1:65432/collab_restore_validation",
  });
  assert.equal(persistent.port, "55432");
  assert.equal(rehearsal.pathname, "/collab_restore_validation");
  assert.throws(() =>
    assertLocalMediaTarget({
      mode: "persistent",
      environment: "local",
      target: "local-media-persistent",
      databaseUrl:
        "postgresql://collab_local_admin:placeholder@postgres.railway.internal:5432/collab_local_admin",
    }),
  );
  assert.throws(() =>
    assertLocalMediaTarget({
      mode: "persistent",
      environment: "test",
      target: "local-media-rehearsal",
      databaseUrl:
        "postgresql://collab_restore_runner:placeholder@127.0.0.1:65432/collab_restore_validation",
    }),
  );
});

test("autorização técnica distingue ensaio de aplicação persistente", () => {
  assert.equal(
    requiredLocalMediaApproval("rehearsal"),
    `REHEARSE_COLLAB_LOCAL_MEDIA:${LOCAL_MEDIA_MIGRATION_SHA256}`,
  );
  assert.equal(
    requiredLocalMediaApproval("persistent"),
    `APPLY_COLLAB_LOCAL_MEDIA:${LOCAL_MEDIA_MIGRATION_SHA256}`,
  );
  assert.doesNotThrow(() =>
    assertLocalMediaApproval(
      "rehearsal",
      requiredLocalMediaApproval("rehearsal"),
    ),
  );
  assert.throws(() =>
    assertLocalMediaApproval(
      "persistent",
      requiredLocalMediaApproval("rehearsal"),
    ),
  );
});
