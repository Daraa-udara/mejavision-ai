/**
 * Edge- & Node-compatible authentication helpers supporting:
 * 1. Firebase Authentication RS256 ID Tokens (verified via Web Crypto against Google's
 *    official SecureToken public JWKS — works out of the box with zero server secrets,
 *    calibrating against Google's HTTP Date header so local PC clock drift never breaks login).
 * 2. Optional HMAC-SHA256 signed session cookies when AUTH_SECRET is set.
 */

export const SESSION_COOKIE = "mejavision_session";
export const OAUTH_STATE_COOKIE = "mejavision_oauth_state";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days (HMAC session)
export const FIREBASE_COOKIE_TTL_SECONDS = 60 * 58; // ~58 mins (refreshed by Firebase SDK)
export const OAUTH_STATE_TTL_SECONDS = 60 * 10; // 10 minutes
export const DEFAULT_FIREBASE_PROJECT_ID =
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || "mejavision-6d21b";
export const DEFAULT_FIREBASE_API_KEY =
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() ||
  "AIzaSyBPFHf5YSWUOebCqIUFCodw4snUDGx3V1w";

const FIREBASE_JWKS_URLS = [
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
  "https://www.googleapis.com/robot/v1/metadata/jwk/securetoken@system.gserviceaccount.com",
];
const CLOCK_SKEW_SECONDS = 900; // 15-minute tolerance in addition to Google Date header calibration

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

export interface FirebaseJwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

export interface FirebaseJwtPayload {
  iss?: string;
  aud?: string;
  sub?: string;
  user_id?: string;
  email?: string;
  name?: string;
  picture?: string;
  iat?: number;
  exp?: number;
  auth_time?: number;
}

export interface JwkKey extends JsonWebKey {
  kid?: string;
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

export function base64UrlToBytes(input: string): Uint8Array | null {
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

export function decodeFirebaseJwtUnverified(
  idToken: string,
): { header: FirebaseJwtHeader; payload: FirebaseJwtPayload; signingInput: string; sigBytes: Uint8Array } | null {
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  const headerBytes = base64UrlToBytes(headerB64);
  const payloadBytes = base64UrlToBytes(payloadB64);
  const sigBytes = base64UrlToBytes(sigB64);
  if (!headerBytes || !payloadBytes || !sigBytes) return null;

  try {
    const header = JSON.parse(decoder.decode(headerBytes)) as FirebaseJwtHeader;
    const payload = JSON.parse(decoder.decode(payloadBytes)) as FirebaseJwtPayload;
    return {
      header,
      payload,
      signingInput: `${headerB64}.${payloadB64}`,
      sigBytes,
    };
  } catch {
    return null;
  }
}

export function isFirebaseConfigured(): boolean {
  return Boolean(DEFAULT_FIREBASE_PROJECT_ID);
}

export function isGoogleAuthConfigured(): boolean {
  return (
    isFirebaseConfigured() ||
    Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim())
  );
}

/**
 * Resolves an optional HMAC secret if configured in the environment.
 * Never falls back to a hardcoded secret in source code.
 */
export function getAuthSecret(): string | null {
  const s =
    process.env.AUTH_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    process.env.GOOGLE_CLIENT_SECRET?.trim() ||
    "";
  return s.length >= 16 ? s : null;
}

// ---------------------------------------------------------------------------
// Firebase RS256 ID Token Verification (Web Crypto + Cached Google JWKS)
// ---------------------------------------------------------------------------
interface JwkCacheState {
  keys: Map<string, CryptoKey>;
  expiresAt: number;
  clockOffsetSec: number;
}

let jwkCache: JwkCacheState | null = null;
let inflightJwks: Promise<JwkCacheState> | null = null;

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  return match ? Math.max(300, Math.min(21600, Number(match[1]))) : 3600;
}

export async function importJwkSet(
  keysList: JwkKey[],
  dateHeader: string | null,
  ttlSec = 3600,
): Promise<JwkCacheState> {
  const map = new Map<string, CryptoKey>();
  for (const jwk of keysList) {
    if (!jwk.kid || jwk.kty !== "RSA") continue;
    const cleanJwk: JsonWebKey = {
      kty: "RSA",
      n: jwk.n,
      e: jwk.e,
      alg: "RS256",
      ext: true,
    };
    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      cleanJwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    map.set(jwk.kid, cryptoKey);
  }

  const localNowSec = Math.floor(Date.now() / 1000);
  const parsedGoogleMs = dateHeader ? Date.parse(dateHeader) : Number.NaN;
  const clockOffsetSec = Number.isFinite(parsedGoogleMs)
    ? Math.floor(parsedGoogleMs / 1000) - localNowSec
    : jwkCache?.clockOffsetSec ?? 0;

  const state: JwkCacheState = {
    keys: map,
    expiresAt: Date.now() + ttlSec * 1000,
    clockOffsetSec,
  };
  jwkCache = state;
  return state;
}

async function fetchJwksOnce(): Promise<JwkCacheState> {
  let lastErr: unknown = null;
  for (const url of FIREBASE_JWKS_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7500);
    try {
      const res = await fetch(url, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) {
        lastErr = new Error(`JWKS HTTP ${res.status}`);
        continue;
      }
      const ttlSec = parseMaxAgeSeconds(res.headers.get("cache-control"));
      const dateHeader = res.headers.get("date");
      const data = (await res.json()) as { keys?: JwkKey[] };
      if (!data.keys?.length) {
        lastErr = new Error("Empty JWKS keys");
        continue;
      }
      return await importJwkSet(data.keys, dateHeader, ttlSec);
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr ?? new Error("Failed to fetch Firebase JWKS");
}

async function getFirebaseJwks(forceRefresh = false): Promise<JwkCacheState> {
  if (!forceRefresh && jwkCache && Date.now() < jwkCache.expiresAt) {
    return jwkCache;
  }
  if (!inflightJwks) {
    inflightJwks = fetchJwksOnce().finally(() => {
      inflightJwks = null;
    });
  }
  return inflightJwks;
}

export type VerifyTokenReason =
  | "empty_or_malformed"
  | "unsupported_alg"
  | "project_mismatch"
  | "missing_uid"
  | "token_expired"
  | "jwks_fetch_failed"
  | "unknown_kid"
  | "invalid_signature";

async function verifyViaIdentityToolkitFetch(
  idToken: string,
  expectedProjectId: string,
  payload: FirebaseJwtPayload,
): Promise<SessionUser | null> {
  if (!DEFAULT_FIREBASE_API_KEY) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        DEFAULT_FIREBASE_API_KEY,
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
        cache: "no-store",
        signal: controller.signal,
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: {
        localId?: string;
        email?: string;
        displayName?: string;
        photoUrl?: string;
      }[];
    };
    const u = data.users?.[0];
    if (!u?.localId) return null;
    // Double-check UID matches the JWT claim for expectedProjectId
    const claimedUid = payload.sub || payload.user_id;
    if (claimedUid && u.localId !== claimedUid) return null;
    if (payload.aud !== expectedProjectId) return null;

    const email = u.email || payload.email || `${u.localId}@firebase.user`;
    const name =
      u.displayName ||
      payload.name ||
      (email.includes("@") ? email.split("@")[0] : "Operator");
    const picture = u.photoUrl || payload.picture;
    return {
      sub: u.localId,
      email,
      name,
      ...(picture ? { picture } : {}),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyFirebaseIdTokenDetailed(
  idToken: string | undefined,
  expectedProjectId = DEFAULT_FIREBASE_PROJECT_ID,
): Promise<{ user: SessionUser | null; reason?: VerifyTokenReason }> {
  if (!idToken) return { user: null, reason: "empty_or_malformed" };
  const decoded = decodeFirebaseJwtUnverified(idToken);
  if (!decoded) return { user: null, reason: "empty_or_malformed" };

  const { header, payload, signingInput, sigBytes } = decoded;
  if (header.alg !== "RS256" || !header.kid) {
    return { user: null, reason: "unsupported_alg" };
  }

  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
  const uid = payload.sub || payload.user_id;

  if (payload.aud !== expectedProjectId || payload.iss !== expectedIssuer) {
    return { user: null, reason: "project_mismatch" };
  }
  if (!uid || typeof uid !== "string") {
    return { user: null, reason: "missing_uid" };
  }

  let cacheState: JwkCacheState;
  try {
    cacheState = await getFirebaseJwks(false);
    if (!cacheState.keys.has(header.kid)) {
      cacheState = await getFirebaseJwks(true);
    }
  } catch {
    const fallbackUser = await verifyViaIdentityToolkitFetch(idToken, expectedProjectId, payload);
    if (fallbackUser) return { user: fallbackUser };
    return { user: null, reason: "jwks_fetch_failed" };
  }

  // Calibrate current UTC timestamp against Google's Date header so skewed laptop clocks work!
  const authoritativeNowSec = Math.floor(Date.now() / 1000) + cacheState.clockOffsetSec;
  if (
    typeof payload.exp !== "number" ||
    authoritativeNowSec >= payload.exp + CLOCK_SKEW_SECONDS ||
    typeof payload.iat !== "number" ||
    payload.iat > authoritativeNowSec + CLOCK_SKEW_SECONDS
  ) {
    const fallbackUser = await verifyViaIdentityToolkitFetch(idToken, expectedProjectId, payload);
    if (fallbackUser) return { user: fallbackUser };
    return { user: null, reason: "token_expired" };
  }

  const pubKey = cacheState.keys.get(header.kid);
  if (!pubKey) return { user: null, reason: "unknown_kid" };

  try {
    const valid = await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      pubKey,
      sigBytes as unknown as BufferSource,
      encoder.encode(signingInput),
    );
    if (!valid) return { user: null, reason: "invalid_signature" };

    const email = payload.email || `${uid}@firebase.user`;
    const name = payload.name || (payload.email ? payload.email.split("@")[0] : "Operator");

    return {
      user: {
        sub: uid,
        email,
        name,
        ...(payload.picture ? { picture: payload.picture } : {}),
      },
    };
  } catch {
    return { user: null, reason: "invalid_signature" };
  }
}

export async function verifyFirebaseIdToken(
  idToken: string | undefined,
  expectedProjectId = DEFAULT_FIREBASE_PROJECT_ID,
): Promise<SessionUser | null> {
  const res = await verifyFirebaseIdTokenDetailed(idToken, expectedProjectId);
  return res.user;
}

// ---------------------------------------------------------------------------
// HMAC-SHA256 Session & State Helpers
// ---------------------------------------------------------------------------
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
    throw new Error("AUTH_SECRET must be at least 16 characters to sign HMAC tokens.");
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

/**
 * Verifies either:
 * - A 3-part RS256 Firebase ID Token (zero server secrets required), OR
 * - A 2-part HMAC-SHA256 session cookie (when AUTH_SECRET is set or passed explicitly).
 */
export async function verifySession(
  token: string | undefined,
  options?: { secret?: string; firebaseProjectId?: string },
): Promise<SessionUser | null> {
  if (!token) return null;
  const segments = token.split(".");
  if (segments.length === 3 && !options?.secret) {
    return verifyFirebaseIdToken(token, options?.firebaseProjectId ?? DEFAULT_FIREBASE_PROJECT_ID);
  }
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

export function sanitizeCallbackUrl(raw: string | null | undefined, fallback = "/dashboard"): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  // Browsers drop tabs and newlines inside URLs, so "/\t/evil.com" becomes
  // "//evil.com" (another site). Refuse control characters and backslashes outright.
  if (/[\u0000-\u001F\u007F\\]/.test(trimmed)) return fallback;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback;
  // Then resolve it the way the browser will, and keep it only if it stays on this site.
  const BASE = "http://same-origin.invalid";
  let url: URL;
  try {
    url = new URL(trimmed, BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== BASE) return fallback;
  const path = `${url.pathname}${url.search}${url.hash}`;
  if (url.pathname === "/login" || url.pathname.startsWith("/api/")) return fallback;
  return path;
}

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
