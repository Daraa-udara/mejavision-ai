// Accuracy scorecard: compares what the AI decided on the demo clip with the
// answer key in cafeTruth.ts. Pure functions, no browser needed.
//
// The "expected" status timeline is the SAME state machine and camera
// timings fed with the answer key instead of detections, i.e. what the app
// would show with perfect eyesight. So the status score measures perception
// errors, not the (deliberate) delays of the rules themselves.

import { createTable, stepTable, type SMConfig } from "../stateMachine";
import type { FloorEventKind, TableObservation, TableStatus } from "../types";
import { CLIP_END, inIntervals, type TruthTable } from "./cafeTruth";

export interface FrameTable {
  key: string;
  name: string;
  status: TableStatus;
  personCount: number;
  tableware: boolean;
}
export interface FrameRecord {
  t: number;
  tables: FrameTable[];
}
export interface EventRecord {
  t: number;
  key: string;
  kind: FloorEventKind;
}

export interface TableScore {
  key: string;
  name: string;
  note: string;
  /** % of moments the status matched (within the tolerance). */
  status: number;
  /** % of judgeable moments "someone seated" matched; null if never judgeable. */
  occupancy: number | null;
  /** % of judgeable moments "food or drink" matched. */
  food: number | null;
  expected: string;
  actual: string;
  mistakes: string[];
}

export interface ScoreReport {
  /** Headline: mean status score over tables, 0-100. */
  overall: number;
  occupancy: number;
  food: number;
  falseDirty: number;
  falseWalkaways: number;
  falseSeated: number;
  tables: TableScore[];
  moments: { label: string; expectedT: number; actualT: number | null }[];
  frames: number;
  toleranceS: number;
}

export function truthObservation(tt: TruthTable, t: number): TableObservation {
  const occ = inIntervals(t, tt.occupied);
  const food = inIntervals(t, tt.food);
  return {
    personPresent: occ,
    personCount: occ ? 1 : 0,
    tablewarePresent: food,
    tablewareLabels: food ? ["cup"] : [],
    plateScore: 0,
  };
}

/** Status over time with perfect eyesight: the answer key run through the state machine. */
export function expectedTimeline(truth: TruthTable[], cfg: SMConfig, dt = 0.1, end = CLIP_END) {
  const out = new Map<string, { t: number; status: TableStatus }[]>();
  for (const tt of truth) {
    let table = createTable(tt.key, tt.key, "A", { x: 0, y: 0, w: 0.1, h: 0.1 }, 0);
    const series: { t: number; status: TableStatus }[] = [];
    for (let i = 0; i * dt <= end + 1e-9; i++) {
      const t = i * dt;
      table = stepTable(table, truthObservation(tt, t), t * 1000, cfg).table;
      series.push({ t, status: table.status });
    }
    out.set(tt.key, series);
  }
  return out;
}

const LABEL: Record<TableStatus, string> = {
  AVAILABLE: "Available",
  WAITING: "Waiting",
  URGENT: "Urgent",
  DINING: "Dining",
  DIRTY: "Dirty",
};

/** "Available 0-3 s → Dining 3-35 s" */
export function summarize(series: { t: number; status: TableStatus }[]): string {
  const parts: string[] = [];
  let start = 0;
  for (let i = 1; i <= series.length; i++) {
    if (i === series.length || series[i].status !== series[start].status) {
      const a = series[start].t;
      const b = i < series.length ? series[i].t : series[i - 1].t;
      if (b - a >= 0.5 || parts.length === 0 || i === series.length) parts.push(`${LABEL[series[start].status]} ${a.toFixed(0)}-${b.toFixed(0)}s`);
      start = i;
    }
  }
  return parts.join(" → ");
}

const pct = (ok: number, n: number) => (n ? Math.round((ok / n) * 1000) / 10 : null);

export function scoreRun(
  truth: TruthTable[],
  frames: FrameRecord[],
  events: EventRecord[],
  cfg: SMConfig,
  toleranceS = 2,
  /** End of the clip the answer key describes (seconds). */
  end = CLIP_END,
): ScoreReport {
  const expected = expectedTimeline(truth, cfg, 0.1, end);
  const at = (key: string, t: number) => {
    const s = expected.get(key)!;
    return s[Math.max(0, Math.min(s.length - 1, Math.round(t / 0.1)))].status;
  };
  const allowed = (key: string, t: number) => {
    const set = new Set<TableStatus>();
    for (let u = Math.max(0, t - toleranceS); u <= t + toleranceS + 1e-9; u += 0.1) set.add(at(key, u));
    return set;
  };

  const tables: TableScore[] = [];
  let falseDirty = 0;
  let falseSeated = 0;
  for (const tt of truth) {
    const rows = frames.map((f) => ({ t: f.t, r: f.tables.find((x) => x.key === tt.key) })).filter((x) => x.r);
    if (!rows.length) continue;
    const name = rows[0].r!.name;
    let sOk = 0;
    let oOk = 0, oN = 0, fOk = 0, fN = 0;
    const mistakes: string[] = [];
    let wrongSince: number | null = null;
    let wrongAs: TableStatus | null = null;
    const flush = (t: number) => {
      if (wrongSince !== null && t - wrongSince >= 1) {
        mistakes.push(`${LABEL[wrongAs!]} at ${wrongSince.toFixed(1)}-${t.toFixed(1)}s (should be ${LABEL[at(tt.key, wrongSince)]})`);
      }
      wrongSince = null;
      wrongAs = null;
    };
    for (const { t, r } of rows) {
      if (allowed(tt.key, t).has(r!.status)) {
        sOk++;
        flush(t);
      } else if (wrongAs !== r!.status) {
        flush(t);
        wrongSince = t;
        wrongAs = r!.status;
      }
      if (!inIntervals(t, tt.unknownOccupied)) {
        oN++;
        if (r!.personCount > 0 === inIntervals(t, tt.occupied)) oOk++;
      }
      if (!inIntervals(t, tt.unknownFood)) {
        fN++;
        if (r!.tableware === inIntervals(t, tt.food)) fOk++;
      }
    }
    flush(rows[rows.length - 1].t);

    const actualSeries = rows.map(({ t, r }) => ({ t, status: r!.status }));
    // Entering DIRTY where the answer key has no DIRTY anywhere near.
    for (let i = 1; i < actualSeries.length; i++) {
      const { t, status } = actualSeries[i];
      if (status === "DIRTY" && actualSeries[i - 1].status !== "DIRTY" && !allowed(tt.key, t).has("DIRTY")) falseDirty++;
    }
    if (!tt.occupied.length) falseSeated += events.filter((e) => e.key === tt.key && e.kind === "SEATED").length;

    tables.push({
      key: tt.key,
      name,
      note: tt.note,
      status: pct(sOk, rows.length) ?? 0,
      occupancy: pct(oOk, oN),
      food: pct(fOk, fN),
      expected: summarize(expected.get(tt.key)!),
      actual: summarize(actualSeries),
      mistakes,
    });
  }

  // Key moments: every change of status in the answer key after warm-up.
  const moments: ScoreReport["moments"] = [];
  for (const tt of truth) {
    const s = expected.get(tt.key)!;
    for (let i = 1; i < s.length; i++) {
      if (s[i].status === s[i - 1].status || s[i].t < 5) continue;
      const name = tables.find((x) => x.key === tt.key)?.name ?? tt.key;
      const target = s[i].status;
      const hit = frames.find(
        (f) => f.t >= s[i].t - toleranceS && f.tables.find((x) => x.key === tt.key)?.status === target,
      );
      moments.push({ label: `${name} → ${LABEL[target]}`, expectedT: s[i].t, actualT: hit ? hit.t : null });
    }
  }

  const mean = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null);
    return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : 0;
  };
  return {
    overall: mean(tables.map((t) => t.status)),
    occupancy: mean(tables.map((t) => t.occupancy)),
    food: mean(tables.map((t) => t.food)),
    falseDirty,
    falseWalkaways: events.filter((e) => e.kind === "WALKAWAY").length,
    falseSeated,
    tables,
    moments,
    frames: frames.length,
    toleranceS,
  };
}
