import type { MetadataRoute } from "next";
import { connection } from "next/server";

import { isPublicProduction, siteRobots } from "@/lib/seo/site";

export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  return siteRobots(isPublicProduction());
}
