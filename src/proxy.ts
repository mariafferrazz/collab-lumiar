import { getSessionCookie } from "better-auth/cookies";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { isPrivateSeoPath, isPublicProduction } from "@/lib/seo/site";

const protectedPrefixes = ["/minha-conta", "/admin"];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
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
  matcher: ["/((?!_next/|images/|videos/|brand/|favicon.ico).*)"],
};
