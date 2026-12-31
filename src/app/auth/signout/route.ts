import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { PASSKEY_SESSION_COOKIE } from "@/lib/security/passkey-session";
import { safeNextPath } from "@/lib/safe-redirect";
import { createClient } from "@/lib/supabase/server";
import { siteRedirectUrl } from "@/lib/site-redirect";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  // The passkey marker belongs to the session that just ended.
  (await cookies()).delete(PASSKEY_SESSION_COOKIE);

  // The task tool signs out to its own (English) sign-in page.
  const next = safeNextPath(request.nextUrl.searchParams.get("next"), "/login");
  return NextResponse.redirect(siteRedirectUrl(next === "/work/sign-in" ? next : "/login"), {
    status: 303,
  });
}
