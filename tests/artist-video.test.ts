import assert from "node:assert/strict";
import { test } from "node:test";
import { artistVideoUrl } from "@/lib/media/artist-video";
import { readRange } from "@/lib/media/byte-range";

test("suporta a primeira faixa, avanço e sufixo de vídeo por bytes", () => {
  assert.deepEqual(readRange("bytes=0-1", 100), { start: 0, end: 1 });
  assert.deepEqual(readRange("bytes=97-", 100), { start: 97, end: 99 });
  assert.deepEqual(readRange("bytes=-12", 100), { start: 88, end: 99 });
  assert.deepEqual(readRange("bytes=-400", 100), { start: 0, end: 99 });
  assert.deepEqual(readRange("bytes=98-1000", 100), { start: 98, end: 99 });
});

test("rejeita faixas múltiplas, inválidas e fora do objeto", () => {
  for (const range of [
    "bytes=100-",
    "bytes=70-65",
    "bytes=0-1,5-7",
    "bytes=-0",
    "other=0-1",
    "bytes=900719925474099200-",
  ]) {
    assert.equal(readRange(range, 100), null);
  }
});

test("a URL do artista seleciona a versão e a prévia sem expor o objeto S3", () => {
  assert.equal(
    artistVideoUrl("artista", "versao"),
    "/media/artistas/artista/video/versao",
  );
  assert.equal(
    artistVideoUrl("artista", "versao", true),
    "/media/artistas/artista/video/versao?previa=1",
  );
});
