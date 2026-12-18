// The live camera overlay, drawn on its own <canvas> at the display's frame
// rate (independent of inference). Pure drawing: everything it shows comes
// in as arguments.

import type { OverlayDet, SurfaceView } from "@/lib/cv/cvEngine";
import { apronOf, centroid, quadFromRoi, type Quad } from "@/lib/cv/geometry";
import { STATUS_META } from "@/lib/status";
import type { LiveTableInfo, TableState } from "@/lib/types";
import { GROUP_META, displayLabel, type VisionGroup } from "@/lib/visionClasses";
import { CLEAN_HEX, cleanLabel, isCleanGuest, placeLabel, type Rect, type ViewMode } from "./cleanView";

export const PHASE_TEXT: Record<LiveTableInfo["phase"], string> = {
  EMPTY: "Empty",
  SEATING_PENDING: "Seating…",
  WAITING: "Waiting",
  DINING: "Dining",
  AWAY_GRACE: "Away…",
  NEEDS_CLEANING: "Needs cleaning",
};
export const SEVERITY_HEX = { ok: "#10B981", warn: "#F59E0B", alert: "#EF4444" } as const;

/** MM:SS under an hour, H:MM:SS after. */
export const mmss = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${String(m).padStart(2, "0")}:${ss}`;
};

/** "2 Guests • Food • 3 Utensils" (or "Stay 18:40 • 2 Utensils" while it needs cleaning). */
export function liveCounts(l: LiveTableInfo, guests = l.occupantCount): string {
  const parts: (string | null)[] = [];
  if (l.phase === "NEEDS_CLEANING") parts.push(l.finalStaySeconds !== null ? `Stay ${mmss(l.finalStaySeconds)}` : null);
  else parts.push(guests ? `${guests} ${guests === 1 ? "Guest" : "Guests"}` : null);
  parts.push(l.hasFood ? (l.plated && !l.utensilCount ? "Dish" : "Food") : null);
  parts.push(l.utensilCount ? `${l.utensilCount} ${l.utensilCount === 1 ? "Utensil" : "Utensils"}` : null);
  parts.push(l.personalCount ? `${l.personalCount} Personal` : null);
  return parts.filter(Boolean).join(" • ");
}

/** The timer the pill shows big: the cleaning timer while the table needs cleaning, else the stay. */
export const mainSeconds = (l: LiveTableInfo) => (l.phase === "NEEDS_CLEANING" ? l.cleaningSeconds : l.dwellSeconds);

export interface OverlayArgs {
  cr: { x: number; y: number; w: number; h: number };
  mirror: boolean;
  tables: TableState[];
  dets: OverlayDet[];
  show: Record<VisionGroup, boolean>;
  /** Clean View (zones, one label per table, guest brackets) or Debug CV (every raw detection with its score). */
  view: ViewMode;
  selected: string | null;
  editing: boolean;
  /** + Add Table: the rectangle being dragged out. */
  draft?: Quad | null;
  coarse: boolean;
  surface: (id: string) => SurfaceView | undefined;
}

export const quadOf = (t: TableState): Quad => t.quad ?? quadFromRoi(t.roi);

export function drawOverlay(ctx: CanvasRenderingContext2D, a: OverlayArgs) {
  const { cr, mirror: M } = a;
  const X = (x: number) => cr.x + (M ? 1 - x : x) * cr.w;
  const RX = (x: number, w: number) => cr.x + (M ? 1 - x - w : x) * cr.w;
  const Y = (y: number) => cr.y + y * cr.h;
  const narrow = cr.w < 640;

  if (a.draft) {
    const q = a.draft;
    ctx.save();
    ctx.beginPath();
    q.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))));
    ctx.closePath();
    ctx.fillStyle = "rgba(250,250,250,0.12)";
    ctx.fill();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = "#FAFAFA";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
  if (a.view === "clean" && !a.editing) return drawClean(ctx, a, X, RX, Y, narrow);

  // ---- detections ----
  if (a.view === "debug") {
    ctx.font = "600 10px ui-sans-serif, system-ui";
    for (const d of a.dets) {
      if (!a.show[d.group]) continue;
      const plated = d.label === "plated_item";
      const hex = GROUP_META[d.group].hex;
      const bx = RX(d.x, d.w),
        by = Y(d.y),
        bw = d.w * cr.w,
        bh = d.h * cr.h;
      const person = d.group === "person";
      const dashed = (person && !d.seated) || d.group === "personal" || plated;
      ctx.save();
      ctx.globalAlpha = d.coasting ? 0.5 : 1;
      ctx.strokeStyle = hex;
      ctx.lineWidth = d.group === "table" || (person && d.seated) ? 2 : 1.25;
      if (dashed) ctx.setLineDash([4, 3]);
      ctx.strokeRect(bx, by, bw, bh);
      ctx.setLineDash([]);
      const name = person ? (d.seated ? `Guest ${d.trackId ?? ""}`.trim() : "Passerby / Staff") : plated ? "Unclassed dish" : displayLabel(d.label);
      const tag = plated ? name : `${name} ${Math.round(d.score * 100)}%`;
      // Phones: labels on tables and the things on them only; people and chairs keep their boxes.
      const skip = narrow && (person || d.group === "chair");
      if (!skip && (bw > 18 || d.group !== "person")) {
        const tw = ctx.measureText(tag).width + 6;
        const ty = by - 13 >= cr.y ? by - 13 : by;
        ctx.fillStyle = hex;
        ctx.globalAlpha = (d.coasting ? 0.5 : 1) * 0.9;
        ctx.fillRect(bx, ty, tw, 13);
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#06080d";
        ctx.fillText(tag, bx + 3, ty + 10);
      }
      ctx.restore();
    }
  }

  // ---- table zones ----
  const many = a.tables.length > 4 || narrow;
  for (const t of a.tables) {
    const q = quadOf(t);
    const m = STATUS_META[t.status];
    const sel = t.id === a.selected;
    const path = (pts: { x: number; y: number }[]) => {
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))));
      ctx.closePath();
    };
    ctx.save();
    path(q);
    ctx.fillStyle = m.hex + (a.editing ? "33" : "22");
    ctx.fill();
    ctx.strokeStyle = a.editing ? "#FAFAFA" : m.hex;
    ctx.lineWidth = sel ? 3 : 2;
    ctx.stroke();
    // Crowded (many zones, or a phone): only the selected zone gets handles and text.
    const full = a.editing && (sel || (!many && !a.selected));
    if (full || sel) {
      // The seating apron: where this table's guests are looked for.
      path(apronOf(q));
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = (a.editing ? "#FAFAFA" : m.hex) + "88";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (a.editing && !full) {
      const c = centroid(q);
      const num = t.name.replace(/\D/g, "") || t.name;
      ctx.font = "700 11px ui-sans-serif, system-ui";
      const tw = ctx.measureText(num).width;
      ctx.fillStyle = "rgba(9,9,11,0.75)";
      ctx.fillRect(X(c.x) - tw / 2 - 4, Y(c.y) - 8, tw + 8, 16);
      ctx.fillStyle = "#FAFAFA";
      ctx.fillText(num, X(c.x) - tw / 2, Y(c.y) + 4);
    }
    if (full) {
      const r = a.coarse ? 9 : 6;
      for (const p of q) {
        ctx.beginPath();
        ctx.arc(X(p.x), Y(p.y), r, 0, Math.PI * 2);
        ctx.fillStyle = sel ? "#22D3EE" : "#FAFAFA";
        ctx.fill();
        ctx.strokeStyle = "#09090B";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      const c = centroid(q);
      ctx.font = "700 12px ui-sans-serif, system-ui";
      const tw = ctx.measureText(t.name).width;
      ctx.fillStyle = "rgba(9,9,11,0.8)";
      ctx.fillRect(X(c.x) - tw / 2 - 5, Y(c.y) - 9, tw + 10, 18);
      ctx.fillStyle = "#FAFAFA";
      ctx.fillText(t.name, X(c.x) - tw / 2, Y(c.y) + 4);
      const sv = a.surface(t.id);
      if (sv) {
        ctx.font = "500 10px ui-sans-serif, system-ui";
        const st = sv.hasReference ? `surface ${Math.round(sv.score * 100)}%` : "no empty reference";
        ctx.fillStyle = "rgba(9,9,11,0.7)";
        const sw = ctx.measureText(st).width;
        ctx.fillRect(X(c.x) - sw / 2 - 4, Y(c.y) + 11, sw + 8, 14);
        ctx.fillStyle = "#D4D4D8";
        ctx.fillText(st, X(c.x) - sw / 2, Y(c.y) + 22);
      }
    }
    ctx.restore();
    if (a.editing) continue;

    let top = Infinity;
    let left = Infinity;
    let right = -Infinity;
    for (let i = 0; i < q.length; i++) {
      const sx = X(q[i].x);
      const sy = Y(q[i].y);
      if (sy < top) top = sy;
      if (sx < left) left = sx;
      if (sx > right) right = sx;
    }
    const l = t.live;
    if (l && !many) drawPill(ctx, cr, t.name, l, (left + right) / 2, top, narrow);
    else drawTag(ctx, cr, t, l, left, top, narrow);
  }
}

/** Clean View: status-coloured zones, a one-line label per table, brackets for seated guests, a dot for food. */
function drawClean(
  ctx: CanvasRenderingContext2D,
  a: OverlayArgs,
  X: (x: number) => number,
  RX: (x: number, w: number) => number,
  Y: (y: number) => number,
  narrow: boolean,
) {
  const { cr } = a;
  const zones = a.tables.map((t) => {
    const q = quadOf(t);
    const xs = q.map((p) => X(p.x)),
      ys = q.map((p) => Y(p.y));
    const box: Rect = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    return { t, q, box, hex: CLEAN_HEX[t.status] };
  });

  // Zones: a thin border in the status colour over a light tint, so the table and guests stay visible.
  for (const { t, q, hex } of zones) {
    const sel = t.id === a.selected;
    ctx.save();
    ctx.beginPath();
    q.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))));
    ctx.closePath();
    ctx.fillStyle = hex + "1F"; // ~12%
    ctx.fill();
    ctx.strokeStyle = hex;
    ctx.lineWidth = sel ? 2.5 : 1.5;
    ctx.stroke();
    ctx.restore();
  }

  // Seated guests: corner brackets only, no text.
  ctx.save();
  ctx.strokeStyle = GROUP_META.person.hex;
  ctx.lineWidth = 1.5;
  for (const d of a.dets) {
    if (!isCleanGuest(d)) continue;
    const bx = RX(d.x, d.w),
      by = Y(d.y),
      bw = d.w * cr.w,
      bh = d.h * cr.h;
    const k = Math.max(4, Math.min(10, Math.min(bw, bh) * 0.25));
    ctx.globalAlpha = d.coasting ? 0.45 : 0.9;
    ctx.beginPath();
    for (const [cx, cy, sx, sy] of [
      [bx, by, 1, 1],
      [bx + bw, by, -1, 1],
      [bx, by + bh, 1, -1],
      [bx + bw, by + bh, -1, -1],
    ]) {
      ctx.moveTo(cx + sx * k, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * k);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Food on a table: one small dot in the middle of its zone.
  for (const { t, q } of zones) {
    if (!t.live?.hasFood || t.live.phase === "EMPTY") continue;
    const c = centroid(q);
    ctx.save();
    ctx.beginPath();
    ctx.arc(X(c.x), Y(c.y), 4, 0, Math.PI * 2);
    ctx.fillStyle = GROUP_META.food.hex;
    ctx.fill();
    ctx.strokeStyle = "#FAFAFA";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  // Labels last, on top; upper tables first, and none on top of another.
  const taken: Rect[] = [];
  ctx.font = "600 11px ui-sans-serif, system-ui";
  for (const { t, box, hex } of [...zones].sort((p, q) => p.box.y - q.box.y)) {
    const text = cleanLabel(t, narrow);
    const w = ctx.measureText(text).width + 22,
      h = 18;
    const r = placeLabel(box, w, h, cr, taken);
    taken.push(r);
    ctx.save();
    ctx.fillStyle = "rgba(9,9,11,0.78)";
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, 9);
    ctx.fill();
    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.arc(r.x + 9, r.y + h / 2, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FAFAFA";
    ctx.fillText(text, r.x + 16, r.y + 12.5);
    ctx.restore();
  }
}

/** Big HUD pill: name, timer, phase badge, counts; coloured by how late the table is. */
function drawPill(ctx: CanvasRenderingContext2D, cr: OverlayArgs["cr"], name: string, l: LiveTableInfo, cx: number, top: number, narrow: boolean) {
  const idle = l.phase === "EMPTY" || l.phase === "SEATING_PENDING";
  const hex = idle ? "#A1A1AA" : SEVERITY_HEX[l.severity];
  const head = `${name}  ${mmss(mainSeconds(l))}`;
  const badge = PHASE_TEXT[l.phase];
  const sub = narrow ? "" : liveCounts(l);
  ctx.font = "700 12px ui-sans-serif, system-ui";
  const headW = ctx.measureText(head).width;
  ctx.font = "700 10px ui-sans-serif, system-ui";
  const badgeW = ctx.measureText(badge).width + 10;
  ctx.font = "500 10px ui-sans-serif, system-ui";
  const subW = sub ? ctx.measureText(sub).width : 0;
  const pw = Math.max(headW + badgeW + 22, subW + 16);
  const ph = sub ? 36 : 22;
  const px = Math.min(Math.max(cr.x + 2, cx - pw / 2), cr.x + cr.w - pw - 2);
  const py = top - ph - 4 >= cr.y ? top - ph - 4 : top + 4;
  ctx.save();
  ctx.fillStyle = "rgba(9,9,11,0.82)";
  ctx.beginPath();
  ctx.roundRect(px, py, pw, ph, 8);
  ctx.fill();
  ctx.strokeStyle = hex;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = hex;
  ctx.beginPath();
  ctx.arc(px + 9, py + 11, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = "700 12px ui-sans-serif, system-ui";
  ctx.fillStyle = "#FAFAFA";
  ctx.fillText(head, px + 17, py + 15);
  ctx.fillStyle = hex;
  ctx.beginPath();
  ctx.roundRect(px + pw - badgeW - 5, py + 4, badgeW, 14, 7);
  ctx.fill();
  ctx.font = "700 10px ui-sans-serif, system-ui";
  ctx.fillStyle = "#06080d";
  ctx.fillText(badge, px + pw - badgeW, py + 14.5);
  if (sub) {
    ctx.font = "500 10px ui-sans-serif, system-ui";
    ctx.fillStyle = "#D4D4D8";
    ctx.fillText(sub, px + 8, py + 30);
  }
  ctx.restore();
}

/** Compact tag for crowded views (Demo CCTV's 10 tables) and phones: number, phase, timer. */
function drawTag(ctx: CanvasRenderingContext2D, cr: OverlayArgs["cr"], t: TableState, l: LiveTableInfo | undefined, left: number, top: number, narrow: boolean) {
  const num = t.name.replace(/\D/g, "") || t.name;
  const m = STATUS_META[t.status];
  const hex = l && !(l.phase === "EMPTY" || l.phase === "SEATING_PENDING") ? SEVERITY_HEX[l.severity] : m.hex;
  const label = narrow || !l ? num : `${num} · ${PHASE_TEXT[l.phase].toUpperCase()} ${mmss(mainSeconds(l))}`;
  ctx.font = "700 11px ui-sans-serif, system-ui";
  const tw = ctx.measureText(label).width + 10;
  const lx = Math.min(Math.max(cr.x, left), cr.x + cr.w - tw);
  const ly = top - 17 >= cr.y ? top - 17 : top + 1;
  ctx.fillStyle = hex;
  ctx.fillRect(lx, ly, tw, 17);
  ctx.fillStyle = "#06080d";
  ctx.fillText(label, lx + 5, ly + 12);
}
