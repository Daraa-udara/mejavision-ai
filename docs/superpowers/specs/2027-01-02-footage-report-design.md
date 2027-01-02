# Footage Report (replaces the "Your camera" tab)

## Why
In a judging room, the Live Camera tab pointed a laptop webcam at people, not tables. It needed hand-drawn zones and left nothing behind once you closed it. Every restaurant already has CCTV recordings. Footage Report lets an owner drop in one of their own clips. MejaVision watches it with the same on-device AI and hands back a one-page report they can keep.

## Goals
- The Command Center tab "Your camera" becomes "Footage report". Its first screen asks for a recording (drop zone plus "Choose video").
- While the clip plays: a progress bar and a running tally.
- When the clip ends, or when "Finish report now" is pressed, a report appears:
  - headline numbers: visits, average wait for food, served on time, money lost to walk-outs (est.)
  - three plain-language findings
  - a per-table table
  - problem moments, each with its snapshot and the time in the video
  - anyone still seated when the clip ended
- The report can be printed or saved as a PDF (browser print, report only).
- The live camera, IP stream and screen share stay as secondary inputs in the Input menu. "Finish report" works on them too (a "report so far").

## Non-goals
- No upload: everything stays in the browser, as before.
- No faster-than-real-time processing. The timers run on the engine clock, so the clip plays at 1×. A note says so.
- No saved report history.
- No landing-page changes (Daraa-udara's area).

## Approaches considered
1. **Report built on the existing camera pipeline (picked).** Reuse the video-file input, auto-scan and the engine's turn records and SLA alerts. A pure `buildFootageReport()` turns them into the report. This is the least engine risk and is testable.
2. A separate `/report` page with its own player. It duplicates VisionMonitor wiring and adds a seventh nav item.
3. An offline frame-by-frame pass (seek and detect) for speed. It needs a new engine clock and is a big change right before judging.

## Design
- `src/lib/footageReport.ts`: `buildFootageReport(input)` is pure, with tests in `footageReport.test.ts`.
- `floorEngine.startFootage()`: a new session (no tables, empty KPIs, events, this source's turns and alerts). It marks the input as a recording, so the clock stops while the clip is paused or has ended, as the demo's does. `floorEngine.stopFootage()` clears the flag.
- VisionMonitor takes a `report` prop (webcam mode):
  - The default input is "Video file". The clip plays once (no loop) and saved zones are not restored for a new clip (auto-scan finds the tables).
  - The ended or finish state shows `<FootageReportView>` below the video.
  - Alert snapshots get the video time when they are first seen.
- The dashboard tab label, icon, hint and status chip change. Print CSS prints only `.print-report`.

## Builder's calls
- The wait average counts served visits only.
- Walk-outs and money lost come from the same KPIs as the Command Center, so the numbers match.
- Snapshots are the 160 px alert thumbnails already captured.
