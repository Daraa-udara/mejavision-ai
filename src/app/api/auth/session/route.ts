import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  FIREBASE_COOKIE_TTL_SECONDS,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  getAuthSecret,
  getRequestOrigin,
  isGoogleAuthConfigured,
  signSession,
  verifyFirebaseIdToken,
  verifySession,
} from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const user = await verifySession(token);

  return NextResponse.json(
    {
      authenticated: Boolean(user),
      user,
      googleConfigured: isGoogleAuthConfigured(),
      provider: "firebase",
    },
    {
      headers: { "Cache-Control": "no-store, max-age=0" },
    },
  );
}

/**
 * Exchanges a verified Firebase ID Token for an HttpOnly server session cookie
 * so Next.js Edge middleware and API routes can authenticate requests securely.
 */
export async function POST(req: Request) {
  let idToken = "";
  try {
    const body = (await req.json()) as { idToken?: string };
    idToken = (body?.idToken ?? "").trim();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!idToken) {
    return NextResponse.json({ error: "idToken is required" }, { status: 400 });
  }

  const user = await verifyFirebaseIdToken(idToken);
  if (!user) {
    return NextResponse.json({ error: "Invalid or expired Firebase ID token" }, { status: 401 });
  }

  const origin = getRequestOrigin(req);
  const hmacSecret = getAuthSecret();
  const cookieValue = hmacSecret ? await signSession(user, { secret: hmacSecret }) : idToken;
  const maxAge = hmacSecret ? SESSION_TTL_SECONDS : FIREBASE_COOKIE_TTL_SECONDS;

  const res = NextResponse.json(
    { authenticated: true, user },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
  res.cookies.set(SESSION_COOKIE, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: origin.startsWith("https://"),
    path: "/",
    maxAge,
  });
  return res;
}
