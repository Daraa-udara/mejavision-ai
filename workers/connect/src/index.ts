// Cloudflare Worker entrypoint for MejaVision Connect real-time relay.
// Enforces exact origin allowlisting, rate caps, and deterministic per-room DO routing.

import { ConnectRoomDO, type RelayEnv } from "./roomDO";

export { ConnectRoomDO };

// Lightweight per-isolate rate limiter for room creation & join spam protection
const rateHits = new Map<string, { count: number; resetAt: number }>();

function checkRate(key: string, maxPerMinute: number): boolean {
  const now = Date.now();
  const entry = rateHits.get(key);
  if (!entry || now >= entry.resetAt) {
    rateHits.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= maxPerMinute;
}

function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const out = new Set<string>();
  for (const part of (raw ?? "").split(",")) {
    const trimmed = part.trim().replace(/\/+$/, "");
    if (trimmed) out.add(trimmed);
  }
  return out;
}

function checkOrigin(request: Request, env: RelayEnv): { allowed: boolean; origin: string | null } {
  const origin = request.headers.get("Origin");
  if (!origin) {
    // Allow non-browser health checks / curl on /health only; require explicit Origin on state-changing & WS routes
    return { allowed: false, origin: null };
  }
  const clean = origin.trim().replace(/\/+$/, "");
  const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  return { allowed: allowed.has(clean), origin: clean };
}

function withCors(response: Response, origin: string | null): Response {
  const headers = new Headers(response.headers);
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function randomRoomId(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

const ROOM_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

export default {
  async fetch(request: Request, env: RelayEnv): Promise<Response> {
    const url = new URL(request.url);
    const { allowed, origin } = checkOrigin(request, env);

    // Health endpoint (public, read-only)
    if (request.method === "GET" && url.pathname === "/health") {
      return withCors(
        new Response(JSON.stringify({ ok: true, service: "mejavision-connect-relay" }), {
          headers: { "Content-Type": "application/json" },
        }),
        allowed ? origin : null,
      );
    }

    // CORS preflight
    if (request.method === "OPTIONS") {
      if (!allowed) {
        return new Response(JSON.stringify({ error: "Origin not allowed" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      }
      return withCors(new Response(null, { status: 204 }), origin);
    }

    // Enforce exact origin allowlist on all HTTP API and WebSocket upgrade routes
    if (!allowed) {
      return new Response(
        JSON.stringify({
          error: "Origin not allowed by MejaVision Connect relay. Check ALLOWED_ORIGINS.",
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }

    const clientIp = request.headers.get("CF-Connecting-IP") ?? "local";

    // POST /rooms — create a fresh isolated room
    if (request.method === "POST" && url.pathname === "/rooms") {
      if (!checkRate(`create:${clientIp}`, 20)) {
        return withCors(
          new Response(JSON.stringify({ error: "Too many room creation requests. Wait a moment." }), {
            status: 429,
            headers: { "Content-Type": "application/json" },
          }),
          origin,
        );
      }

      const body = (await request.json().catch(() => ({}))) as { tableId?: unknown };
      const roomId = randomRoomId();
      const stub = env.CONNECT_ROOMS.getByName(roomId);
      const res = await stub.fetch("https://room.internal/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId, tableId: body.tableId }),
      });
      return withCors(res, origin);
    }

    // Match /rooms/:roomId/(socket|invite|invite/preview|invite/redeem)
    const match = url.pathname.match(/^\/rooms\/([^/]+)\/(socket|invite(?:\/preview|\/redeem)?)$/);
    if (!match) {
      return withCors(
        new Response(JSON.stringify({ error: "Route not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
        origin,
      );
    }

    const [, roomId, subPath] = match;
    if (!ROOM_ID_RE.test(roomId)) {
      return withCors(
        new Response(JSON.stringify({ error: "Invalid room locator" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        }),
        origin,
      );
    }

    if (subPath.startsWith("invite") && !checkRate(`invite:${clientIp}`, 40)) {
      return withCors(
        new Response(JSON.stringify({ error: "Too many invitation requests. Try again shortly." }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        }),
        origin,
      );
    }

    const stub = env.CONNECT_ROOMS.getByName(roomId);

    // WebSocket upgrades MUST return the DO's 101 response untouched (do not wrap in new Response!)
    if (subPath === "socket") {
      return stub.fetch(
        new Request("https://room.internal/socket", {
          method: request.method,
          headers: request.headers,
        }),
      );
    }

    const res = await stub.fetch(
      new Request(`https://room.internal/${subPath}`, {
        method: request.method,
        headers: request.headers,
        body: request.method === "POST" ? await request.text() : undefined,
      }),
    );
    return withCors(res, origin);
  },
};
