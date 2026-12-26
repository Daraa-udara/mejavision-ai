// Local QR code generation & fragment-based invitation URL helpers for MejaVision Connect.
// Never uses an external QR service; keeps invitation tokens out of query strings & server logs.

import QRCode from "qrcode";

export interface ReachableOriginCheck {
  origin: string;
  reachableByPhone: boolean;
  reason: string | null;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"]);

export function isLoopbackOrWildcardHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  if (!h) return true;
  if (LOOPBACK_HOSTS.has(h)) return true;
  if (h.startsWith("127.")) return true;
  if (h.endsWith(".localhost")) return true;
  return false;
}

/**
 * Resolves the web app origin to encode in QR invitations and checks whether
 * a physical phone can reach it (rejecting localhost, loopback, or 0.0.0.0).
 */
export function resolveJoinAppOrigin(
  browserOrigin: string,
  configuredPublicOrigin?: string,
): ReachableOriginCheck {
  const candidate = (configuredPublicOrigin?.trim() || browserOrigin.trim()).replace(/\/+$/, "");
  try {
    const u = new URL(candidate);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return {
        origin: candidate,
        reachableByPhone: false,
        reason: "Origin must use http:// or https://.",
      };
    }
    if (isLoopbackOrWildcardHost(u.hostname)) {
      return {
        origin: u.origin,
        reachableByPhone: false,
        reason:
          "This app is running on a local loopback address that a phone cannot reach. Use a LAN IP or HTTPS tunnel in NEXT_PUBLIC_CONNECT_PUBLIC_APP_ORIGIN for physical phones, or copy the link to test in a second browser window.",
      };
    }
    return { origin: u.origin, reachableByPhone: true, reason: null };
  } catch {
    return {
      origin: candidate,
      reachableByPhone: false,
      reason: "Configured public app origin is not a valid URL.",
    };
  }
}

/**
 * Encodes a room locator + opaque single-use invite token into the URL fragment
 * (`/connect/join#invite=<roomId>.<token>`) so credentials stay out of query params and server logs.
 */
export function buildJoinInviteUrl(appOrigin: string, roomId: string, inviteToken: string): string {
  const cleanOrigin = appOrigin.replace(/\/+$/, "");
  const encoded = encodeURIComponent(`${roomId}.${inviteToken}`);
  return `${cleanOrigin}/connect/join#invite=${encoded}`;
}

export function parseInviteFromHash(hash: string): { roomId: string; inviteToken: string } | null {
  const clean = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!clean) return null;
  const params = new URLSearchParams(clean);
  const raw = params.get("invite");
  if (!raw) return null;
  const dot = raw.indexOf(".");
  if (dot <= 0 || dot >= raw.length - 1) return null;
  const roomId = raw.slice(0, dot).trim();
  const inviteToken = raw.slice(dot + 1).trim();
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(roomId) || !/^[a-zA-Z0-9_-]{12,128}$/.test(inviteToken)) {
    return null;
  }
  return { roomId, inviteToken };
}

/** Generate a crisp high-contrast SVG QR code locally with >= 4-module white quiet zone. */
export async function generateQrSvg(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 4, // >= 4 modules white quiet zone
    color: {
      dark: "#18181B",
      light: "#FFFFFF",
    },
  });
}

/** Generate a high-contrast PNG data URL locally with >= 4-module white quiet zone (also used in tests). */
export async function generateQrDataUrl(url: string, width = 280): Promise<string> {
  return QRCode.toDataURL(url, {
    errorCorrectionLevel: "M",
    margin: 4,
    width,
    color: {
      dark: "#18181B",
      light: "#FFFFFF",
    },
  });
}
