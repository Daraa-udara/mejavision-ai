import dns from "node:dns";
import https from "node:https";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  DEFAULT_FIREBASE_PROJECT_ID,
  FIREBASE_COOKIE_TTL_SECONDS,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  decodeFirebaseJwtUnverified,
  getAuthSecret,
  getRequestOrigin,
  importJwkSet,
  isGoogleAuthConfigured,
  signSession,
  verifyFirebaseIdTokenDetailed,
  verifySession,
  type JwkKey,
  type SessionUser,
} from "@/lib/auth";
import { firebaseConfig } from "@/lib/firebase";

// Force IPv4-first DNS in Node so broken ISP IPv6 routes on Windows never hang fetch()
try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // Ignore if unsupported
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function httpsJsonRequest<T>(
  urlStr: string,
  opts: { method?: "GET" | "POST"; body?: string; family?: 4 | 0 } = {},
): Promise<{ status: number; dateHeader: string | null; data: T }> {
  const url = new URL(urlStr);
  const bodyBuf = opts.body ? Buffer.from(opts.body, "utf8") : null;

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: opts.method ?? "GET",
        family: opts.family ?? 4,
        timeout: 8000,
        headers: bodyBuf
          ? {
              "Content-Type": "application/json",
              "Content-Length": bodyBuf.byteLength,
            }
          : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          try {
            const parsed = JSON.parse(raw) as T;
            const dateHeader =
              typeof res.headers.date === "string" ? res.headers.date : null;
            resolve({ status: res.statusCode ?? 0, dateHeader, data: parsed });
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("HTTPS request timed out"));
    });
    req.on("error", reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

async function warmJwksOverIpv4(): Promise<boolean> {
  const urls = [
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
    "https://www.googleapis.com/robot/v1/metadata/jwk/securetoken@system.gserviceaccount.com",
  ];
  for (const url of urls) {
    for (const family of [4, 0] as const) {
      try {
        const res = await httpsJsonRequest<{ keys?: JwkKey[] }>(url, { family });
        if (res.status >= 200 && res.status < 300 && res.data.keys?.length) {
          await importJwkSet(res.data.keys, res.dateHeader, 3600);
          return true;
        }
      } catch {
        // Try next family / mirror
      }
    }
  }
  return false;
}

/**
 * Secondary official verification via Firebase Auth REST API (Identity Toolkit accounts:lookup).
 * Validates the ID token directly on Google's Firebase backend over IPv4 HTTPS.
 */
async function verifyViaFirebaseLookup(idToken: string): Promise<SessionUser | null> {
  const decoded = decodeFirebaseJwtUnverified(idToken);
  if (!decoded) return null;
  const expectedIssuer = `https://securetoken.google.com/${DEFAULT_FIREBASE_PROJECT_ID}`;
  if (
    decoded.payload.aud !== DEFAULT_FIREBASE_PROJECT_ID ||
    decoded.payload.iss !== expectedIssuer
  ) {
    return null;
  }

  const endpoint = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
    firebaseConfig.apiKey,
  )}`;
  const body = JSON.stringify({ idToken });

  for (const family of [4, 0] as const) {
    try {
      const res = await httpsJsonRequest<{
        users?: {
          localId?: string;
          email?: string;
          displayName?: string;
          photoUrl?: string;
        }[];
      }>(endpoint, { method: "POST", body, family });

      if (res.status >= 200 && res.status < 300 && res.data.users?.[0]?.localId) {
        const u = res.data.users[0];
        const uid = u.localId!;
        const email = u.email || decoded.payload.email || `${uid}@firebase.user`;
        const name =
          u.displayName ||
          decoded.payload.name ||
          (email.includes("@") ? email.split("@")[0] : "Operator");
        const picture = u.photoUrl || decoded.payload.picture;
        return {
          sub: uid,
          email,
          name,
          ...(picture ? { picture } : {}),
        };
      }
    } catch {
      // Try default family if IPv4-only socket failed
    }
  }
  return null;
}

export async function GET() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  let user = await verifySession(token);
  if (!user && token && token.split(".").length === 3) {
    const warmed = await warmJwksOverIpv4();
    if (warmed) {
      user = await verifySession(token);
    }
  }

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
    return NextResponse.json(
      { error: "Invalid JSON body", reason: "invalid_json" },
      { status: 400 },
    );
  }

  if (!idToken) {
    return NextResponse.json(
      { error: "idToken is required", reason: "empty_or_malformed" },
      { status: 400 },
    );
  }

  let check = await verifyFirebaseIdTokenDetailed(idToken);

  if (!check.user && check.reason === "jwks_fetch_failed") {
    const warmed = await warmJwksOverIpv4();
    if (warmed) {
      check = await verifyFirebaseIdTokenDetailed(idToken);
    }
  }

  let user = check.user;
  if (!user && (check.reason === "jwks_fetch_failed" || check.reason === "token_expired")) {
    user = await verifyViaFirebaseLookup(idToken);
  }

  if (!user) {
    return NextResponse.json(
      {
        error: "Invalid or expired Firebase ID token",
        reason: check.reason ?? "verification_failed",
      },
      { status: 401 },
    );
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
