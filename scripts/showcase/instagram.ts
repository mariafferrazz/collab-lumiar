import "server-only";

import type { InstagramFeedResult } from "@/types/instagram";

export async function getLatestInstagramPosts(
  _limit?: number,
): Promise<InstagramFeedResult> {
  return { status: "unconfigured", posts: [] };
}
