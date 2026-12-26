"use client";

import { useState } from "react";
import {
  ArrowRight,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Clock,
  RotateCcw,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { formatIdr } from "@/lib/economics";
import {
  formatSignedIdr,
  formatSlaFraction,
  interventionLabel,
} from "@/lib/timeMachine/analysis";
import { formatShiftClock } from "@/lib/timeMachine/scenarios";
import type {
  BranchComparison,
  LastChanceResult,
  SavedComparisonRecipe,
  ShiftScenario,
} from "@/lib/timeMachine/types";

interface Props {
  scenario: ShiftScenario;
  comparison: BranchComparison;
  cursorSec: number;
  selectedPartyId: string | null;
  lastChance: LastChanceResult | null;
  scanningLastChance: boolean;
  scanProgress: number;
  savedRecipes: SavedComparisonRecipe[];
  onSelectParty: (partyId: string) => void;
  onSeek: (sec: number) => void;
  onRunLastChance: () => void;
  onCancelLastChance: () => void;
  onPreviewLastChanceAt: (sec: number) => void;
  onTryAnotherDecision: () => void;
  onSwitchShift: () => void;
  onSaveRecipe: (name: string) => void;
  onLoadRecipe: (recipe: SavedComparisonRecipe) => void;
  onDeleteRecipe: (id: string) => void;
}

export default function OutcomeComparisonCard({
  scenario,
  comparison,
  cursorSec,
  selectedPartyId,
  lastChance,
  scanningLastChance,
  scanProgress,
  savedRecipes,
  onSelectParty,
  onSeek,
  onRunLastChance,
  onCancelLastChance,
  onPreviewLastChanceAt,
  onTryAnotherDecision,
  onSwitchShift,
  onSaveRecipe,
  onLoadRecipe,
  onDeleteRecipe,
}: Props) {
  const [calcOpen, setCalcOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [recipeName, setRecipeName] = useState("");

  const orig = comparison.original;
  const alt = comparison.alternate;
  const net = comparison.estimatedNetBenefitIdr;

  const badgeTone =
    net > 0
      ? "border-emerald-300 bg-emerald-50 text-emerald-950"
      : net < 0
        ? "border-red-300 bg-red-50 text-red-950"
        : "border-[#DFDAD2] bg-[#F6F6F4] text-[#18181B]";

  const focusedParty =
    comparison.partyComparisons.find((p) => p.partyId === selectedPartyId) ??
    comparison.partiesHelped[0] ??
    comparison.partiesDisplaced[0] ??
    comparison.partyComparisons.find((p) => p.partyId === scenario.featuredTargetPartyId) ??
    comparison.partyComparisons[0];

  const isAtShiftEnd = cursorSec >= scenario.durationSec;

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#DFDAD2] bg-white p-3.5">
      {/* Prominent Signed Headline */}
      <div className={`rounded-xl border p-3.5 ${badgeTone}`}>
        <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.09em] opacity-80">
          <span>Final shift totals (20:30) · What if</span>
          <span className="font-mono">
            Cut {formatShiftClock(comparison.cutSec, scenario.startMinutes)}
          </span>
        </div>
        <h2 className="mt-1 font-display text-xl font-bold tracking-tight">
          {comparison.headline}
        </h2>
        <p className="mt-1 text-xs leading-relaxed opacity-95">{comparison.summary}</p>
        {!isAtShiftEnd && (
          <p className="mt-1.5 text-[10.5px] font-medium opacity-80">
            Playhead is at {formatShiftClock(cursorSec, scenario.startMinutes)}; totals below show
            final 20:30 shift outcomes.
          </p>
        )}
      </div>

      {/* Paired Final Comparison Table */}
      <div className="overflow-x-auto rounded-xl border border-[#DFDAD2]">
        <table className="w-full text-[11px] sm:text-xs">
          <thead>
            <tr className="border-b border-[#DFDAD2] bg-[#F6F6F4] text-[10px] font-semibold text-[#6E6761] sm:text-[10.5px]">
              <th className="px-2 py-1.5 text-left">Final 20:30 metric</th>
              <th className="px-1.5 py-1.5 text-right">Original</th>
              <th className="px-2 py-1.5 text-right text-[#18181B]">Your decision</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFECE7] font-mono tabular-nums">
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Guests lost
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">{orig.guestsLost}</td>
              <td className="px-2.5 py-1.5 text-right font-bold text-[#18181B]">{alt.guestsLost}</td>
            </tr>
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Parties lost
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">{orig.partiesLost}</td>
              <td className="px-2.5 py-1.5 text-right font-bold text-[#18181B]">
                {alt.partiesLost}
              </td>
            </tr>
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Est. lost sales
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">
                {formatIdr(orig.lostSalesIdr)}
              </td>
              <td className="px-2.5 py-1.5 text-right font-bold text-[#18181B]">
                {formatIdr(alt.lostSalesIdr)}
              </td>
            </tr>
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Added payroll
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">{formatIdr(0)}</td>
              <td className="px-2.5 py-1.5 text-right font-bold text-[#EA580C]">
                {formatIdr(alt.addedPayrollIdr)}
              </td>
            </tr>
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Service ≤ 12 min
              </td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right text-[#6E6761]">
                {formatSlaFraction(orig.slaMet, orig.firstDeliveries)}
              </td>
              <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-semibold text-[#18181B]">
                {formatSlaFraction(alt.slaMet, alt.firstDeliveries)}
                {comparison.slaDeltaPp !== null && comparison.slaDeltaPp !== 0 && (
                  <span className="ml-1 text-[10px] text-[#6E6761]">
                    ({comparison.slaDeltaPp > 0 ? `+${comparison.slaDeltaPp}` : comparison.slaDeltaPp} pp)
                  </span>
                )}
              </td>
            </tr>
            <tr>
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#262321]">
                Remaining queue
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">
                {orig.remainingQueueParties}
              </td>
              <td className="px-2.5 py-1.5 text-right font-semibold text-[#18181B]">
                {alt.remainingQueueParties}
              </td>
            </tr>
            <tr className="bg-[#F6F6F4]/60">
              <td className="px-2.5 py-1.5 font-sans text-[11.5px] font-medium text-[#4E4844]">
                Completed revenue (separate)
              </td>
              <td className="px-2 py-1.5 text-right text-[#6E6761]">
                {formatIdr(orig.completedRevenueIdr)}
              </td>
              <td className="px-2.5 py-1.5 text-right font-semibold text-[#262321]">
                {formatIdr(alt.completedRevenueIdr)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Follow a Party (matched by stable party ID across both timelines) */}
      <div className="space-y-2 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#18181B]">
            <Users className="h-3.5 w-3.5 text-[#EA580C]" />
            Follow a party across timelines
          </span>
        </div>

        <div className="flex flex-wrap gap-1">
          {comparison.partyComparisons.map((pc) => {
            const active = focusedParty?.partyId === pc.partyId;
            return (
              <button
                key={pc.partyId}
                type="button"
                onClick={() => onSelectParty(pc.partyId)}
                className={`rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
                  active
                    ? "border-[#18181B] bg-[#18181B] text-white"
                    : pc.outcome === "helped"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                      : pc.outcome === "displaced"
                        ? "border-red-300 bg-red-50 text-red-900"
                        : "border-[#DFDAD2] bg-white text-[#4E4844]"
                }`}
              >
                {pc.partyId} ({pc.guests})
              </button>
            );
          })}
        </div>

        {focusedParty && (
          <div className="space-y-1.5 rounded-xl border border-[#DFDAD2] bg-white p-2.5 text-[11.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[#18181B]">
                {focusedParty.partyId} · {focusedParty.guests} guests (arrived{" "}
                {formatShiftClock(focusedParty.arrivedAtSec, scenario.startMinutes)})
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  focusedParty.outcome === "helped"
                    ? "bg-emerald-50 text-emerald-800"
                    : focusedParty.outcome === "displaced"
                      ? "bg-red-50 text-red-800"
                      : "bg-[#EFECE7] text-[#4E4844]"
                }`}
              >
                {focusedParty.outcome}
              </span>
            </div>
            <p className="text-[11px] text-[#4E4844]">{focusedParty.note}</p>
            <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[10.5px]">
              <div className="rounded-lg bg-[#F6F6F4] p-2">
                <div className="font-sans text-[10px] font-bold text-[#6E6761]">Original</div>
                <div className="mt-0.5 text-[#18181B]">
                  {focusedParty.original.seatedAtSec !== null
                    ? `${focusedParty.original.tableId?.replace(/^T/, "Meja ")} @ ${formatShiftClock(focusedParty.original.seatedAtSec, scenario.startMinutes)}`
                    : focusedParty.original.walkedAtSec !== null
                      ? `Walked @ ${formatShiftClock(focusedParty.original.walkedAtSec, scenario.startMinutes)}`
                      : "Waiting"}
                </div>
              </div>
              <div className="rounded-lg bg-[#FFF4EC]/70 p-2">
                <div className="font-sans text-[10px] font-bold text-[#9A3412]">Your decision</div>
                <div className="mt-0.5 text-[#18181B]">
                  {focusedParty.alternate.seatedAtSec !== null
                    ? `${focusedParty.alternate.tableId?.replace(/^T/, "Meja ")} @ ${formatShiftClock(focusedParty.alternate.seatedAtSec, scenario.startMinutes)}`
                    : focusedParty.alternate.walkedAtSec !== null
                      ? `Walked @ ${formatShiftClock(focusedParty.alternate.walkedAtSec, scenario.startMinutes)}`
                      : "Waiting"}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Signature Feature: Find Last Chance ("How late could I have acted?") */}
      <div className="space-y-2 rounded-xl border border-[#EA580C]/35 bg-[#FFF4EC]/40 p-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-[#18181B]">
              How late could I have acted?
            </div>
            <div className="text-[10.5px] text-[#6E6761]">
              Timing under this simulation’s rules · Scans 19:28:00–19:32:00
            </div>
          </div>
          {!scanningLastChance ? (
            <button
              type="button"
              onClick={onRunLastChance}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl bg-[#18181B] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#EA580C]"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Find last chance</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onCancelLastChance}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-xl border border-[#DFDAD2] bg-white px-2.5 py-1 text-xs font-semibold text-[#18181B]"
            >
              <X className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </button>
          )}
        </div>

        {scanningLastChance && (
          <div className="space-y-1">
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#EFECE7]">
              <div
                className="h-full rounded-full bg-[#EA580C]"
                style={{ width: `${Math.round(scanProgress * 100)}%` }}
              />
            </div>
            <div className="font-mono text-[10.5px] text-[#6E6761]">
              Scanning whole seconds… {Math.round(scanProgress * 100)}%
            </div>
          </div>
        )}

        {lastChance && !scanningLastChance && (
          <div className="space-y-2 rounded-xl border border-[#DFDAD2] bg-white p-2.5 text-xs">
            <p className="leading-snug text-[#262321]">{lastChance.summaryText}</p>

            {/* Just in time vs One second too late previews */}
            {lastChance.justInTimeSec !== null && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onPreviewLastChanceAt(lastChance.justInTimeSec!)}
                  className="rounded-xl border border-emerald-300 bg-emerald-50 p-2 text-left transition-colors hover:bg-emerald-100"
                >
                  <div className="text-[10px] font-bold uppercase text-emerald-800">
                    Just in time
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-emerald-950">
                    {formatShiftClock(lastChance.justInTimeSec, scenario.startMinutes)}
                  </div>
                  {lastChance.justInTimeComparison && (
                    <div className="font-mono text-[10.5px] font-semibold text-emerald-900">
                      {formatSignedIdr(lastChance.justInTimeComparison.estimatedNetBenefitIdr)}
                    </div>
                  )}
                </button>

                {lastChance.oneSecondTooLateSec !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      if (lastChance.oneSecondTooLateComparison) {
                        onPreviewLastChanceAt(lastChance.oneSecondTooLateSec!);
                      } else {
                        onSeek(lastChance.oneSecondTooLateSec!);
                      }
                    }}
                    className="rounded-xl border border-red-300 bg-red-50 p-2 text-left transition-colors hover:bg-red-100"
                  >
                    <div className="text-[10px] font-bold uppercase text-red-800">
                      One second too late
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-red-950">
                      {formatShiftClock(lastChance.oneSecondTooLateSec, scenario.startMinutes)}
                    </div>
                    <div className="font-mono text-[10.5px] font-semibold text-red-900">
                      {lastChance.oneSecondTooLateComparison
                        ? formatSignedIdr(lastChance.oneSecondTooLateComparison.estimatedNetBenefitIdr)
                        : "Too late to dispatch"}
                    </div>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Primary Action Row: Try another decision / Next shift */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onTryAnotherDecision}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#EA580C] px-3 py-2 text-xs font-bold text-white hover:bg-[#C2410C]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Try another decision</span>
        </button>
        <button
          type="button"
          onClick={onSwitchShift}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#18181B] bg-white px-3 py-2 text-xs font-bold text-[#18181B] hover:bg-[#EFECE7]"
        >
          <span>Next shift</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Expandable How We Calculated This + Save Local Comparison */}
      <div className="space-y-1.5 border-t border-[#EFECE7] pt-2 text-xs">
        <button
          type="button"
          aria-expanded={calcOpen}
          onClick={() => setCalcOpen((v) => !v)}
          className="flex w-full items-center justify-between py-1 font-semibold text-[#4E4844] hover:text-[#18181B]"
        >
          <span>How we calculated this</span>
          {calcOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
        {calcOpen && (
          <div className="space-y-1 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-2.5 text-[11px] leading-relaxed text-[#4E4844]">
            <p>
              <strong className="text-[#18181B]">Estimated net benefit:</strong>{" "}
              {formatIdr(orig.lostSalesIdr)} (original lost sales) − {formatIdr(alt.lostSalesIdr)}{" "}
              (alternate lost sales) − {formatIdr(alt.addedPayrollIdr)} (added payroll) ={" "}
              <strong className="text-[#18181B]">{formatSignedIdr(net)}</strong>.
            </p>
            <p>
              Each lost guest is modeled at Rp85.000. Completed checks are shown separately and never
              added to avoided losses. First-service SLA counts qualifying incoming parties served
              within 12 minutes (opening diners excluded).
            </p>
          </div>
        )}

        <button
          type="button"
          aria-expanded={saveOpen}
          onClick={() => setSaveOpen((v) => !v)}
          className="flex w-full items-center justify-between py-1 font-semibold text-[#4E4844] hover:text-[#18181B]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Bookmark className="h-3.5 w-3.5" />
            Saved local comparisons ({savedRecipes.length})
          </span>
          {saveOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        {saveOpen && (
          <div className="space-y-2 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const label =
                  recipeName.trim() ||
                  `${scenario.id === "friday-missed-four-top" ? "Friday" : "Saturday"} ${formatShiftClock(comparison.cutSec, scenario.startMinutes)} · ${interventionLabel(scenario, comparison.intervention)}`;
                onSaveRecipe(label);
                setRecipeName("");
              }}
              className="flex gap-1.5"
            >
              <input
                type="text"
                maxLength={60}
                value={recipeName}
                onChange={(e) => setRecipeName(e.target.value)}
                placeholder="Name this local comparison…"
                className="min-w-0 flex-1 rounded-lg border border-[#DFDAD2] bg-white px-2.5 py-1.5 text-xs text-[#18181B]"
              />
              <button
                type="submit"
                className="shrink-0 rounded-lg bg-[#18181B] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#EA580C]"
              >
                Save
              </button>
            </form>

            {savedRecipes.length > 0 && (
              <ul className="space-y-1">
                {savedRecipes.map((rec) => (
                  <li
                    key={rec.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#EFECE7] bg-white px-2.5 py-1.5 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => onLoadRecipe(rec)}
                      className="min-w-0 flex-1 truncate text-left font-semibold text-[#18181B] hover:text-[#EA580C]"
                    >
                      <Clock className="mr-1 inline h-3 w-3 text-[#6E6761]" />
                      {rec.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteRecipe(rec.id)}
                      aria-label={`Remove ${rec.name}`}
                      className="rounded p-1 text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
