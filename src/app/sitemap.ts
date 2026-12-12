import type { MetadataRoute } from "next";
import { connection } from "next/server";

import { listPersistedSitemapPaths } from "@/lib/catalog/public-catalog-repository";
import {
  isPublicProduction,
  publicSitemapPaths,
  siteUrl,
} from "@/lib/seo/site";
import { persistedDatabase } from "@/lib/server/catalog";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  if (!isPublicProduction()) return [];
  const paths = await listPersistedSitemapPaths(await persistedDatabase());
  return [...publicSitemapPaths, ...paths].map((path) => ({
    url: siteUrl(path),
  }));
}
