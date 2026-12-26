# MejaVision Connect — Setup, Testing & Deployment Guide

**MejaVision Connect** adds real-time cross-device restaurant interaction (`/connect` for the host console, `/connect/join` for the mobile guest/waiter/manager experience) backed by a standalone Cloudflare Worker + SQLite-backed Durable Object WebSocket relay (`workers/connect/`), plus a zero-setup single-device demonstration (**Try on this screen**).

---

## 1. Install Dependencies

From the repository root:

```bash
# 1. Web app dependencies (includes qrcode)
npm install

# 2. Standalone Cloudflare Worker relay dependencies
cd workers/connect
npm install
```

---

## 2. Run Locally (Two Modes)

### Mode A — Single-Device Demo (Zero Relay Required)
Start only the Next.js app:

```bash
npm run dev
# Open http://localhost:3000/connect and click "Try on this screen"
```

### Mode B — Real WebSocket Relay (Two Browser Contexts or Physical Phone)
1. Start the local Cloudflare Worker Durable Object relay on port `8787`:

```bash
cd workers/connect
npm run dev
# Health check: http://127.0.0.1:8787/health
```

2. Configure the web app's public relay origin in `.env.local` (or shell env) **before** starting/building the frontend:

```bash
NEXT_PUBLIC_CONNECT_RELAY_ORIGIN=http://127.0.0.1:8787
```

> **Important:** Because Next.js inlines `NEXT_PUBLIC_*` variables into the client bundle at build time, `NEXT_PUBLIC_CONNECT_RELAY_ORIGIN` (and optional `NEXT_PUBLIC_CONNECT_PUBLIC_APP_ORIGIN`) must be set **before** running `npm run build`.

3. Start the Next.js app (`npm run dev` or `npm run build && npm run start`).
4. Open `http://localhost:3000/connect` (or `:3001/connect`), click **Connect a phone**, copy the single-use invitation link, and open it in an **incognito / separate browser window** (independent storage, zero shared tabs or `BroadcastChannel`).

---

## 3. Safe Physical-Phone Testing on a Local Machine

A physical phone cannot reach `localhost` or `127.0.0.1`. To scan a real QR code from a physical phone while developing locally:

1. Expose both origins over reachable HTTPS URLs (for example via two `cloudflared tunnel --url ...` commands, or LAN IPs on the same Wi-Fi network):
   - App tunnel: `https://<app-tunnel>.trycloudflare.com` → `http://127.0.0.1:3001`
   - Relay tunnel: `https://<relay-tunnel>.trycloudflare.com` → `http://127.0.0.1:8787`
2. Add the exact app origin to `workers/connect/wrangler.jsonc` under `vars.ALLOWED_ORIGINS` (comma-separated, no trailing slash) and restart `workers/connect`:
   ```jsonc
   "ALLOWED_ORIGINS": "http://localhost:3001,https://<app-tunnel>.trycloudflare.com"
   ```
3. Set both public env vars before starting/building Next.js:
   ```bash
   NEXT_PUBLIC_CONNECT_RELAY_ORIGIN=https://<relay-tunnel>.trycloudflare.com
   NEXT_PUBLIC_CONNECT_PUBLIC_APP_ORIGIN=https://<app-tunnel>.trycloudflare.com
   ```
4. Open `/connect` on the laptop, click **Connect a phone**, scan the QR with the phone's normal camera app, tap **Join as customer**, and tap **Where's my order?** on Meja 1.

---

## 4. Production Deployment Order

1. **Deploy the Connect Relay Worker first** (`workers/connect/`):
   - Edit `workers/connect/wrangler.jsonc` so `vars.ALLOWED_ORIGINS` lists **only** your exact hosted web app origin(s), e.g.:
     ```jsonc
     "ALLOWED_ORIGINS": "https://mejavision-ai.dara-1205127.workers.dev"
     ```
   - Deploy from `workers/connect/`:
     ```bash
     cd workers/connect
     npx wrangler deploy
     ```
   - Note the deployed Worker HTTPS origin (e.g., `https://mejavision-connect-relay.<subdomain>.workers.dev`). Cloudflare automatically applies the `v1` `new_sqlite_classes: ["ConnectRoomDO"]` migration on first deploy.
2. **Configure the Web App's public env var**:
   - Set `NEXT_PUBLIC_CONNECT_RELAY_ORIGIN=https://mejavision-connect-relay.<subdomain>.workers.dev` in your web app build environment.
   - Leave `NEXT_PUBLIC_CONNECT_PUBLIC_APP_ORIGIN` unset in production (`window.location.origin` is already public HTTPS and reachable by any phone).
3. **Build & deploy the Next.js app** so the client bundle receives `NEXT_PUBLIC_CONNECT_RELAY_ORIGIN`.

---

## 5. Session Security, Expiry & Isolation Summary

- **Zero live-ops coupling:** Connect rooms own only frozen synthetic fixtures (`Meja 1`, `Meja 3`, `Meja 6` + 5 context tables) and never read or write operational `floorEngine`, `useFloorStore`, Firebase, camera streams, or production APIs.
- **Single-use 2-minute invitations:** Scoped to room + table, encoded in URL fragments (`/connect/join#invite=...`) so tokens stay out of query strings and server logs, and immediately scrubbed from the browser address bar on load.
- **Role grants & pairing phrases:** Customers join only their invited table. Waiter and Manager phones must display a matching two-word pairing phrase approved by the host before receiving operational views or sending commands.
- **30-minute hard session expiry:** Durable Object alarms clean up expired rooms, stale sockets, and expired invitations automatically; **End session** closes all sockets and deletes all SQLite records immediately.
- **Strict origin allowlist:** Both HTTP routes and WebSocket upgrades reject requests whose `Origin` is not in `ALLOWED_ORIGINS`.

---

## 6. Automated Verification Commands

```bash
# Web app typecheck & full unit test suite (includes Connect rules + QR pixel decode tests)
npm run typecheck
npm test

# Connect Relay Worker typecheck & real local Wrangler WebSocket integration tests
cd workers/connect
npm run typecheck
npm test
```

---

## 7. Troubleshooting

- **"Origin not allowed" (HTTP 403):** Ensure the exact browser origin (`http://localhost:3001`, `https://...`, with no trailing slash) is present in `workers/connect/wrangler.jsonc` → `vars.ALLOWED_ORIGINS`.
- **QR shows "Phone QR paused on loopback address":** Intended safety guardrail so a phone never scans an unreachable `localhost` link. Use **Copy invite link** for two-window local testing, or set `NEXT_PUBLIC_CONNECT_PUBLIC_APP_ORIGIN` to a LAN IP / HTTPS tunnel for physical phones.
- **"Phone pairing relay is unreachable":** Confirm `workers/connect` is running (`curl http://127.0.0.1:8787/health`) and `NEXT_PUBLIC_CONNECT_RELAY_ORIGIN` was set before building/starting Next.js. **Try on this screen** always works without a relay.
