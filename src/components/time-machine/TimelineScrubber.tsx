"use client";

import {
  ChevronLeft,
  ChevronRight,
  FastForward,
  GitBranch,
  Pause,
  Play,
  SkipForward,
} from "lucide-react";
import { formatShiftClock, formatShiftClockShort } from "@/lib/timeMachine/scenarios";
import type {
  BranchComparison,
  LastChanceResult,
  ShiftEvent,
  ShiftScenario,
  ShiftTrace,
} from "@/lib/timeMachine/types";

interface Props {
  scenario: ShiftScenario;
  originalTrace: ShiftTrace;
  alternateTrace: ShiftTrace | null;
  comparison: BranchComparison | null;
  lastChance: LastChanceResult | null;
  cursorSec: number;
  playing: boolean;
  speed: 30 | 60 | 120;
  onSeek: (sec: number) => void;
  onTogglePlay: () => void;
  onChangeSpeed: (speed: 30 | 60 | 120) => void;
  onJumpFirstDiff: () => void;
  onJumpEnd: () => void;
}

const KEY_EVENT_KINDS = new Set<ShiftEvent["kind"]>([
  "DOOR_WALKAWAY",
  "SEATED_WALKAWAY",
  "INTERVENTION_APPLIED",
  "WORKER_ADDED",
  "TABLE_CLEANED",
]);

export default function TimelineScrubber({
  scenario,
  originalTrace,
  alternateTrace,
  comparison,
  lastChance,
  cursorSec,
  playing,
  speed,
  onSeek,
  onTogglePlay,
  onChangeSpeed,
  onJumpFirstDiff,
  onJumpEnd,
}: Props) {
  const duration = scenario.durationSec;
  const pctOf = (sec: number) => `${Math.max(0, Math.min(100, (sec / duration) * 100))}%`;

  const origLosses = originalTrace.events.filter(
    (e) => e.kind === "DOOR_WALKAWAY" || e.kind === "SEATED_WALKAWAY",
  );
  const altLosses = alternateTrace
    ? alternateTrace.events.filter(
        (e) => e.kind === "DOOR_WALKAWAY" || e.kind === "SEATED_WALKAWAY",
      )
    : [];

  // Synchronized list of key shift moments for accessible click-to-jump (never crowded)
  const keyMoments = (alternateTrace ?? originalTrace).events
    .filter(
      (e) =>
        KEY_EVENT_KINDS.has(e.kind) ||
        (e.kind === "SEATED" && (e.partyId === "P04" || e.partyId === "P05" || e.partyId === "P06")),
    )
    .slice(0, 8);

  return (
    <div className="space-y-2.5 rounded-2xl border border-[#DFDAD2] bg-white p-3.5">
      {/* Top Transport Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={playing ? "Pause shift replay" : "Play shift replay"}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#18181B] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#EA580C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C]"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{playing ? "Pause" : "Play"}</span>
          </button>

          {/* 1m and 1s Step Controls */}
          <div className="inline-flex items-center rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, cursorSec - 60))}
              title="Step back 1 minute"
              className="min-h-[34px] rounded-lg px-2 text-[#4E4844] hover:bg-white hover:text-[#18181B]"
            >
              −1m
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, cursorSec - 1))}
              title="Step back 1 second"
              className="inline-flex min-h-[34px] items-center rounded-lg px-1.5 text-[#4E4844] hover:bg-white hover:text-[#18181B]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              1s
            </button>
            <span className="px-2 font-mono text-xs font-bold tabular-nums text-[#18181B]">
              {formatShiftClock(cursorSec, scenario.startMinutes)}
            </span>
            <button
              type="button"
              onClick={() => onSeek(Math.min(duration, cursorSec + 1))}
              title="Step forward 1 second"
              className="inline-flex min-h-[34px] items-center rounded-lg px-1.5 text-[#4E4844] hover:bg-white hover:text-[#18181B]"
            >
              1s
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.min(duration, cursorSec + 60))}
              title="Step forward 1 minute"
              className="min-h-[34px] rounded-lg px-2 text-[#4E4844] hover:bg-white hover:text-[#18181B]"
            >
              +1m
            </button>
          </div>
        </div>

        {/* Speed + Quick Jump Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            className="inline-flex rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-0.5 text-[11px] font-mono font-semibold"
            role="group"
            aria-label="Playback speed"
          >
            {([30, 60, 120] as const).map((sp) => (
              <button
                key={sp}
                type="button"
                aria-pressed={speed === sp}
                onClick={() => onChangeSpeed(sp)}
                className={`min-h-[32px] rounded-lg px-2 transition-colors ${
                  speed === sp ? "bg-[#18181B] text-white" : "text-[#4E4844] hover:text-[#18181B]"
                }`}
              >
                {sp}×
              </button>
            ))}
          </div>

          {comparison?.firstDifferenceSec !== null && comparison?.firstDifferenceSec !== undefined && (
            <button
              type="button"
              onClick={onJumpFirstDiff}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#EA580C]/40 bg-[#FFF4EC] px-2.5 py-1 text-[11px] font-bold text-[#9A3412] hover:bg-[#EA580C] hover:text-white"
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>First difference</span>
            </button>
          )}

          <button
            type="button"
            onClick={onJumpEnd}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#DFDAD2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#18181B] hover:border-[#6E6761]"
          >
            <SkipForward className="h-3.5 w-3.5" />
            <span>20:30 final</span>
          </button>
        </div>
      </div>

      {/* Dual Aligned Visual Tracks + Accessible Range Scrubber */}
      <div className="space-y-1.5 pt-1">
        {/* Track 1: Original Shift (charcoal) */}
        <div className="flex items-center gap-2">
          <span className="w-24 shrink-0 text-[10.5px] font-bold text-[#18181B]">
            Original shift
          </span>
          <div className="relative h-3 flex-1 rounded-full bg-[#EFECE7]">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-[#18181B]/25"
              style={{ width: pctOf(cursorSec) }}
            />
            {origLosses.map((ev) => (
              <button
                key={ev.seq}
                type="button"
                onClick={() => onSeek(ev.sec)}
                style={{ left: pctOf(ev.sec) }}
                title={`Original loss: ${ev.partyId} at ${formatShiftClock(ev.sec, scenario.startMinutes)}`}
                className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#DC2626]"
              />
            ))}
            {/* Playhead */}
            <div
              className="pointer-events-none absolute top-1/2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#18181B]"
              style={{ left: pctOf(cursorSec) }}
            />
          </div>
        </div>

        {/* Track 2: Your Decision (orange) — shown when branched */}
        {alternateTrace && (
          <div className="flex items-center gap-2">
            <span className="w-24 shrink-0 text-[10.5px] font-bold text-[#EA580C]">
              Your decision
            </span>
            <div className="relative h-3 flex-1 rounded-full bg-[#EFECE7]">
              {/* Shared past prefix */}
              {alternateTrace.cutSec !== null && (
                <div
                  className="absolute inset-y-0 left-0 rounded-l-full bg-[#18181B]/20"
                  style={{ width: pctOf(alternateTrace.cutSec) }}
                />
              )}
              {/* Branched future */}
              {alternateTrace.cutSec !== null && cursorSec > alternateTrace.cutSec && (
                <div
                  className="absolute inset-y-0 rounded-r-full bg-[#EA580C]/45"
                  style={{
                    left: pctOf(alternateTrace.cutSec),
                    width: `${Math.max(0, ((cursorSec - alternateTrace.cutSec) / duration) * 100)}%`,
                  }}
                />
              )}
              {/* Last chance rescue intervals (if scanned) */}
              {lastChance?.intervals.map((iv, idx) => (
                <div
                  key={idx}
                  title={`Rescue window: ${formatShiftClock(iv.startSec, scenario.startMinutes)}–${formatShiftClock(iv.endSec, scenario.startMinutes)}`}
                  className="absolute inset-y-0 rounded-full bg-emerald-500/75"
                  style={{
                    left: pctOf(iv.startSec),
                    width: `${Math.max(0.6, ((iv.endSec - iv.startSec + 1) / duration) * 100)}%`,
                  }}
                />
              ))}
              {/* Cut marker */}
              {alternateTrace.cutSec !== null && (
                <button
                  type="button"
                  onClick={() => onSeek(alternateTrace.cutSec!)}
                  style={{ left: pctOf(alternateTrace.cutSec) }}
                  title={`Decision point: ${formatShiftClock(alternateTrace.cutSec, scenario.startMinutes)}`}
                  className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2 border-white bg-[#EA580C]"
                />
              )}
              {/* Alternate losses */}
              {altLosses.map((ev) => (
                <button
                  key={ev.seq}
                  type="button"
                  onClick={() => onSeek(ev.sec)}
                  style={{ left: pctOf(ev.sec) }}
                  title={`What-if loss: ${ev.partyId} at ${formatShiftClock(ev.sec, scenario.startMinutes)}`}
                  className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#DC2626]"
                />
              ))}
              {/* Playhead */}
              <div
                className="pointer-events-none absolute top-1/2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#EA580C]"
                style={{ left: pctOf(cursorSec) }}
              />
            </div>
          </div>
        )}

        {/* Accessible Range Slider (keyboard arrows scrub by 1s; Shift+Arrow steps by 60s) */}
        <div className="pl-26">
          <input
            type="range"
            min={0}
            max={duration}
            step={1}
            value={cursorSec}
            aria-label="Shift timeline scrubber"
            aria-valuetext={`${formatShiftClock(cursorSec, scenario.startMinutes)} of 20:30:00`}
            onChange={(e) => onSeek(Number(e.target.value))}
            onKeyDown={(e) => {
              if (e.shiftKey && e.key === "ArrowLeft") {
                e.preventDefault();
                onSeek(Math.max(0, cursorSec - 60));
              } else if (e.shiftKey && e.key === "ArrowRight") {
                e.preventDefault();
                onSeek(Math.min(duration, cursorSec + 60));
              }
            }}
            className="h-5 w-full cursor-pointer accent-[#EA580C]"
          />
          <div className="flex justify-between font-mono text-[10px] text-[#6E6761]">
            <span>{formatShiftClockShort(0, scenario.startMinutes)}</span>
            <span>19:30</span>
            <span>20:00</span>
            <span>{formatShiftClockShort(duration, scenario.startMinutes)}</span>
          </div>
        </div>
      </div>

      {/* Synchronized Key-Moments Strip (accessible alternative to crowded markers) */}
      {keyMoments.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[#EFECE7] pt-2">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#6E6761]">
            <FastForward className="h-3 w-3" />
            Key moments:
          </span>
          {keyMoments.map((ev) => {
            const isLoss = ev.kind === "DOOR_WALKAWAY" || ev.kind === "SEATED_WALKAWAY";
            const active = Math.abs(cursorSec - ev.sec) <= 2;
            return (
              <button
                key={ev.seq}
                type="button"
                onClick={() => onSeek(ev.sec)}
                className={`rounded-lg border px-2 py-0.5 font-mono text-[10.5px] font-semibold transition-colors ${
                  active
                    ? "border-[#18181B] bg-[#18181B] text-white"
                    : isLoss
                      ? "border-red-300 bg-red-50 text-red-800 hover:bg-red-100"
                      : "border-[#DFDAD2] bg-[#F6F6F4] text-[#262321] hover:border-[#6E6761]"
                }`}
              >
                {formatShiftClock(ev.sec, scenario.startMinutes)}{" "}
                {ev.partyId ?? ev.tableId ?? ev.workerId ?? ""}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
