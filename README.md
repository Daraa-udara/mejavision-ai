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
            café CCTV clip / webcam ─┐            Floor simulator (SimWorld ×2) ─┐
                                     ▼                                          │
 visionEngine.ts  COCO-SSD mobilenet_v2 (tfjs WebGL), fast loop                │
   personDetector   RT-DETR R18 people, ~1 Hz in a Web Worker (onnxruntime-web)│
   tableClassifier  SigLIP2 zero-shot "food/drink vs empty", 1 table at a time │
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

* **Demo CCTV is a real recorded clip.** `public/demo/restaurant-cctv.mp4` is 49 s of restaurant CCTV (640x360, 30 fps, H.264 High, yuv420p, faststart, audio removed), looped in the same `<video>` pipeline used for the webcam, on the real-time clock. Every person and dish box is a real detection; nothing is ground truth. When the clip loops (detected on the frame where it jumps back) or is reloaded, the tables start fresh. While the clip is paused or the tab is hidden, its clock stops and no table changes.
* **Accuracy is measured, not asserted.** `src/lib/eval/cafeTruth.ts` is a hand-made answer key for the clip: Meja 1 (front right) and Meja 2 (middle right) dine the whole clip; Meja 3 (upper middle, a napkin holder only) and Meja 4 (far back) stay empty. People walking along the aisle are negative controls: a couple at 0:00-0:03, a woman with a yellow bag past Meja 3, 2 and 1 at 0:05-0:15, shoppers behind Meja 4 at 0:05-0:10 and 0:34-0:40, a worker in a polo at 0:34-0:45. `src/lib/eval/scorecard.ts` runs the key through the same state machine to get the status timeline the app *should* show, then compares the app against it per table and second (±2 s), counting false Dirty, false walk-aways and guests seated at empty tables. Run `npm run dev` and open `/dev/eval?engine=cv` (dev only, 404 in production); it steps through the clip frame by frame on the clip's own clock, so a run is repeatable. `?fps=` sets the analysed frames per clip-second, `?ai=1` lets AI Dish Verify answer as in the app. Results on this Mac (status accuracy, mean over the 4 tables):

  | | 4 fps | 8 fps | Live Camera path, real time (~10 fps, AI on) |
  |---|---|---|---|
  | AI off | 100 % | 100 % | – |
  | `?ai=1` | 100 % | 100 % | 100 % (5 of 5 consecutive loops) |

  No false Dirty, no false walk-away and no passer-by seated in any run. The answer key is the same clip the logic was tuned on, so this is a development score: on the previous 35 s café clip (10 tables, kept out of tuning) the same engine scores 84.3 % / 85.7 % (4 / 8 fps) against 95.5 % / 90.4 % for the engine before this change; the loss is the guest at the left wall hidden behind people standing in front of him, and the window table whose plates are hidden behind the card terminal.
* **Table zones for the demo camera are calibrated, not detected.** The 4 four-corner outlines in `src/lib/cafeCctv.ts` were drawn once by hand on the table tops, as a restaurant would for a fixed camera (source pixels: Meja 1 about 162x111, Meja 2 164x55, Meja 3 118x32, Meja 4 77x13). They say where the tables are; each table's status still comes from live detection. A custom calibration on the webcam is kept per camera and is never replaced by the demo outlines.
* **Seating follows the person's body, not their box.** After supervision's PolygonZone, a person sits at a table only when the hip or the foot point of their box is inside its seating zone (the table top widened, its back corners raised, its near edge lowered in proportion to the person's height on screen) for two frames at least 0.25 s apart, or three frames; one stray frame never seats or stands anyone up, and frames where the person was not detected leave their state alone. After ByteTrack, detections under the confidence setting (down to 0.15) only keep an already seated guest's track alive, by overlap, and never start a person; detections the setting accepts are matched first. At a far table (under 32 px in the camera's pixels) someone whose box ends at the table must stand still there as long as a standing person must (4 s with a chair, 10 s without), because the box says nothing about posture there.
* **Known misses.** Meja 4 is 13 px deep: dishes there are left to AI Dish Verify. With the AI model chain set to slow or rate-limited models, a check can take 10-25 s before the fallback answers; the table stays as it was meanwhile.
* **How evidence is counted.** Each loop copies one video frame and runs every pass on that same instant: full frame + one 2x2 HD tile + a two-scale zoom on one table, merged by non-maximum suppression (only boxes of the same person are merged, not two overlapping people). A small tracker drops walking people, and a person must be followed for 0.4 s before they can count as seated; a cached tile box keeps the walking/still verdict it had when fresh, so a walker leaves no seated ghost. Each seated guest counts at one table; presence is held 1.2 s across detector dropouts, and the party size is the 70th percentile of the last 2 s, so one double-counted frame does not raise it. Tableware must be seen in two separate passes (the window stretches on slow devices); a lamp-sized "bowl", a "cup" much wider than tall (in pixels), and white paper are ignored, and cutlery alone never counts (a clean table is often laid with knives and forks before anyone sits). A plate needs a round rim (menus measured at most 0.53 on the clip, real glasses 0.66-1.0) found in the same place on two looks in a row. Tables are not judged until the person detector has loaded, and results of a loop that straddled a clip restart are dropped. Camera inputs use a 3 s seating dwell, a 10 s absence before "left", 4 s of leftover tableware before Dirty, 4 s without tableware before a Dirty table is clear, and a party seen for under 8 s is a passer-by, not a walk-away (the simulator keeps its own timings). When guests leave, a glass seen at any time after they were last seen still makes the table Dirty; a table cleared before they left goes Available without a 0-second "clean" in the KPIs. If a live camera stops delivering pictures for 3 s, the tables are held as they are instead of timing everyone out.
* **Analytics figures are a model, not customer data.** Assumptions are listed on `/analytics`. The Floor Simulator's live A/B (identical guest arrivals, AI vs. manual reaction times) measures the same mechanism.
* **The models and their weights.** COCO-SSD (`@tensorflow-models/coco-ssd`) loads from the public TF Hub / GCS host. After it, two accuracy models load in the background from Hugging Face, each pinned to one revision, and run on onnxruntime-web (MIT) in Web Workers so they never stall the video: RT-DETR R18 (Apache-2.0, 21 MB, 8-bit) finds the small and half-hidden guests COCO-SSD misses, at about 1 pass/s, with its own still-or-walking tracking; SigLIP2 base (Apache-2.0, 63 MB, 4-bit) compares each table crop, zero-shot, with fixed text descriptions of tables with food or drinks and of empty tables (`src/lib/tablePrompts.ts`, embedded offline with the model's own text encoder), because box detectors cannot name cups that small. The 8-bit SigLIP2 file computes wrongly under WebAssembly (cosine 0.85 to the Python result), so the 4-bit one is used; it matches the full model on the clip. A guest whose table hides their lower body (far side, facing the camera) is seated where their box ends on the table. No frames are sent anywhere. If any model can't load, the pipeline runs without it.
* **The agent session transcript round-trips through the browser**, which keeps the route stateless. It is a single-manager demo, so a production deployment should sign or store sessions server-side and add auth and rate limiting.
* **The audit chain** uses FNV-1a: it is tamper-*evident* in the UI, not cryptographically secure.
