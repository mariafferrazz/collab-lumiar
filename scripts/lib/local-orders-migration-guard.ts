import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readFile, realpath, stat } from "node:fs/promises";

import {
  assertBackupStorageLocation,
  migrationManifestSha256,
} from "./development-migration-guard";
import type { VerifiedMigration } from "./migration-executor";

const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const CUSTOM_DUMP_MAGIC = Buffer.from("PGDMP", "ascii");
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_BACKUP_AGE_MS = 24 * 60 * 60 * 1000;

export const LOCAL_ORDERS_MIGRATION_ID = "0004_collab_orders";
export const LOCAL_ORDERS_MIGRATION_SHA256 =
  "564f128fafc3776f986ee4fac25a6fc9088280e04c63186a21c42e906fac00ef";
export const LOCAL_ORDERS_PERSISTENT_TARGET = "local-orders-persistent";
export const LOCAL_ORDERS_REHEARSAL_TARGET = "local-orders-rehearsal";
export const LOCAL_ORDERS_PERSISTENT_MARKER =
  "COLLAB_LOCAL_DEVELOPMENT_DATABASE";
export const LOCAL_ORDERS_REHEARSAL_MARKER = "COLLAB_ORDERS_REHEARSAL_DATABASE";

export type LocalOrdersMigrationMode = "persistent" | "rehearsal";

export interface LocalOrdersBackupEvidence {
  formatVersion: 1;
  project: "collab";
  environment: "local";
  databaseName: "collab_local_admin";
  databaseUser: "collab_local_admin";
  databaseMarker: typeof LOCAL_ORDERS_PERSISTENT_MARKER;
  postgresMajor: 18;
  serverVersion: string;
  sourceVolume: "collab-local-admin-reconciled-data";
  sourceFingerprintSha256: string;
  backupPath: string;
  backupSha256: string;
  backupSizeBytes: number;
  pgRestoreListSha256: string;
  sourceCatalogSha256: string;
  sourcePostCatalogSha256: string;
  restoredCatalogSha256: string | null;
  sourceObjectCount: number;
  restoredObjectCount: number | null;
  migrationManifestSha256: string;
  migrationId: typeof LOCAL_ORDERS_MIGRATION_ID;
  migrationSha256: typeof LOCAL_ORDERS_MIGRATION_SHA256;
  createdAt: string;
  verifiedAt: string;
  restoreVerifiedAt: string | null;
  rehearsalValidatedAt: string | null;
  rehearsalStatus: "pending" | "passed";
  rehearsalCatalogSha256?: string | null;
  rehearsalObjectCount?: number | null;
}

export class LocalOrdersMigrationGuardError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "LocalOrdersMigrationGuardError";
  }
}

function guardError(code: string, message: string, cause?: unknown): never {
  throw new LocalOrdersMigrationGuardError(
    code,
    message,
    cause === undefined ? undefined : { cause },
  );
}

function databaseNameFromUrl(url: URL): string {
  return decodeURIComponent(url.pathname.replace(/^\/+/, ""));
}

export function assertLocalOrdersTarget(options: {
  databaseUrl: string | undefined;
  environment: string | undefined;
  target: string | undefined;
  mode: LocalOrdersMigrationMode;
}): URL {
  const expected =
    options.mode === "persistent"
      ? {
          environment: "local",
          target: LOCAL_ORDERS_PERSISTENT_TARGET,
          database: "collab_local_admin",
          user: "collab_local_admin",
          port: "55432",
        }
      : {
          environment: "test",
          target: LOCAL_ORDERS_REHEARSAL_TARGET,
          database: "collab_restore_validation",
          user: "collab_restore_runner",
          port: null,
        };

  if (
    options.environment !== expected.environment ||
    options.target !== expected.target ||
    !options.databaseUrl
  ) {
    guardError(
      "TARGET_REJECTED",
      "Ambiente, alvo ou conexão da migration local de pedidos foram recusados.",
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(options.databaseUrl);
  } catch {
    guardError("TARGET_REJECTED", "Conexão local de pedidos inválida.");
  }

  if (
    !new Set(["postgres:", "postgresql:"]).has(parsedUrl.protocol) ||
    !LOOPBACK_HOSTS.has(parsedUrl.hostname.toLowerCase()) ||
    !parsedUrl.port ||
    !parsedUrl.password ||
    databaseNameFromUrl(parsedUrl) !== expected.database ||
    decodeURIComponent(parsedUrl.username) !== expected.user ||
    (expected.port !== null && parsedUrl.port !== expected.port)
  ) {
    guardError(
      "TARGET_REJECTED",
      "Somente o PostgreSQL local explicitamente autorizado é aceito.",
    );
  }

  return parsedUrl;
}

export function localOrdersDatabaseFingerprint(identity: {
  systemIdentifier: string;
  databaseName: string;
  databaseUser: string;
  serverVersionNumber: number;
}): string {
  return createHash("sha256")
    .update(
      [
        identity.systemIdentifier,
        identity.databaseName,
        identity.databaseUser,
        String(identity.serverVersionNumber),
      ].join("\n"),
      "utf8",
    )
    .digest("hex");
}

export function requiredLocalOrdersApproval(
  mode: LocalOrdersMigrationMode,
): string {
  return `${
    mode === "persistent"
      ? "APPLY_COLLAB_LOCAL_ORDERS"
      : "REHEARSE_COLLAB_LOCAL_ORDERS"
  }:${LOCAL_ORDERS_MIGRATION_SHA256}`;
}

export function assertLocalOrdersApproval(
  mode: LocalOrdersMigrationMode,
  supplied: string | undefined,
): void {
  if (supplied !== requiredLocalOrdersApproval(mode)) {
    guardError(
      "AUTHORIZATION_REJECTED",
      "Autorização técnica ausente ou incompatível com a migration de pedidos.",
    );
  }
}

function parseTimestamp(value: string | null, label: string): number {
  if (!value) {
    guardError("BACKUP_EVIDENCE_REJECTED", `Data ausente: ${label}.`);
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    guardError("BACKUP_EVIDENCE_REJECTED", `Data inválida: ${label}.`);
  }
  return timestamp;
}

async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export async function verifyLocalOrdersBackupEvidence(options: {
  evidencePath: string | undefined;
  projectRoot: string;
  migrations: Pick<VerifiedMigration, "id" | "sha256">[];
  requirePassedRehearsal: boolean;
  now?: Date;
}): Promise<LocalOrdersBackupEvidence> {
  if (!options.evidencePath) {
    guardError("BACKUP_EVIDENCE_REJECTED", "Evidência local ausente.");
  }

  const evidencePath = assertBackupStorageLocation(
    options.evidencePath,
    options.projectRoot,
  );
  let evidence: LocalOrdersBackupEvidence;
  try {
    const canonicalPath = await realpath(evidencePath);
    assertBackupStorageLocation(canonicalPath, options.projectRoot);
    evidence = JSON.parse(
      await readFile(canonicalPath, "utf8"),
    ) as LocalOrdersBackupEvidence;
  } catch (error) {
    if (error instanceof LocalOrdersMigrationGuardError) throw error;
    guardError(
      "BACKUP_EVIDENCE_REJECTED",
      "Evidência local ausente ou inválida.",
      error,
    );
  }

  const digests = [
    evidence.sourceFingerprintSha256,
    evidence.backupSha256,
    evidence.pgRestoreListSha256,
    evidence.sourceCatalogSha256,
    evidence.sourcePostCatalogSha256,
    evidence.restoredCatalogSha256 ?? "",
    evidence.migrationManifestSha256,
    evidence.migrationSha256,
  ];
  if (evidence.rehearsalStatus === "passed") {
    digests.push(evidence.rehearsalCatalogSha256 ?? "");
  }
  if (
    evidence.formatVersion !== 1 ||
    evidence.project !== "collab" ||
    evidence.environment !== "local" ||
    evidence.databaseName !== "collab_local_admin" ||
    evidence.databaseUser !== "collab_local_admin" ||
    evidence.databaseMarker !== LOCAL_ORDERS_PERSISTENT_MARKER ||
    evidence.postgresMajor !== 18 ||
    evidence.sourceVolume !== "collab-local-admin-reconciled-data" ||
    evidence.migrationId !== LOCAL_ORDERS_MIGRATION_ID ||
    evidence.migrationSha256 !== LOCAL_ORDERS_MIGRATION_SHA256 ||
    evidence.migrationManifestSha256 !==
      migrationManifestSha256(options.migrations) ||
    digests.some((digest) => !SHA256_PATTERN.test(digest)) ||
    evidence.sourceCatalogSha256 !== evidence.sourcePostCatalogSha256 ||
    evidence.sourceCatalogSha256 !== evidence.restoredCatalogSha256 ||
    evidence.sourceObjectCount !== evidence.restoredObjectCount ||
    !Number.isSafeInteger(evidence.sourceObjectCount) ||
    evidence.sourceObjectCount <= 0 ||
    (evidence.rehearsalStatus === "passed" &&
      (!Number.isSafeInteger(evidence.rehearsalObjectCount) ||
        (evidence.rehearsalObjectCount ?? 0) <= evidence.sourceObjectCount)) ||
    !Number.isSafeInteger(evidence.backupSizeBytes) ||
    evidence.backupSizeBytes <= CUSTOM_DUMP_MAGIC.length ||
    (options.requirePassedRehearsal && evidence.rehearsalStatus !== "passed")
  ) {
    guardError(
      "BACKUP_EVIDENCE_REJECTED",
      "Evidência não corresponde ao banco, restauração ou migration autorizados.",
    );
  }

  const createdAt = parseTimestamp(evidence.createdAt, "createdAt");
  const verifiedAt = parseTimestamp(evidence.verifiedAt, "verifiedAt");
  const restoreAt = parseTimestamp(
    evidence.restoreVerifiedAt,
    "restoreVerifiedAt",
  );
  const rehearsalAt =
    evidence.rehearsalStatus === "passed"
      ? parseTimestamp(evidence.rehearsalValidatedAt, "rehearsalValidatedAt")
      : restoreAt;
  const now = (options.now ?? new Date()).getTime();
  if (
    createdAt > verifiedAt ||
    verifiedAt > restoreAt ||
    restoreAt > rehearsalAt ||
    rehearsalAt > now + 5 * 60 * 1000 ||
    now - createdAt > MAX_BACKUP_AGE_MS
  ) {
    guardError(
      "BACKUP_EVIDENCE_REJECTED",
      "Backup expirado ou sequência temporal inválida.",
    );
  }

  const backupPath = assertBackupStorageLocation(
    evidence.backupPath,
    options.projectRoot,
  );
  try {
    const canonicalBackup = await realpath(backupPath);
    assertBackupStorageLocation(canonicalBackup, options.projectRoot);
    const backupStats = await stat(canonicalBackup);
    const handle = await open(canonicalBackup, "r");
    const magic = Buffer.alloc(CUSTOM_DUMP_MAGIC.length);
    try {
      await handle.read(magic, 0, magic.length, 0);
    } finally {
      await handle.close();
    }
    if (
      !backupStats.isFile() ||
      backupStats.size !== evidence.backupSizeBytes ||
      !magic.equals(CUSTOM_DUMP_MAGIC) ||
      (await sha256File(canonicalBackup)) !== evidence.backupSha256
    ) {
      guardError(
        "BACKUP_EVIDENCE_REJECTED",
        "Backup local não passou pela verificação de integridade.",
      );
    }
  } catch (error) {
    if (error instanceof LocalOrdersMigrationGuardError) throw error;
    guardError(
      "BACKUP_EVIDENCE_REJECTED",
      "Backup local ausente ou inacessível.",
      error,
    );
  }

  return evidence;
}
