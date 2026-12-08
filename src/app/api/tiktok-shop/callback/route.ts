import { connection } from "next/server";
import { hasAdminRole } from "@/lib/auth/permissions";
import { readSession } from "@/lib/server/auth-session";
import { getTikTokShopAuthorization } from "@/lib/server/tiktok-shop/authorization-runtime";
import {
  isTikTokShopAuthorizationEnabled,
  TIKTOK_SHOP_ADMIN_PATH,
} from "@/lib/server/tiktok-shop/authorization-settings";

function redirectToAdmin(outcome: string) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: `${TIKTOK_SHOP_ADMIN_PATH}?resultado=${outcome}`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export async function GET(request: Request) {
  await connection();
  if (!isTikTokShopAuthorizationEnabled()) return redirectToAdmin("disabled");
  try {
    const admin = await readSession();
    if (!admin || !hasAdminRole(admin.user.role))
      return redirectToAdmin("invalid_state");
    const result = await getTikTokShopAuthorization().callback(
      admin.session.id,
      new URL(request.url).searchParams,
    );
    return redirectToAdmin(result);
  } catch {
    return redirectToAdmin("unavailable");
  }
}
