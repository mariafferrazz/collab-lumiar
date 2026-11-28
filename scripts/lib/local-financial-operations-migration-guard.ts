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

export const LOCAL_FINANCIAL_OPERATIONS_MIGRATION_ID =
  "0006_collab_financial_operations";
export const LOCAL_FINANCIAL_OPERATIONS_MIGRATION_SHA256 =
  "5d47295a14bf09c7e8851540668ca704a1d3db67183d1f57783f29119202ed3b";
export const LOCAL_FINANCIAL_OPERATIONS_PERSISTENT_TARGET =
  "local-financial-operations-persistent";
export const LOCAL_FINANCIAL_OPERATIONS_REHEARSAL_TARGET =
  "local-financial-operations-rehearsal";
export const LOCAL_FINANCIAL_OPERATIONS_PERSISTENT_MARKER =
  "COLLAB_LOCAL_DEVELOPMENT_DATABASE";
export const LOCAL_FINANCIAL_OPERATIONS_REHEARSAL_MARKER =
  "COLLAB_FINANCIAL_OPERATIONS_REHEARSAL_DATABASE";

export type LocalFinancialOperationsMigrationMode = "persistent" | "rehearsal";

export interface LocalFinancialOperationsBackupEvidence {
  formatVersion: 1;
  project: "collab";
  environment: "local";
  databaseName: "collab_local_admin";
  databaseUser: "collab_local_admin";
  databaseMarker: typeof LOCAL_FINANCIAL_OPERATIONS_PERSISTENT_MARKER;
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
  restoredCatalogSha256: string;
  sourceObjectCount: number;
  restoredObjectCount: number;
  migrationManifestSha256: string;
  migrationId: typeof LOCAL_FINANCIAL_OPERATIONS_MIGRATION_ID;
  migrationSha256: typeof LOCAL_FINANCIAL_OPERATIONS_MIGRATION_SHA256;
  createdAt: string;
  verifiedAt: string;
  restoreVerifiedAt: string;
  rehearsalValidatedAt: string | null;
  rehearsalStatus: "pending" | "passed";
  rehearsalCatalogSha256?: string | null;
  rehearsalObjectCount?: number | null;
}

export class LocalFinancialOperationsMigrationGuardError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "LocalFinancialOperationsMigrationGuardError";
  }
}

function guardError(code: string, message: string, cause?: unknown): never {
  throw new LocalFinancialOperationsMigrationGuardError(
    code,
    message,
    cause === undefined ? undefined : { cause },
  );
}

export function assertLocalFinancialOperationsTarget(options: {
  databaseUrl: string | undefined;
  environment: string | undefined;
  target: string | undefined;
  mode: LocalFinancialOperationsMigrationMode;
}): URL {
  const expected =
    options.mode === "persistent"
      ? {
          environment: "local",
          target: LOCAL_FINANCIAL_OPERATIONS_PERSISTENT_TARGET,
          database: "collab_local_admin",
          user: "collab_local_admin",
          port: "55432",
        }
      : {
          environment: "test",
          target: LOCAL_FINANCIAL_OPERATIONS_REHEARSAL_TARGET,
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
      "Ambiente, alvo ou conexão de operações financeiras recusados.",
    );
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(options.databaseUrl);
  } catch {
    guardError(
      "TARGET_REJECTED",
      "Conexão local de operações financeiras inválida.",
    );
  }
  if (
    !new Set(["postgres:", "postgresql:"]).has(parsedUrl.protocol) ||
    !LOOPBACK_HOSTS.has(parsedUrl.hostname.toLowerCase()) ||
    !parsedUrl.port ||
    !parsedUrl.password ||
    decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, "")) !==
      expected.database ||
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

export function localFinancialOperationsDatabaseFingerprint(identity: {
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

export function requiredLocalFinancialOperationsApproval(
  mode: LocalFinancialOperationsMigrationMode,
): string {
  const operation =
    mode === "persistent"
      ? "APPLY_COLLAB_LOCAL_FINANCIAL_OPERATIONS"
      : "REHEARSE_COLLAB_LOCAL_FINANCIAL_OPERATIONS";
  return `${operation}:${LOCAL_FINANCIAL_OPERATIONS_MIGRATION_SHA256}`;
}

export function assertLocalFinancialOperationsApproval(
  mode: LocalFinancialOperationsMigrationMode,
  supplied: string | undefined,
): void {
  if (supplied !== requiredLocalFinancialOperationsApproval(mode)) {
    guardError(
      "AUTHORIZATION_REJECTED",
      "Autorização técnica ausente ou incompatível com a migration de operações financeiras.",
    );
  }
}

function parseTimestamp(value: string | null, label: string): number {
  if (!value) guardError("BACKUP_EVIDENCE_REJECTED", `Data ausente: ${label}.`);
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

export async function verifyLocalFinancialOperationsBackupEvidence(options: {
  evidencePath: string | undefined;
  projectRoot: string;
  migrations: Pick<VerifiedMigration, "id" | "sha256">[];
  requirePassedRehearsal: boolean;
  now?: Date;
}): Promise<LocalFinancialOperationsBackupEvidence> {
  if (!options.evidencePath) {
    guardError("BACKUP_EVIDENCE_REJECTED", "Evidência local ausente.");
  }
  const evidencePath = assertBackupStorageLocation(
    options.evidencePath,
    options.projectRoot,
  );
  let evidence: LocalFinancialOperationsBackupEvidence;
  try {
    const canonicalPath = await realpath(evidencePath);
    assertBackupStorageLocation(canonicalPath, options.projectRoot);
    evidence = JSON.parse(
      await readFile(canonicalPath, "utf8"),
    ) as LocalFinancialOperationsBackupEvidence;
  } catch (error) {
    if (error instanceof LocalFinancialOperationsMigrationGuardError)
      throw error;
    guardError("BACKUP_EVIDENCE_REJECTED", "Evidência local inválida.", error);
  }
  const digests = [
    evidence.sourceFingerprintSha256,
    evidence.backupSha256,
    evidence.pgRestoreListSha256,
    evidence.sourceCatalogSha256,
    evidence.sourcePostCatalogSha256,
    evidence.restoredCatalogSha256,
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
    evidence.databaseMarker !== LOCAL_FINANCIAL_OPERATIONS_PERSISTENT_MARKER ||
    evidence.postgresMajor !== 18 ||
    evidence.sourceVolume !== "collab-local-admin-reconciled-data" ||
    evidence.migrationId !== LOCAL_FINANCIAL_OPERATIONS_MIGRATION_ID ||
    evidence.migrationSha256 !== LOCAL_FINANCIAL_OPERATIONS_MIGRATION_SHA256 ||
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
        "Backup não passou pela verificação de integridade.",
      );
    }
  } catch (error) {
    if (error instanceof LocalFinancialOperationsMigrationGuardError)
      throw error;
    guardError(
      "BACKUP_EVIDENCE_REJECTED",
      "Backup ausente ou inacessível.",
      error,
    );
  }
  return evidence;
}
