"use client";

// Top-down illustrated café for the 2D rush simulator. Everything drawn here
// mirrors the simulation: who sits where, what is on each table (menus while
// waiting to order, water while the kitchen cooks, plates while eating, dirty
// dishes after they leave), where each waiter is working, what is on the
// stove and at the pass, and who is waiting at the door.

import { memo, useId } from "react";
import type { DisplayStatus, ROI, SimScene, SimStage, TableState } from "@/lib/types";

export const SCENE_W = 1000;
export const SCENE_H = 640;

/** Dining area inside the room; table ROIs (0..1) are laid out within it. */
const DINING = { x: 40, y: 150, w: 920, h: 400 };

/** A table's ROI in fractions of the whole scene (for overlays positioned in %). */
export function toSceneRoi(roi: ROI): ROI {
  return {
    x: (DINING.x + roi.x * DINING.w) / SCENE_W,
    y: (DINING.y + roi.y * DINING.h) / SCENE_H,
    w: (roi.w * DINING.w) / SCENE_W,
    h: (roi.h * DINING.h) / SCENE_H,
  };
}

/** Table tops are drawn a little wider than their ROI (the ROI cell has room to spare). */
const TABLE_WIDEN = 1.16;

function box(roi: ROI) {
  const w = roi.w * DINING.w * TABLE_WIDEN;
  const cx = DINING.x + (roi.x + roi.w / 2) * DINING.w;
  return { x: cx - w / 2, y: DINING.y + roi.y * DINING.h, w, h: roi.h * DINING.h };
}

// ---------------------------------------------------------------------------
// Looks
// ---------------------------------------------------------------------------

const SHIRTS = ["#2563EB", "#DB2777", "#059669", "#F59E0B", "#7C3AED", "#0EA5E9", "#DC2626", "#65A30D", "#475569", "#EA580C"];
const SKIN = ["#F1C9A5", "#E0AC84", "#C68863", "#8D5A3B", "#F3D3B5"];
const HAIR = ["#2B1B12", "#4A3222", "#111827", "#8B5A2B", "#C9A66B", "#6B7280"];
const FOOD = ["#E07A2E", "#C2410C", "#65A30D", "#B45309", "#DC2626", "#CA8A04"];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
const pick = <T,>(arr: T[], key: string) => arr[hash(key) % arr.length];

/** A seated or standing person seen from above. `face` = 1 looks down the page, -1 up. */
function Person({ x, y, face, look, scale = 1 }: { x: number; y: number; face: 1 | -1; look: string; scale?: number }) {
  const shirt = pick(SHIRTS, look + "s");
  const skin = pick(SKIN, look + "k");
  const hair = pick(HAIR, look + "h");
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <ellipse cx={0} cy={-face * 1.5} rx={12.5} ry={8} fill={shirt} />
      <ellipse cx={-10} cy={face * 3} rx={3.2} ry={4.2} fill={skin} opacity={0.95} />
      <ellipse cx={10} cy={face * 3} rx={3.2} ry={4.2} fill={skin} opacity={0.95} />
      <circle cx={0} cy={face * 0.5} r={6.6} fill={hair} />
      <ellipse cx={0} cy={face * 4.2} rx={4.4} ry={2.4} fill={skin} />
    </g>
  );
}

function Chair({ x, y, face }: { x: number; y: number; face: 1 | -1 }) {
  return (
    <g>
      <rect x={x - 12} y={y - 11} width={24} height={22} rx={6} fill="#8A6A50" />
      <rect x={x - 13} y={y - face * 13 - 3} width={26} height={6} rx={3} fill="#5E4636" />
    </g>
  );
}

/** What sits in front of one guest, by service stage. */
function PlaceItems({ x, y, stage, look, face }: { x: number; y: number; stage: SimStage | "setting"; look: string; face: 1 | -1 }) {
  const glass = <circle cx={x + 11} cy={y - face * 2} r={3.6} fill="#DBEAFE" stroke="#93C5FD" strokeWidth={1} />;
  switch (stage) {
    case "setting":
      return <rect x={x - 6} y={y - 4} width={12} height={8} rx={1.5} fill="#FAFAF9" stroke="#E7E5E4" strokeWidth={0.8} />;
    case "needs_waiter":
    case "ordering":
      return (
        <g>
          <rect x={x - 6} y={y - 8} width={12} height={16} rx={1.5} fill="#7F1D1D" transform={`rotate(${(hash(look) % 20) - 10} ${x} ${y})`} />
          <rect x={x - 3.5} y={y - 4} width={7} height={1.2} fill="#FCD34D" transform={`rotate(${(hash(look) % 20) - 10} ${x} ${y})`} />
        </g>
      );
    case "in_kitchen":
    case "food_ready":
    case "serving":
      return (
        <g>
          <rect x={x - 6} y={y - 4} width={12} height={8} rx={1.5} fill="#FAFAF9" stroke="#E7E5E4" strokeWidth={0.8} />
          {glass}
        </g>
      );
    case "eating": {
      const food = pick(FOOD, look + "f");
      return (
        <g>
          <circle cx={x} cy={y} r={9} fill="#FFFFFF" stroke="#E5E7EB" strokeWidth={1.2} />
          <circle cx={x} cy={y} r={5.8} fill={food} />
          <circle cx={x - 2} cy={y - 1.5} r={1.8} fill="#84CC16" />
          <circle cx={x + 2.2} cy={y + 1.6} r={1.4} fill="#FEF3C7" />
          {glass}
        </g>
      );
    }
    case "needs_clearing":
    case "clearing": {
      const r = (hash(look) % 30) - 15;
      return (
        <g transform={`rotate(${r} ${x} ${y})`}>
          <circle cx={x + 2} cy={y + 1} r={8.5} fill="#F5F5F4" stroke="#D6D3D1" strokeWidth={1} />
          <circle cx={x + 4} cy={y - 1} r={1.6} fill="#A16207" />
          <circle cx={x - 1} cy={y + 3} r={1.2} fill="#78716C" />
          <path d={`M${x - 10} ${y - 6} l5 -2 l3 3 l-2 4 z`} fill="#FFFFFF" stroke="#E7E5E4" strokeWidth={0.6} />
          {stage === "needs_clearing" && <ellipse cx={x + 12} cy={y + 2} rx={4.5} ry={2.6} fill="#DBEAFE" stroke="#93C5FD" strokeWidth={0.8} />}
        </g>
      );
    }
    default:
      return null;
  }
}

/**
 * Trig results rounded to 2 decimals: the server (Node) and the browser can
 * differ in the last digit of Math.sin / Math.cos, which React reports as a
 * hydration mismatch.
 */
const r2 = (n: number) => Math.round(n * 100) / 100;

function Plant({ x, y, r = 16 }: { x: number; y: number; r?: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={r * 0.75} fill="#A8A29E" />
      {[0, 60, 120, 180, 240, 300].map((a) => (
        <circle key={a} cx={r2(x + Math.cos((a * Math.PI) / 180) * r * 0.45)} cy={r2(y + Math.sin((a * Math.PI) / 180) * r * 0.45)} r={r * 0.55} fill="#4D7C0F" opacity={0.9} />
      ))}
      <circle cx={x} cy={y} r={r * 0.42} fill="#65A30D" />
    </g>
  );
}

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

export interface SceneTable {
  t: TableState;
  disp: DisplayStatus;
  hex: string;
  label: string;
  timer: string;
  stage: SimStage | undefined;
  stageText: string;
  overdue: boolean;
}

interface Props {
  tables: SceneTable[];
  scene: SimScene | undefined;
  queueDepth: number;
  aiMode: boolean;
  selected: string | null;
  onTable: (id: string) => void;
}

/** Where a waiter stands to work at a table: at its short end, on the aisle side. */
function workSpot(b: { x: number; y: number; w: number; h: number }) {
  const left = b.x + b.w / 2 < SCENE_W / 2;
  return { x: left ? b.x + b.w + 22 : b.x - 22, y: b.y + b.h / 2 };
}

function FloorScene({ tables, scene, queueDepth, aiMode, selected, onTable }: Props) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const idWood = `fs-wood-${uid}`;
  const idTile = `fs-tile-${uid}`;
  const idTable = `fs-table-${uid}`;
  const idLamp = `fs-lamp-${uid}`;
  const byId = new Map(tables.map((s) => [s.t.id, s]));
  const waiters = scene?.waiters ?? [];
  const cooks = scene?.cooks ?? [null, null];
  const door = scene?.door ?? Array.from({ length: queueDepth }, () => 2);
  const atPass = tables.filter((s) => s.stage === "food_ready").length;
  const stoveSlots = Math.max(1, cooks.length);

  return (
    <svg
      viewBox={`0 0 ${SCENE_W} ${SCENE_H}`}
      className="block h-auto w-full min-w-[720px] select-none sm:min-w-0"
      role="img"
      aria-label="Restaurant floor plan, seen from above"
    >
      <defs>
        <pattern id={idWood} width="160" height="28" patternUnits="userSpaceOnUse">
          <rect width="160" height="28" fill="#E8D5B7" />
          <rect y="14" width="160" height="14" fill="#E3CEAD" />
          <path d="M0 13.5H160M0 27.5H160M100 0V14M40 14V28" stroke="#D2B990" strokeWidth="1" />
        </pattern>
        <pattern id={idTile} width="22" height="22" patternUnits="userSpaceOnUse">
          <rect width="22" height="22" fill="#E7E5E4" />
          <path d="M22 0H0V22" fill="none" stroke="#D6D3D1" strokeWidth="1" />
        </pattern>
        <linearGradient id={idTable} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#C08A5B" />
          <stop offset="1" stopColor="#A87447" />
        </linearGradient>
        <radialGradient id={idLamp}>
          <stop offset="0" stopColor="#FDBA74" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FDBA74" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Room shell and floors */}
      <rect width={SCENE_W} height={SCENE_H} fill="#D9D4CC" />
      <rect x={12} y={12} width={SCENE_W - 24} height={SCENE_H - 24} fill={`url(#${idWood})`} />
      <rect x={612} y={12} width={376} height={96} fill={`url(#${idTile})`} />

      {/* Windows on the left wall */}
      {[170, 300, 430].map((y) => (
        <rect key={y} x={6} y={y} width={8} height={90} rx={2} fill="#BFDBFE" stroke="#93C5FD" />
      ))}

      {/* Bar */}
      <rect x={20} y={18} width={270} height={20} rx={3} fill="#57534E" />
      {Array.from({ length: 14 }).map((_, i) => (
        <circle key={i} cx={34 + i * 18} cy={28} r={5} fill={["#16A34A", "#B45309", "#E5E7EB", "#7C2D12", "#0EA5E9"][i % 5]} opacity={0.9} />
      ))}
      <rect x={22} y={59} width={270} height={26} rx={6} fill="#000000" opacity={0.14} />
      <rect x={20} y={56} width={270} height={26} rx={6} fill="#6B4430" />
      <rect x={232} y={60} width={36} height={18} rx={3} fill="#A8A29E" />
      <circle cx={242} cy={69} r={3} fill="#292524" />
      <circle cx={258} cy={69} r={3} fill="#292524" />
      {Array.from({ length: 6 }).map((_, i) => (
        <circle key={i} cx={42 + i * 34} cy={100} r={9} fill="#44403C" stroke="#292524" strokeWidth={2} />
      ))}
      <text x={24} y={52} fill="#57534E" fontSize="10" fontWeight={700} letterSpacing="0.14em">BAR</text>

      <Plant x={330} y={40} />
      <Plant x={560} y={40} r={14} />

      {/* Kitchen */}
      <rect x={606} y={12} width={6} height={96} fill="#78716C" />
      <text x={624} y={30} fill="#57534E" fontSize="10" fontWeight={700} letterSpacing="0.14em">KITCHEN</text>
      <rect x={700} y={20} width={190} height={44} rx={6} fill="#374151" />
      {cooks.map((c, i) => {
        const cx = 700 + ((i + 0.5) * 190) / stoveSlots;
        return (
          <g key={i}>
            <circle cx={cx} cy={42} r={13} fill="none" stroke="#6B7280" strokeWidth={2.5} />
            {c && (
              <g>
                <circle cx={cx} cy={42} r={11} fill="#9CA3AF" stroke="#D1D5DB" strokeWidth={1.5} />
                <circle cx={cx} cy={42} r={7} fill="#F59E0B" opacity={0.85} />
                {[0, 1, 2].map((k) => (
                  <circle key={k} cx={cx - 5 + k * 5} cy={30} r={3} fill="#FFFFFF" opacity={0}>
                    <animate attributeName="cy" values="34;14" dur="1.6s" begin={`${k * 0.5}s`} repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0;0.6;0" dur="1.6s" begin={`${k * 0.5}s`} repeatCount="indefinite" />
                  </circle>
                ))}
              </g>
            )}
            {/* The cook at this burner */}
            <g transform={`translate(${cx} 84)`}>
              <ellipse cx={-10.5} cy={-5} rx={3.2} ry={4.4} fill={pick(SKIN, `cook${i}`)} />
              <ellipse cx={10.5} cy={-5} rx={3.2} ry={4.4} fill={pick(SKIN, `cook${i}`)} />
              <ellipse cx={0} cy={1} rx={13} ry={8.5} fill="#FFFFFF" stroke="#94A3B8" strokeWidth={1.2} />
              <path d="M-4 -5 L0 7 L4 -5" fill="none" stroke="#CBD5E1" strokeWidth={1} />
              {/* Chef's hat from above: a puffy white crown */}
              {[0, 72, 144, 216, 288].map((a) => (
                <circle key={a} cx={r2(Math.cos((a * Math.PI) / 180) * 4.2)} cy={r2(Math.sin((a * Math.PI) / 180) * 4.2)} r={4.3} fill="#FFFFFF" stroke="#94A3B8" strokeWidth={1} />
              ))}
              <circle cx={0} cy={0} r={4.6} fill="#FFFFFF" />
            </g>
          </g>
        );
      })}
      <rect x={920} y={24} width={60} height={70} rx={4} fill="#D6D3D1" />
      <rect x={932} y={36} width={36} height={24} rx={3} fill="#D97706" opacity={0.7} />
      {/* The pass, with heat lamps over dishes ready to go */}
      <rect x={612} y={104} width={376} height={18} rx={3} fill="#CBD5E1" stroke="#94A3B8" />
      {atPass > 0 && <ellipse cx={800} cy={113} rx={180} ry={26} fill={`url(#${idLamp})`} />}
      {Array.from({ length: Math.min(atPass * 2, 14) }).map((_, i) => (
        <g key={i}>
          <circle cx={640 + i * 24} cy={113} r={7.5} fill="#FFFFFF" stroke="#E5E7EB" />
          <circle cx={640 + i * 24} cy={113} r={4.6} fill={FOOD[i % FOOD.length]} />
        </g>
      ))}
      <text x={618} y={137} fill="#57534E" fontSize="9.5" fontWeight={700} letterSpacing="0.1em">
        {atPass > 0 ? `PASS · ${atPass} ${atPass === 1 ? "ORDER" : "ORDERS"} READY` : "PASS"}
      </text>

      {/* Entrance and the door queue */}
      <rect x={60} y={622} width={84} height={12} fill="#D9D4CC" />
      <path d="M62 626 A78 78 0 0 1 140 548" fill="none" stroke="#A8A29E" strokeDasharray="4 4" />
      <line x1={62} y1={626} x2={62} y2={548} stroke="#78716C" strokeWidth={3} />
      <rect x={158} y={574} width={34} height={22} rx={4} fill="#6B4430" />
      <text x={70} y={612} fill="#57534E" fontSize="10" fontWeight={700} letterSpacing="0.14em">ENTRANCE</text>
      <rect x={210} y={604} width={360} height={14} rx={4} fill="#8A6A50" opacity={0.85} />
      {door.slice(0, 7).map((g, i) => {
        const cx = 236 + i * 52;
        return (
          <g key={i}>
            {Array.from({ length: Math.min(g, 6) }).map((_, k) => (
              <Person key={k} x={cx + (k % 3) * 13 - 13} y={588 - Math.floor(k / 3) * 17} face={-1} look={`door-${i}-${k}-${g}`} scale={0.82} />
            ))}
          </g>
        );
      })}
      <text x={590} y={596} fill={door.length ? "#B45309" : "#78716C"} fontSize="11" fontWeight={700}>
        {door.length === 0 ? "No one waiting" : `${door.length} ${door.length === 1 ? "party" : "parties"} waiting${door.length > 7 ? ` (+${door.length - 7} outside)` : ""}`}
      </text>

      <Plant x={960} y={600} />
      <Plant x={920} y={606} r={12} />

      {/* Zone markers */}
      <text x={DINING.x + 38} y={DINING.y + DINING.h + 4} fill="#A8916F" fontSize="10" fontWeight={700} letterSpacing="0.16em">ZONE A</text>
      <text x={DINING.x + DINING.w - 38} y={DINING.y + DINING.h + 4} fill="#A8916F" fontSize="10" fontWeight={700} letterSpacing="0.16em" textAnchor="end">ZONE B</text>

      {/* Tables */}
      {tables.map((s) => {
        const { t } = s;
        const b = box(t.roi);
        const urgent = s.disp === "URGENT";
        const seated = t.status === "WAITING" || t.status === "URGENT" || t.status === "DINING";
        const guests = seated ? Math.max(1, t.guests) : 0;
        const party = `${t.id}-${t.personSince ?? t.waitStart ?? t.diningStart ?? 0}`;
        const stage: SimStage | "setting" =
          s.stage && s.stage !== "empty"
            ? s.stage
            : t.status === "DIRTY"
              ? "needs_clearing"
              : t.status === "DINING"
                ? "eating"
                : seated
                  ? "needs_waiter"
                  : "setting";
        const per = Math.ceil(t.seats / 2);
        const compact = b.h < 60;
        const isSel = selected === t.id;
        return (
          <g
            key={t.id}
            className="cursor-pointer outline-none"
            role="button"
            tabIndex={0}
            aria-label={`${t.name}: ${s.label}, ${s.timer}${s.stageText ? `, ${s.stageText}` : ""}`}
            onClick={() => onTable(t.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onTable(t.id);
              }
            }}
          >
            {/* Status rug */}
            <rect
              x={b.x - 12}
              y={b.y - 34}
              width={b.w + 24}
              height={b.h + 68}
              rx={18}
              fill={s.hex}
              fillOpacity={0.14}
              stroke={s.hex}
              strokeOpacity={isSel ? 1 : 0.7}
              strokeWidth={isSel ? 3.5 : urgent ? 3 : 2}
            >
              {urgent && <animate attributeName="fill-opacity" values="0.1;0.32;0.1" dur="1.1s" repeatCount="indefinite" />}
            </rect>

            {/* Chairs and the people on them */}
            {Array.from({ length: t.seats }).map((_, i) => {
              const top = i % 2 === 0;
              const k = Math.floor(i / 2);
              const cx = b.x + b.w * ((k + 1) / (per + 1));
              const cy = top ? b.y - 15 : b.y + b.h + 15;
              const face: 1 | -1 = top ? 1 : -1;
              return (
                <g key={i}>
                  <Chair x={cx} y={cy} face={face} />
                  {i < guests && <Person x={cx} y={cy} face={face} look={`${party}-${i}`} />}
                </g>
              );
            })}

            {/* Table top (flat offset shadow replaces expensive SVG feDropShadow filter) */}
            <rect x={b.x + 2} y={b.y + 3} width={b.w} height={b.h} rx={8} fill="#000000" opacity={0.14} />
            <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={8} fill={`url(#${idTable})`} stroke="#7C5532" strokeWidth={1.5} />
            <path d={`M${b.x + 8} ${b.y + b.h * 0.35}H${b.x + b.w - 8}M${b.x + 8} ${b.y + b.h * 0.68}H${b.x + b.w - 8}`} stroke="#9A6A3F" strokeOpacity={0.35} />

            {/* Place items for each seat: on the table edge in front of that chair */}
            {Array.from({ length: t.seats }).map((_, i) => {
              const top = i % 2 === 0;
              const k = Math.floor(i / 2);
              const cx = b.x + b.w * ((k + 1) / (per + 1));
              const cy = top ? b.y + 11 : b.y + b.h - 11;
              const has = stage === "setting" || stage === "needs_clearing" || stage === "clearing" ? i < (stage === "setting" ? t.seats : Math.max(guests, Math.min(t.seats, 2))) : i < guests;
              if (!has) return null;
              if (stage === "clearing" && i % 2 === 1) return null;
              return <PlaceItems key={i} x={cx} y={cy} stage={stage} look={`${party}-${i}`} face={top ? 1 : -1} />;
            })}

            {/* Name and timer, then the stage (or status) */}
            {(() => {
              const lw = b.w - 14;
              const lh = compact ? 21 : 34;
              const lx = b.x + 7;
              const ly = b.y + (b.h - lh) / 2;
              const sub = s.stageText || s.label;
              return (
                <g pointerEvents="none">
                  <rect x={lx} y={ly} width={lw} height={lh} rx={6} fill="#FFFFFF" fillOpacity={0.94} stroke={s.hex} strokeOpacity={0.6} />
                  <circle cx={lx + 8} cy={ly + 10} r={3.4} fill={s.hex} />
                  <text x={lx + 14.5} y={ly + 14} fill="#18181B" fontSize="11.5" fontWeight={700}>
                    {t.name}
                  </text>
                  <text x={lx + lw - 6} y={ly + 14} fill={s.overdue ? "#B91C1C" : s.hex} fontSize="12.5" fontWeight={800} textAnchor="end" fontFamily="ui-monospace, monospace">
                    {s.timer}
                  </text>
                  {!compact && (
                    <text x={lx + 8} y={ly + 28.5} fill={s.overdue ? "#B91C1C" : "#52525B"} fontSize="9.5" fontWeight={s.overdue || !s.stageText ? 700 : 500}>
                      {sub}
                    </text>
                  )}
                </g>
              );
            })()}

            {/* AI world: the camera has already alerted staff that this table needs someone */}
            {aiMode && (stage === "needs_waiter" || stage === "food_ready" || stage === "needs_clearing") && (
              <g transform={`translate(${b.x + 4} ${b.y + 4})`} pointerEvents="none">
                <circle r={9} fill="#14B8A6" opacity={0.35}>
                  <animate attributeName="r" values="9;17;9" dur="1.4s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.45;0;0.45" dur="1.4s" repeatCount="indefinite" />
                </circle>
                <circle r={9} fill="#0D9488" stroke="#FFFFFF" strokeWidth={1.5} />
                <path d="M-4 2.5 Q-4 -4.5 0 -4.5 Q4 -4.5 4 2.5 L5 3.6 H-5 Z" fill="#FFFFFF" />
                <circle cx={0} cy={5} r={1.4} fill="#FFFFFF" />
              </g>
            )}

            {(t.kitchenPriority !== "normal" || t.voucher) && (
              <text x={b.x + b.w + 6} y={b.y - 6} fontSize="13" textAnchor="end" pointerEvents="none">
                {t.kitchenPriority !== "normal" ? "🔥" : ""}
                {t.voucher ? "🎟️" : ""}
              </text>
            )}
          </g>
        );
      })}

      {/* Waiters: free ones stand by the pass; busy ones work at their table */}
      {waiters.map((w, i) => {
        const target = w ? byId.get(w.table) : undefined;
        const pos = target ? workSpot(box(target.t.roi)) : { x: 790 + i * 30, y: 138 };
        return (
          <g
            key={i}
            style={{ transform: `translate(${pos.x}px, ${pos.y}px)`, transition: "transform 650ms cubic-bezier(.4,0,.2,1)" }}
            pointerEvents="none"
          >
            <ellipse cx={-11} cy={3} rx={3.2} ry={4.4} fill={pick(SKIN, `waiter${i}`)} />
            <ellipse cx={11} cy={3} rx={3.2} ry={4.4} fill={pick(SKIN, `waiter${i}`)} />
            <ellipse cx={0} cy={0} rx={13} ry={8.5} fill="#111827" />
            <rect x={-6} y={-2} width={12} height={8} rx={2} fill="#F8FAFC" opacity={0.9} />
            <circle cx={0} cy={-1} r={6.6} fill="#1F2937" />
            {aiMode && <circle cx={8} cy={-5} r={2.4} fill="#14B8A6" stroke="#FFFFFF" strokeWidth={0.8} />}
            {w?.kind === "order" && <rect x={11} y={-3} width={9} height={11} rx={1} fill="#FFFFFF" stroke="#A1A1AA" strokeWidth={0.8} />}
            {w?.kind === "deliver" && (
              <g>
                <circle cx={15} cy={2} r={9} fill="#9CA3AF" stroke="#6B7280" />
                <circle cx={12} cy={0} r={3.6} fill="#E07A2E" stroke="#FFFFFF" />
                <circle cx={18} cy={4} r={3.6} fill="#65A30D" stroke="#FFFFFF" />
              </g>
            )}
            {w?.kind === "clear" && <rect x={9} y={-4} width={16} height={12} rx={2} fill="#6B7280" stroke="#4B5563" />}
          </g>
        );
      })}

      {/* Ceiling cameras: only in the AI-assisted world */}
      {aiMode &&
        [
          [DINING.x + 20, DINING.y - 2, 1],
          [DINING.x + DINING.w - 20, DINING.y - 2, -1],
          [DINING.x + 20, DINING.y + DINING.h - 6, 1],
          [DINING.x + DINING.w - 20, DINING.y + DINING.h - 6, -1],
        ].map(([x, y, dir], i) => (
          <g key={i} pointerEvents="none">
            <path d={`M${x} ${y} L${x + dir * 230} ${y + (i < 2 ? 140 : -140)} L${x + dir * 120} ${y + (i < 2 ? 210 : -210)} Z`} fill="#14B8A6" opacity={0.05} />
            <circle cx={x} cy={y} r={7} fill="#F4F4F5" stroke="#14B8A6" strokeWidth={2} />
            <circle cx={x} cy={y} r={2.6} fill="#18181B" />
          </g>
        ))}
    </svg>
  );
}

export default memo(FloorScene);
