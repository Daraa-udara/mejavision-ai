# MejaVision AI

**Autonomous Restaurant Floor & Revenue Operations Copilot.** Edge computer vision plus an agentic AI orchestrator, with human-in-the-loop (HITL) approval gates.
Built for *Agentic Era: Human-AI Collaboration in the Digital Economy*.

```bash
npm install
npm run dev          # http://localhost:3000
npm test             # 13 unit tests: state machine, simulator, plate analyzer, agent, audit chain
npm run typecheck    # tsc --noEmit
npm run build        # production build
```

No AI API key is needed: without one, `/api/agent` runs a deterministic local planner with the same tools, the same trace format and the same HITL gates. To use Claude, copy `.env.example` to `.env.local` and set `ANTHROPIC_API_KEY` (optional `AGENT_MODEL`, default `claude-opus-5-5`).

### Firebase Google Sign-In Setup (Dashboard Access)

Protected operational routes (`/dashboard`, `/analytics`, `/staff`, and `POST /api/agent`) authenticate users via **Firebase Authentication (Google Sign-In)** connected to Firebase project `mejavision-6d21b` (`src/lib/firebase.ts`), with server-side RS256 ID token verification via Google SecureToken JWKS:

1. In [Firebase Console → Authentication → Sign-in method](https://console.firebase.google.com/project/mejavision-6d21b/authentication/providers), make sure the **Google** provider is **Enabled**.
2. In **Firebase Console → Authentication → Settings → Authorized domains**, ensure both `localhost` and your deployed production domain (e.g., `your-site.netlify.app`, hostname only without `https://` or port) are listed.

## Pages

| Route | Auth | What it is |
|---|---|---|
| `/` | Public | Interactive 6-station 3D architectural tour, system architecture, state machine pipeline, interactive ROI calculator, privacy-by-design, and Google Sign-In portal |
| `/login` | Public | Dedicated Google OAuth 2.0 sign-in page for accessing the protected operations workspace |
| `/dashboard` | Google Sign-In | Live Command Center: 4-mode vision engine, cashflow supervisor, floor telemetry, KPIs, Agentic Copilot + HITL drawer, audit trail & economic ledger |
| `/analytics` | Google Sign-In | Recharts: Manual vs MejaVision AI turnover, SLA, idle-dirty minutes saved, monthly IDR uplift (every chart has a table view) |
| `/staff` | Google Sign-In | Mobile floor-runner queue (`URGENT` / `DIRTY` / `SERVING`), 1-tap completion synced to the Command Center over `BroadcastChannel` |

## Architecture (`src/lib`)

```
           café CCTV frame / webcam ─┐            Floor simulator (SimWorld ×2) ─┐
                                     ▼                                          │
 visionEngine.ts  COCO-SSD mobilenet_v2 (tfjs WebGL)                            │
   autoScanTables   4 frames × (full + 4 overlapping 2x2 HD tiles) → zones      │
   zoomInspect      per-table native crop, 6-8x upscale, round-robin            │
   plateAnalyzer    white coverage + Sobel + gradient Hough circles vs baseline │
   observeTables    person ↔ seating-perimeter overlap, tableware evidence      │
                                     ▼                                          ▼
 floorEngine.ts (10 Hz) ── stateMachine.ts (pure): AVAILABLE → WAITING → URGENT → DINING → DIRTY
                                     │   1.5 s dwell filter · 5 s exit grace · SLA escalation
                                     ▼
 store.ts  useSyncExternalStore + BroadcastChannel cross-tab sync + hash-chained audit trail
                                     ▼
 agent/   /api/agent: manual tool loop (Claude) or localPlanner.ts; GATED_TOOLS pause for HITL
```

* **Rendering is decoupled from inference.** The overlay draws at 60 fps with `requestAnimationFrame`, inference runs in its own async loop (≈20 inferences/s on WebGL), and the state machine ticks at 10 Hz. React only reads the store.
* **1:1 overlay alignment.** The stage takes the video's intrinsic aspect ratio, so there is no letterbox. The overlay still computes the video content rect on every frame, so boxes stay aligned under any CSS.
* **ROI editor.** Drag a zone to move it, drag its white corner to resize, or use **+ Add Table Zone** to draw a new one. The selected zone shows its seating perimeter (ROI + 35%).

## Agentic loop + HITL

Tools: `inspect_floor_telemetry`, `check_staff_roster_and_pos` (read-only), `trigger_kitchen_prep_priority` (low-stakes, runs autonomously), and three gated tools: `draft_staff_reassignment`, `draft_recovery_voucher`, `propose_floor_policy`.

When the model calls a gated tool, the route **stops the loop** and returns the transcript plus pending actions. Each HITL card shows the action, target, agent reasoning, cost vs. table revenue protected, risk and warnings (for example, going over a payroll budget parsed from the goal), with **Approve & Execute / Modify / Reject**. Approving commits the action to live state (the simulated worlds react too), writes an economic-ledger entry and an audit entry, and resumes the agent with `tool_result`s. Rejection notes go back to the agent.

Money is never taken from the model's arithmetic: payroll cost is recomputed from the roster, and voucher and policy values are clamped server-side.

## Honesty notes (read before judging)

* **Demo CCTV is one still frame.** It is a real café CCTV image (`public/demo/cafe-interior-cctv.jpg`), streamed via `captureStream()` into the same `<video>` pipeline used for the webcam, on the real-time clock. Every person, cup and plate box is a real COCO-SSD / surface-analyzer detection; nothing is ground truth. Because the frame is still, people never move: table states settle on what the model sees and their timers keep running.
* **Table zones for the demo camera are calibrated, not detected.** The 10 outlines in `src/lib/cctvStill.ts` were drawn once by hand, as a café would for a fixed camera. They say where the tables are; the status of each table still comes from live detection. COCO-SSD finds almost no tables from this fisheye angle, so *Auto-Scan Tables* keeps the current zones rather than inventing some.
* **What the detector can and cannot see on this frame.** It finds most seated guests and some glasses and cups; it misses a few guests (e.g. at the front-left table) and some food, so a table where people are eating can still show *Waiting*, then *Urgent SLA*. Each table's evidence (guests counted, tableware seen) is listed under the video, so a wrong status is visible rather than hidden.
* **How evidence is counted.** Detections from the full frame, one 2x2 HD tile per loop and a two-scale zoom on each table are merged (non-maximum suppression), so one guest is never counted twice; each guest is assigned to one table only; a cup or bowl bigger than its table (the pendant lamp reads as a "bowl") is ignored; white paper without a round rim is not a plate; and tables are not judged until the person detector has loaded.
* **Analytics figures are a model, not customer data.** Assumptions are listed on `/analytics`. The Floor Simulator's live A/B (identical guest arrivals, AI vs. manual reaction times) measures the same mechanism.
* **The model weights** (`@tensorflow-models/coco-ssd`) are downloaded once from the public TF Hub / GCS host. No frames are sent anywhere. If the weights can't load, the pipeline keeps running in analyzer-only mode.
* **The agent session transcript round-trips through the browser**, which keeps the route stateless. It is a single-manager demo, so a production deployment should sign or store sessions server-side and add auth and rate limiting.
* **The audit chain** uses FNV-1a: it is tamper-*evident* in the UI, not cryptographically secure.
