/**
 * Edge- & Node-compatible Google OAuth 2.0 session helpers.
 * Uses Web Crypto API (HMAC-SHA256) so middleware.ts (Edge Runtime),
 * Route Handlers (Node Runtime), and Server Components share one implementation.
 */

export const SESSION_COOKIE = "mejavision_session";
export const OAUTH_STATE_COOKIE = "mejavision_oauth_state";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
export const OAUTH_STATE_TTL_SECONDS = 60 * 10; // 10 minutes

export interface SessionUser {
  sub: string;
  email: string;
  name: string;
  picture?: string;
}

interface SessionPayload extends SessionUser {
  iat: number;
  exp: number;
}

interface OAuthStatePayload {
  state: string;
  callbackUrl: string;
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array | null {
  try {
    const padLen = (4 - (input.length % 4)) % 4;
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function isGoogleAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

/**
 * Resolves the HMAC secret used to sign session & OAuth state cookies.
 * Prefers AUTH_SECRET (or NEXTAUTH_SECRET), falling back to GOOGLE_CLIENT_SECRET
 * so Google OAuth works smoothly even if the user only sets the two Google vars.
 */
export function getAuthSecret(): string | null {
  const s =
    process.env.AUTH_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    process.env.GOOGLE_CLIENT_SECRET?.trim() ||
    "";
  return s.length >= 8 ? s : null;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function signPayload(payload: unknown, secret?: string | null): Promise<string> {
  const keyStr = secret ?? getAuthSecret();
  if (!keyStr) {
    throw new Error("AUTH_SECRET or GOOGLE_CLIENT_SECRET must be configured.");
  }
  const body = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(keyStr);
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  const sig = bytesToBase64Url(new Uint8Array(sigBuf));
  return `${body}.${sig}`;
}

async function verifyPayload<T>(token: string | undefined, secret?: string | null): Promise<T | null> {
  if (!token) return null;
  const keyStr = secret ?? getAuthSecret();
  if (!keyStr) return null;

  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;

  const body = token.slice(0, dot);
  const sigStr = token.slice(dot + 1);
  const sigBytes = base64UrlToBytes(sigStr);
  if (!sigBytes) return null;

  try {
    const key = await importHmacKey(keyStr);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes as unknown as BufferSource,
      encoder.encode(body),
    );
    if (!valid) return null;

    const payloadBytes = base64UrlToBytes(body);
    if (!payloadBytes) return null;
    const parsed = JSON.parse(decoder.decode(payloadBytes)) as T & { exp?: number };
    if (typeof parsed.exp === "number" && Math.floor(Date.now() / 1000) >= parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function signSession(
  user: SessionUser,
  options?: { secret?: string; ttlSeconds?: number },
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    sub: user.sub,
    email: user.email,
    name: user.name,
    ...(user.picture ? { picture: user.picture } : {}),
    iat: now,
    exp: now + (options?.ttlSeconds ?? SESSION_TTL_SECONDS),
  };
  return signPayload(payload, options?.secret);
}

export async function verifySession(
  token: string | undefined,
  options?: { secret?: string },
): Promise<SessionUser | null> {
  const payload = await verifyPayload<SessionPayload>(token, options?.secret);
  if (!payload || !payload.sub || !payload.email || !payload.name) return null;
  return {
    sub: payload.sub,
    email: payload.email,
    name: payload.name,
    picture: payload.picture,
  };
}

export async function signOAuthState(
  state: string,
  callbackUrl: string,
  options?: { secret?: string },
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: OAuthStatePayload = {
    state,
    callbackUrl: sanitizeCallbackUrl(callbackUrl),
    exp: now + OAUTH_STATE_TTL_SECONDS,
  };
  return signPayload(payload, options?.secret);
}

export async function verifyOAuthState(
  token: string | undefined,
  options?: { secret?: string },
): Promise<{ state: string; callbackUrl: string } | null> {
  const payload = await verifyPayload<OAuthStatePayload>(token, options?.secret);
  if (!payload || !payload.state) return null;
  return {
    state: payload.state,
    callbackUrl: sanitizeCallbackUrl(payload.callbackUrl),
  };
}

export function generateRandomState(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/**
 * Prevents open redirects: only allows relative in-app paths starting with a single "/".
 */
export function sanitizeCallbackUrl(raw: string | null | undefined, fallback = "/dashboard"): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return fallback;
  }
  if (trimmed === "/login" || trimmed.startsWith("/login?") || trimmed.startsWith("/api/")) {
    return fallback;
  }
  return trimmed;
}

/**
 * Resolves the canonical public origin for constructing the Google OAuth callback URL,
 * supporting proxies (Netlify / Vercel / reverse proxies) via x-forwarded-* headers.
 */
export function getRequestOrigin(req: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");

  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwardedHost) {
    return `${forwardedProto || "https"}://${forwardedHost}`;
  }
  return new URL(req.url).origin;
}

/** Extracts a named cookie from a raw Cookie header string. */
export function readCookieFromHeader(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return undefined;
}
