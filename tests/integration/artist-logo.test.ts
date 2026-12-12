import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import sharp from "sharp";

import { executeVerifiedMigrations } from "../../scripts/lib/migration-executor";
import { loadVerifiedMigrations } from "../../scripts/lib/migration-manifest.mjs";
import * as schema from "../../src/db/schema";
import { searchPersistedActiveArtists } from "../../src/lib/catalog/public-catalog-repository";
import {
  type ELISA_ORIGINALS,
  ELISA_QUADROS_ID,
  elisaOriginalUrl,
} from "../../src/lib/media/elisa-originals";
import type { MediaTarget } from "../../src/lib/media/types";
import { validateAndProcessMedia } from "../../src/lib/server/media/processing";

test("logo opcional persiste, substitui, remove e respeita a privacidade do artista", {
  skip: !process.env.COLLAB_ARTIST_LOGO_FIXTURE_URL,
}, async (t) => {
  const url = new URL(process.env.COLLAB_ARTIST_LOGO_FIXTURE_URL ?? "");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/collab_artist_logo_fixture");
  assert.equal(url.username, "collab_artist_logo_fixture");
  const sql = postgres(url.href, { prepare: false, onnotice() {} });
  t.after(() => sql.end({ timeout: 5 }));
  const [identity] = await sql`
    SELECT shobj_description(oid, 'pg_database') AS marker
    FROM pg_database WHERE datname = current_database()
  `;
  assert.equal(identity?.marker, "COLLAB_ARTIST_LOGO_DISPOSABLE");
  const migrations = await loadVerifiedMigrations("drizzle");
  const apply = (entries: typeof migrations) =>
    sql.begin((tx) =>
      executeVerifiedMigrations(tx, entries, {
        raise(code, message) {
          throw new Error(`${code}: ${message}`);
        },
      }),
    );
  assert.equal((await apply(migrations.slice(0, -1))).applied.length, 24);

  const actor = randomUUID();
  const artist = randomUUID();
  await sql`INSERT INTO "user" (id, name, email, role)
    VALUES (${actor}, 'ADMIN de teste', 'artist-logo@example.invalid', 'ADMIN')`;
  await sql`INSERT INTO artists (id, artistic_name, biography)
    VALUES (${artist}, 'Artista com logo', 'Perfil sintético'), (${ELISA_QUADROS_ID}, 'Elisa teste', 'Perfil sintético')`;

  process.env.DATABASE_URL = url.href;
  process.env.CATALOG_DATA_SOURCE = "demo";
  const objects = new Map<string, Uint8Array>();
  const checksum = (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  t.mock.module("@/lib/server/media/storage", {
    namedExports: {
      putPrivateMediaObject: async ({
        key,
        bytes,
      }: {
        key: string;
        bytes: Uint8Array;
      }) => {
        objects.set(key, bytes);
      },
      removePrivateMediaObject: async (key: string) => objects.delete(key),
      getVerifiedPrivateMediaBytes: async (key: string, sha: string) => {
        const bytes = objects.get(key);
        assert.ok(bytes);
        assert.equal(checksum(bytes), sha);
        return bytes;
      },
    },
  });
  const { database } = await import("@/lib/server/database");
  t.after(() => database.$client.end({ timeout: 5 }));
  const { listAdminArtistMedia, readMediaVariant, unlinkMediaAsset } =
    await import("@/lib/server/media/repository");
  const { persistProcessedMedia } = await import("@/lib/server/media/service");

  const bytes = await sharp({
    create: { width: 200, height: 200, channels: 4, background: "#a12c3380" },
  })
    .png()
    .toBuffer();
  async function upload(
    role: Extract<MediaTarget, { type: "artist" }>["role"],
    key = randomUUID(),
  ) {
    const target = { type: "artist", id: artist, role } as const;
    const processed = await validateAndProcessMedia({
      bytes,
      fileName: "image.png",
      declaredContentType: "image/png",
      target,
    });
    return persistProcessedMedia({
      actorUserId: actor,
      target,
      idempotencyKey: key,
      altText: "Imagem sintética",
      isPrimary: false,
      processed,
    });
  }
  const profile = await upload("profile");
  const presentation = await upload("presentation");
  assert.equal((await listAdminArtistMedia(artist)).logoReady, false);
  const objectCount = objects.size;
  await assert.rejects(upload("logo"), { code: "ARTIST_LOGO_SCHEMA_PENDING" });
  assert.equal(objects.size, objectCount);

  assert.deepEqual((await apply(migrations)).applied, [
    "0024_collab_artist_logo",
  ]);
  assert.deepEqual((await apply(migrations)).applied, []);
  assert.equal((await listAdminArtistMedia(artist)).logoReady, true);
  const requestKey = randomUUID();
  const first = await upload("logo", requestKey);
  assert.deepEqual(await upload("logo", requestKey), first);
  const logo = await upload("logo");
  const record = (await listAdminArtistMedia(artist)).items;
  assert.deepEqual(
    record.map(({ role, assetId }) => [role, assetId]),
    [
      ["profile", profile.id],
      ["presentation", presentation.id],
      ["logo", logo.id],
    ],
  );
  assert.equal(
    await readMediaVariant({
      assetId: first.id,
      kind: "artist_logo",
      access: "public",
    }),
    null,
  );
  assert.equal(
    await readMediaVariant({
      assetId: logo.id,
      kind: "admin_thumbnail",
      access: "public",
    }),
    null,
  );

  const store = drizzle({ client: sql, schema });
  const listing = async () =>
    (
      await searchPersistedActiveArtists(store, {
        page: 1,
        pageSize: 5,
        query: "Artista com logo",
      })
    ).rows[0];
  assert.equal(
    (await listing())?.image.src,
    `/media/public/${profile.id}/artist_profile`,
  );
  assert.equal(
    (await listing())?.brandLogo?.src,
    `/media/public/${logo.id}/artist_logo`,
  );
  const { GET: publicImage } = await import(
    "@/app/media/public/[assetId]/[variant]/route"
  );
  const logoUrl = `https://example.invalid/media/public/${logo.id}/artist_logo`;
  const delivery = () =>
    publicImage(new Request(logoUrl), {
      params: Promise.resolve({ assetId: logo.id, variant: "artist_logo" }),
    });
  const active = await delivery();
  assert.equal(active.status, 200);
  assert.equal(
    (await sharp(Buffer.from(await active.arrayBuffer())).metadata()).hasAlpha,
    true,
  );

  await sql`UPDATE artists SET is_active = false WHERE id = ${artist}`;
  assert.equal(await listing(), undefined);
  assert.equal((await delivery()).status, 404);
  assert.ok(
    await readMediaVariant({
      assetId: logo.id,
      kind: "admin_thumbnail",
      access: "admin",
    }),
  );
  await sql`UPDATE artists SET is_active = true WHERE id = ${artist}`;
  await unlinkMediaAsset(logo.id);
  assert.equal((await listing())?.brandLogo, undefined);
  assert.equal(
    (await listing())?.image.src,
    `/media/public/${profile.id}/artist_profile`,
  );
  assert.equal((await delivery()).status, 404);

  t.mock.module("@/lib/server/catalog", {
    namedExports: { persistedDatabase: async () => store },
  });
  const { GET: originalElisa } = await import(
    "@/app/media/elisa-originais/[asset]/route"
  );
  const original = (asset: keyof typeof ELISA_ORIGINALS, range?: string) =>
    originalElisa(
      new Request(`https://example.invalid${elisaOriginalUrl(asset)}`, {
        headers: range ? { range } : undefined,
      }),
      { params: Promise.resolve({ asset }) },
    );
  const hashes = {
    photo: "d3e14a3acc2260574913e86e5f5e77d1f5f2b9b6c389c94cad9c30b11457e504",
    logo: "9f56669da401b364d001949730e45489c4afe7aed38cb57ab443c2fb3567038e",
    video: "498f74a16d86ef9e3380ba6d9ab4b17c9ff712820f1762c88541b49cc3e6e35e",
    poster: "ae24811fc1eaebb27a611110b5fc6cf127f3fa0c7f870b184277dcc144cb2be6",
  };
  for (const [asset, hash] of Object.entries(hashes)) {
    const image = await original(asset as keyof typeof hashes);
    assert.equal(image.status, 200);
    assert.equal(checksum(new Uint8Array(await image.arrayBuffer())), hash);
  }
  const range = await original("video", "bytes=0-31");
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 32);
  assert.equal((await original("video", "bytes=20000000-")).status, 416);
  await sql`UPDATE artists SET is_active = false WHERE id = ${ELISA_QUADROS_ID}`;
  assert.equal((await original("photo")).status, 404);
  assert.equal((await original("video", "bytes=0-31")).status, 404);
});
