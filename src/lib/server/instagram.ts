import "server-only";

import { createHash } from "node:crypto";
import { io } from "next/cache";

import { getOptionalServerEnvironmentVariable } from "@/lib/server/env";
import {
  instagramApiVersion,
  instagramGraph,
  readInstagramCredentials,
} from "@/lib/server/instagram-credentials";
import type {
  InstagramFeedResult,
  InstagramMediaType,
  InstagramPost,
} from "@/types/instagram";

const FEED_CACHE_MS = 10 * 60 * 1000;
const FEED_RETRY_MS = 60 * 1000;
const MAX_POSTS = 6;
const MEDIA_FIELDS = [
  "id",
  "media_type",
  "media_url",
  "thumbnail_url",
  "permalink",
  "caption",
  "timestamp",
].join(",");

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return typeof value === "object" && value !== null
    ? (value as UnknownRecord)
    : null;
}

function readString(record: UnknownRecord, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value : null;
}

function readNumber(record: UnknownRecord, key: string): number | null {
  const value = record[key];
  return typeof value === "number" ? value : null;
}

function parseMediaType(value: string | null): InstagramMediaType | null {
  if (value === "IMAGE" || value === "VIDEO" || value === "CAROUSEL_ALBUM") {
    return value;
  }

  return null;
}

function parsePost(value: unknown): InstagramPost | null {
  const record = asRecord(value);

  if (!record) {
    return null;
  }

  const id = readString(record, "id");
  const mediaType = parseMediaType(readString(record, "media_type"));
  const mediaUrl = readString(record, "media_url");
  const thumbnailUrl = readString(record, "thumbnail_url");
  const permalink = readString(record, "permalink");
  const caption = readString(record, "caption");
  const timestamp = readString(record, "timestamp");
  const imageUrl = mediaType === "VIDEO" ? thumbnailUrl : mediaUrl;

  if (!id || !mediaType || !imageUrl || !permalink || !timestamp) {
    return null;
  }

  const publishedAt = new Date(timestamp);

  if (Number.isNaN(publishedAt.getTime())) {
    return null;
  }

  return {
    id,
    mediaType,
    imageUrl,
    permalink,
    caption,
    publishedAt: publishedAt.toISOString(),
  };
}

function hasExpiredToken(payload: unknown, status: number): boolean {
  if (status === 401) {
    return true;
  }

  const payloadRecord = asRecord(payload);
  const errorRecord = payloadRecord ? asRecord(payloadRecord.error) : null;

  if (!errorRecord) {
    return false;
  }

  const code = readNumber(errorRecord, "code");
  const subcode = readNumber(errorRecord, "error_subcode");

  return code === 102 || code === 190 || subcode === 463 || subcode === 467;
}

async function fetchInstagramFeed(
  userId: string,
  accessToken: string,
): Promise<InstagramFeedResult> {
  const url = new URL(
    `${instagramGraph}/${instagramApiVersion}/${userId}/media`,
  );
  url.searchParams.set("fields", MEDIA_FIELDS);
  url.searchParams.set("limit", String(MAX_POSTS));

  try {
    const response = await fetch(url, {
      cache: "no-store",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });

    let payload: unknown = null;

    try {
      payload = await response.json();
    } catch {
      return { status: "error", posts: [] };
    }

    if (!response.ok) {
      return hasExpiredToken(payload, response.status)
        ? { status: "token-expired", posts: [] }
        : { status: "error", posts: [] };
    }

    const payloadRecord = asRecord(payload);
    const data = payloadRecord?.data;

    if (!Array.isArray(data)) return { status: "error", posts: [] };
    if (data.length === 0) {
      return { status: "empty", posts: [] };
    }

    const posts = data
      .map(parsePost)
      .filter((post): post is InstagramPost => post !== null)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .slice(0, MAX_POSTS);

    return posts.length > 0
      ? { status: "ready", posts }
      : { status: "empty", posts: [] };
  } catch {
    return { status: "error", posts: [] };
  }
}

let cachedFeed:
  | {
      key: string;
      expiresAt: number;
      result: Promise<InstagramFeedResult>;
    }
  | undefined;

export async function getCachedInstagramFeed(
  userId: string,
  accessToken: string,
  limit = MAX_POSTS,
): Promise<InstagramFeedResult> {
  if (!/^\d+$/u.test(userId)) return { status: "error", posts: [] };
  const key = createHash("sha256")
    .update(`${userId}:${accessToken}`)
    .digest("hex");
  if (
    !cachedFeed ||
    cachedFeed.key !== key ||
    cachedFeed.expiresAt <= Date.now()
  ) {
    const entry = {
      key,
      expiresAt: Infinity,
      result: fetchInstagramFeed(userId, accessToken),
    };
    cachedFeed = entry;
    void entry.result.then((feed) => {
      const duration = feed.status === "error" ? FEED_RETRY_MS : FEED_CACHE_MS;
      entry.expiresAt = Date.now() + duration;
    });
  }
  const feed = await cachedFeed.result;
  const safeLimit = Number.isFinite(limit)
    ? Math.min(Math.max(Math.floor(limit), 1), MAX_POSTS)
    : MAX_POSTS;
  return feed.status === "ready"
    ? { status: "ready", posts: feed.posts.slice(0, safeLimit) }
    : feed;
}

export async function getLatestInstagramPosts(
  limit = MAX_POSTS,
): Promise<InstagramFeedResult> {
  await io();
  const file = getOptionalServerEnvironmentVariable(
    "INSTAGRAM_CREDENTIALS_FILE",
  );
  if (file) {
    try {
      const credentials = await readInstagramCredentials(file);
      if (credentials.expiresAt <= Date.now())
        return { status: "token-expired", posts: [] };
      return getCachedInstagramFeed(
        credentials.userId,
        credentials.accessToken,
        limit,
      );
    } catch {
      return { status: "error", posts: [] };
    }
  }
  const userId = getOptionalServerEnvironmentVariable("INSTAGRAM_USER_ID");
  const token = getOptionalServerEnvironmentVariable("INSTAGRAM_ACCESS_TOKEN");
  return userId && token
    ? getCachedInstagramFeed(userId, token, limit)
    : { status: "unconfigured", posts: [] };
}
