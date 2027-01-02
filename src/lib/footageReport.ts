// Footage Report: what MejaVision measured on one recording, as a page an
// owner can keep. Pure: everything comes from what the camera pipeline
// already recorded (finished table visits, SLA alerts, the KPIs and the
// tables as they stood when the clip ended). Nothing is estimated here that
// the Command Center does not already show.

import { formatClock, formatIdr } from "./economics";
import type { Kpis, LiveTableInfo, SlaAlert, TableTurnEvent } from "./types";

export interface FootageReportInput {
  clipName: string | null;
  /** Seconds of footage analysed. */
  watchedSec: number;
  /** The clip played to its end (false: finished early, or a live source). */
  ended: boolean;
  /** Finished visits measured on this footage. */
  turns: TableTurnEvent[];
  alerts: SlaAlert[];
  tables: { id: string; name: string; live?: LiveTableInfo }[];
  kpis: Kpis;
  slaSec: number;
  resetTargetSec: number;
  /** Alert id → where it happened in the video (seconds). */
  alertVideoAt: Record<string, number>;
}

export interface TableRow {
  table: string;
  visits: number;
  avgWaitSec: number | null;
  maxWaitSec: number | null;
  avgStaySec: number | null;
  maxCleaningSec: number | null;
}

export interface ProblemMoment {
  id: string;
  table: string;
  kind: SlaAlert["kind"];
  /** Seconds into the video, when known. */
  atSec: number | null;
  thumb?: string;
  text: string;
}

export interface FootageReport {
  clipName: string | null;
  watchedSec: number;
  ended: boolean;
  tablesWatched: number;
  visits: number;
  served: number;
  walkaways: number;
  avgWaitSec: number | null;
  onTimePct: number | null;
  revenueIdr: number;
  lostIdr: number;
  slowest: { table: string; waitSec: number; ongoing: boolean } | null;
  dirtiest: { table: string; cleaningSec: number; ongoing: boolean } | null;
  tables: TableRow[];
  problems: ProblemMoment[];
  stillSeated: { table: string; guests: number; staySec: number; served: boolean }[];
  findings: string[];
}

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const max = (xs: number[]) => (xs.length ? Math.max(...xs) : null);
const clock = (sec: number) => formatClock(sec * 1000);
const mins = (sec: number) => `${Math.round(sec / 60)} min`;
const SEATED = new Set(["WAITING", "DINING", "AWAY_GRACE"]);

export function buildFootageReport(input: FootageReportInput): FootageReport {
  const { turns, tables, kpis, slaSec, resetTargetSec } = input;
  const served = turns.filter((t) => t.served);

  // Still at the table (or still dirty) when the footage stopped.
  const open = tables.filter((t) => t.live && SEATED.has(t.live.phase));
  const stillSeated = open.map((t) => ({
    table: t.name,
    guests: t.live!.occupantCount,
    staySec: t.live!.dwellSeconds,
    served: t.live!.phase === "DINING" || t.live!.hasFood,
  }));
  const stillWaiting = open.filter((t) => t.live!.phase === "WAITING" || (t.live!.phase === "AWAY_GRACE" && !t.live!.hasFood));
  const stillDirty = tables.filter((t) => t.live?.phase === "NEEDS_CLEANING");

  let slowest: FootageReport["slowest"] = null;
  for (const t of served) if (!slowest || t.waitSec > slowest.waitSec) slowest = { table: t.tableName, waitSec: t.waitSec, ongoing: false };
  for (const t of stillWaiting)
    if (!slowest || t.live!.dwellSeconds > slowest.waitSec) slowest = { table: t.name, waitSec: t.live!.dwellSeconds, ongoing: true };

  let dirtiest: FootageReport["dirtiest"] = null;
  for (const t of turns)
    if (t.cleaningSec > 0 && (!dirtiest || t.cleaningSec > dirtiest.cleaningSec)) dirtiest = { table: t.tableName, cleaningSec: t.cleaningSec, ongoing: false };
  for (const t of stillDirty)
    if (t.live!.cleaningSeconds > 0 && (!dirtiest || t.live!.cleaningSeconds > dirtiest.cleaningSec))
      dirtiest = { table: t.name, cleaningSec: t.live!.cleaningSeconds, ongoing: true };

  // One row per table: every zone watched, plus any table a visit names.
  const names = [...new Set([...tables.map((t) => t.name), ...turns.map((t) => t.tableName)])];
  const rows: TableRow[] = names
    .map((name) => {
      const mine = turns.filter((t) => t.tableName === name);
      const waits = mine.filter((t) => t.served).map((t) => t.waitSec);
      return {
        table: name,
        visits: mine.length,
        avgWaitSec: avg(waits),
        maxWaitSec: max(waits),
        avgStaySec: avg(mine.map((t) => t.waitSec + t.diningSec)),
        maxCleaningSec: max(mine.map((t) => t.cleaningSec).filter((s) => s > 0)),
      };
    })
    .sort((a, b) => a.table.localeCompare(b.table, undefined, { numeric: true }));

  const problems: ProblemMoment[] = input.alerts
    .map((a) => ({
      id: a.id,
      table: a.tableName,
      kind: a.kind,
      atSec: input.alertVideoAt[a.id] ?? null,
      thumb: a.thumb,
      text:
        a.kind === "WAIT_SLA"
          ? `${a.tableName}: guests waited longer than ${mins(slaSec)} for food or drinks.`
          : `${a.tableName}: table not cleaned within ${mins(resetTargetSec)} after guests left.`,
      createdAt: a.createdAt,
    }))
    .sort((a, b) => (a.atSec ?? Infinity) - (b.atSec ?? Infinity) || a.createdAt - b.createdAt)
    .map(({ createdAt: _c, ...p }) => p);

  const findings: string[] = [];
  if (!turns.length && !open.length && !stillDirty.length) {
    findings.push(
      tables.length
        ? "No finished table visits in this footage. Try a longer clip that shows guests arriving, eating and leaving."
        : "No finished table visits: no tables were found in this footage. Use a fixed camera that looks down at the tables.",
    );
  } else {
    if (slowest && slowest.waitSec > slaSec)
      findings.push(
        `${slowest.table} had the slowest service: guests waited ${clock(slowest.waitSec)} for food${slowest.ongoing ? " and were still waiting when the clip ended" : ""}. Your target is ${mins(slaSec)}.`,
      );
    else if (served.length || stillWaiting.length) findings.push(`No table waited longer than ${mins(slaSec)} for food. Service kept up.`);
    if (dirtiest && dirtiest.cleaningSec > resetTargetSec)
      findings.push(
        `${dirtiest.table} sat dirty for ${clock(dirtiest.cleaningSec)} before it was cleaned${dirtiest.ongoing ? " (still dirty at the end)" : ""}. That table could have seated new guests.`,
      );
    if (kpis.walkaways > 0)
      findings.push(
        `${kpis.walkaways} ${kpis.walkaways === 1 ? "party" : "parties"} left without being served: about ${formatIdr(kpis.lostRevenueIdr)} lost (est., at your average bill).`,
      );
  }
  // Guests were still at their tables, but no visit started and finished inside the clip.
  if (!findings.length)
    findings.push(
      `No visit started and finished inside this clip: ${open.length} ${open.length === 1 ? "table still had guests" : "tables still had guests"} when it ended. A longer clip (30 minutes or more) shows whole visits.`,
    );

  return {
    clipName: input.clipName,
    watchedSec: Math.round(input.watchedSec),
    ended: input.ended,
    tablesWatched: tables.length,
    visits: turns.length,
    served: served.length,
    walkaways: kpis.walkaways,
    avgWaitSec: avg(served.map((t) => t.waitSec)),
    onTimePct: kpis.slaTotal > 0 ? Math.round((kpis.slaMet / kpis.slaTotal) * 100) : null,
    revenueIdr: kpis.revenueIdr,
    lostIdr: kpis.lostRevenueIdr,
    slowest,
    dirtiest,
    tables: rows,
    problems,
    stillSeated,
    findings,
  };
}
