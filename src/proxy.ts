import { posix } from "node:path";
import { getSessionCookie } from "better-auth/cookies";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { ELISA_ORIGINALS } from "@/lib/media/elisa-originals";
import { isPrivateSeoPath, isPublicProduction } from "@/lib/seo/site";

const protectedPrefixes = ["/minha-conta", "/admin"];
const originalMediaPaths = new Set<string>(
  Object.values(ELISA_ORIGINALS).map(({ path }) => path),
);

function isProtectedImageSource(url: URL): boolean {
  const source = url.searchParams.get("url");
  if (!source?.startsWith("/")) return false;

  const path = new URL(source, url.origin).pathname;
  const decodedPath = posix.normalize(
    decodeURIComponent(path).replaceAll("\\", "/"),
  );
  return (
    decodedPath.startsWith("/media/") || originalMediaPaths.has(decodedPath)
  );
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/_next/image") {
    try {
      if (!isProtectedImageSource(new URL(request.url))) {
        return NextResponse.next();
      }
    } catch {
      // Invalid image sources are rejected alongside protected URLs.
    }
    return new NextResponse(null, {
      status: 400,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const isProtected = protectedPrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  let response = NextResponse.next();
  if (isProtected && !getSessionCookie(request, { cookiePrefix: "collab" })) {
    const signInURL = new URL("/entrar", request.url);
    signInURL.searchParams.set("next", pathname);
    response = NextResponse.redirect(signInURL);
  }
  if (!isPublicProduction() || isPrivateSeoPath(pathname)) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

export const config = {
  matcher: [
    "/_next/image",
    "/((?!_next/|images/|videos/|brand/|favicon.ico|api/admin/artistas/[^/]+/video(?:/|$)).*)",
  ],
};
