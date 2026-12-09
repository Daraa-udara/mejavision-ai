import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  OAUTH_STATE_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  getRequestOrigin,
  isGoogleAuthConfigured,
  signSession,
  verifyOAuthState,
} from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function redirectWithError(origin: string, code: string) {
  const dest = new URL("/login", origin);
  dest.searchParams.set("error", code);
  const res = NextResponse.redirect(dest);
  res.cookies.delete(OAUTH_STATE_COOKIE);
  return res;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = getRequestOrigin(req);

  if (!isGoogleAuthConfigured()) {
    return redirectWithError(origin, "not_configured");
  }

  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return redirectWithError(origin, oauthError === "access_denied" ? "access_denied" : "oauth_failed");
  }

  const code = url.searchParams.get("code");
  const stateParam = url.searchParams.get("state");
  const cookieStore = await cookies();
  const stateCookie = cookieStore.get(OAUTH_STATE_COOKIE)?.value;
  const parsedState = await verifyOAuthState(stateCookie);

  if (!code || !stateParam || !parsedState || parsedState.state !== stateParam) {
    return redirectWithError(origin, "invalid_state");
  }

  const redirectUri = `${origin}/api/auth/google/callback`;

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
        client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      return redirectWithError(origin, "token_exchange_failed");
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return redirectWithError(origin, "token_exchange_failed");
    }

    const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    if (!profileRes.ok) {
      return redirectWithError(origin, "profile_fetch_failed");
    }

    const profile = (await profileRes.json()) as {
      sub?: string;
      email?: string;
      name?: string;
      picture?: string;
    };

    if (!profile.sub || !profile.email) {
      return redirectWithError(origin, "profile_incomplete");
    }

    const sessionToken = await signSession({
      sub: profile.sub,
      email: profile.email,
      name: profile.name || profile.email.split("@")[0] || "Operator",
      picture: profile.picture,
    });

    const dest = new URL(parsedState.callbackUrl, origin);
    const res = NextResponse.redirect(dest);
    res.cookies.delete(OAUTH_STATE_COOKIE);
    res.cookies.set(SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https://"),
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
    });
    return res;
  } catch {
    return redirectWithError(origin, "oauth_failed");
  }
}
