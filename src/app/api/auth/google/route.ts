import { NextResponse } from "next/server";
import {
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_TTL_SECONDS,
  generateRandomState,
  getRequestOrigin,
  isGoogleAuthConfigured,
  sanitizeCallbackUrl,
  signOAuthState,
} from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = getRequestOrigin(req);
  const callbackUrl = sanitizeCallbackUrl(url.searchParams.get("callbackUrl"), "/dashboard");

  if (!isGoogleAuthConfigured()) {
    const dest = new URL("/login", origin);
    dest.searchParams.set("error", "not_configured");
    dest.searchParams.set("callbackUrl", callbackUrl);
    return NextResponse.redirect(dest);
  }

  const clientId = process.env.GOOGLE_CLIENT_ID!.trim();
  const state = generateRandomState();
  const signedState = await signOAuthState(state, callbackUrl);
  const redirectUri = `${origin}/api/auth/google/callback`;

  const googleUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  googleUrl.searchParams.set("client_id", clientId);
  googleUrl.searchParams.set("redirect_uri", redirectUri);
  googleUrl.searchParams.set("response_type", "code");
  googleUrl.searchParams.set("scope", "openid email profile");
  googleUrl.searchParams.set("state", state);
  googleUrl.searchParams.set("prompt", "select_account");

  const res = NextResponse.redirect(googleUrl);
  res.cookies.set(OAUTH_STATE_COOKIE, signedState, {
    httpOnly: true,
    sameSite: "lax",
    secure: origin.startsWith("https://"),
    path: "/",
    maxAge: OAUTH_STATE_TTL_SECONDS,
  });
  return res;
}
