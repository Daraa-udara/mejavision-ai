"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Flame, RefreshCw, Zap } from "lucide-react";
import { formatIdr } from "@/lib/economics";
import {
  CHAOS_CONSTANTS,
  DEFAULT_SELECTION,
  EXTREME_SELECTION,
  INCIDENT_CATALOG,
  formatIncidentPreview,
  formatScenarioName,
  isExtremeMode,
  isFridayMeltdown,
  type ChaosSelection,
  type IncidentId,
} from "@/lib/chaos/scenarios";

interface Props {
  selection: ChaosSelection;
  budgetLimitIdr: number;
  seed: number;
  onChangeSelection: (next: ChaosSelection) => void;
  onChangeBudget: (limitIdr: number) => void;
  onNewSeed: () => void;
  onInject: () => void;
}

export default function ChaosControlsPanel({
  selection,
  budgetLimitIdr,
  seed,
  onChangeSelection,
  onChangeBudget,
  onNewSeed,
  onInject,
}: Props) {
  const [detailsOpen, setDetailsOpen] = useState(false);

  const activeCount = Object.values(selection).filter(Boolean).length;
  const canInject = activeCount > 0;
  const fridayActive = isFridayMeltdown(selection);
  const extremeActive = isExtremeMode(selection);
  const preview = formatIncidentPreview(selection);
  const scenarioTitle = formatScenarioName(selection);

  const toggleIncident = (id: IncidentId) => {
    onChangeSelection({ ...selection, [id]: !selection[id] });
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#DFDAD2] bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#EA580C]">
            Step 1 · Select Crisis
          </span>
          <h2 className="mt-0.5 font-display text-base font-bold tracking-tight text-[#18181B]">
            {scenarioTitle}
          </h2>
        </div>
        <span className="rounded-full border border-[#DFDAD2] bg-[#F6F6F4] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#4E4844]">
          Seed #{seed}
        </span>
      </div>

      {/* Quick Scenario Presets */}
      <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Crisis presets">
        <button
          type="button"
          onClick={() => onChangeSelection({ ...DEFAULT_SELECTION })}
          className={`flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] ${
            fridayActive
              ? "border-[#18181B] bg-[#18181B] text-white"
              : "border-[#DFDAD2] bg-[#F6F6F4] text-[#262321] hover:border-[#6E6761]"
          }`}
        >
          <Flame className={`h-3.5 w-3.5 ${fridayActive ? "text-[#EA580C]" : "text-[#6E6761]"}`} />
          <span>Friday Meltdown</span>
        </button>
        <button
          type="button"
          onClick={() => onChangeSelection({ ...EXTREME_SELECTION })}
          className={`flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] ${
            extremeActive
              ? "border-[#18181B] bg-[#18181B] text-white"
              : "border-[#DFDAD2] bg-[#F6F6F4] text-[#262321] hover:border-[#6E6761]"
          }`}
        >
          <Zap className={`h-3.5 w-3.5 ${extremeActive ? "text-[#EA580C]" : "text-[#6E6761]"}`} />
          <span>Extreme mode</span>
        </button>
      </div>

      {/* Individual Incident Toggles */}
      <div className="space-y-1.5" role="group" aria-label="Toggle incidents">
        {INCIDENT_CATALOG.map((item) => {
          const checked = selection[item.id];
          return (
            <button
              key={item.id}
              type="button"
              role="switch"
              aria-checked={checked}
              onClick={() => toggleIncident(item.id)}
              className={`flex w-full items-start justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] ${
                checked
                  ? "border-[#EA580C]/60 bg-[#FFF4EC]/70 text-[#18181B]"
                  : "border-[#DFDAD2] bg-white text-[#4E4844] hover:border-[#8C847D]"
              }`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-[#18181B]">{item.label}</span>
                  <span className="font-mono text-[11px] font-medium text-[#6E6761]">
                    · {item.shortEffect}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-[#4E4844]">{item.detail}</p>
              </div>
              <span
                aria-hidden
                className={`mt-0.5 inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  checked ? "bg-[#EA580C]" : "bg-[#DFDAD2]"
                }`}
              >
                <span
                  className={`h-3 w-3 rounded-full bg-white transition-transform ${
                    checked ? "translate-x-3" : "translate-x-0"
                  }`}
                />
              </span>
            </button>
          );
        })}
      </div>

      {/* Live Preview Strip */}
      <div
        className={`rounded-xl border px-3 py-2 text-xs font-medium ${
          canInject
            ? "border-[#DFDAD2] bg-[#F6F6F4] text-[#262321]"
            : "border-amber-300 bg-amber-50 text-amber-900"
        }`}
      >
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6761]">
          Injection preview
        </span>
        <div className="mt-0.5 font-semibold">{preview}</div>
      </div>

      {/* Extra Payroll Limit */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4]/70 px-3 py-2">
        <div>
          <div className="text-xs font-semibold text-[#18181B]">Extra payroll limit</div>
          <div className="text-[11px] text-[#6E6761]">30-min runner costs Rp14.000</div>
        </div>
        <div className="inline-flex rounded-lg border border-[#DFDAD2] bg-white p-0.5" role="group" aria-label="Extra payroll limit">
          {CHAOS_CONSTANTS.budgetOptions.map((limit) => {
            const active = budgetLimitIdr === limit;
            return (
              <button
                key={limit}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeBudget(limit)}
                className={`rounded-md px-2.5 py-1 font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] ${
                  active
                    ? "bg-[#18181B] text-white"
                    : "text-[#4E4844] hover:text-[#18181B]"
                }`}
              >
                {formatIdr(limit)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Primary Orange CTA */}
      <button
        type="button"
        disabled={!canInject}
        onClick={onInject}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#EA580C] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#C2410C] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-[#DFDAD2] disabled:text-[#6E6761] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B] focus-visible:ring-offset-2"
      >
        <Flame className="h-4 w-4" />
        <span>Inject chaos</span>
      </button>

      {!canInject && (
        <p className="text-center text-[11px] font-medium text-amber-800">
          Turn on at least one incident above to enable injection.
        </p>
      )}

      {/* Expandable Assumptions, Seed & Calculations */}
      <div className="border-t border-[#EFECE7] pt-2">
        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((v) => !v)}
          className="flex w-full items-center justify-between py-1 text-xs font-semibold text-[#4E4844] hover:text-[#18181B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EA580C] rounded-lg"
        >
          <span>Assumptions, seed &amp; formulas</span>
          {detailsOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        {detailsOpen && (
          <div className="mt-2 space-y-2 rounded-xl border border-[#DFDAD2] bg-[#F6F6F4] p-3 text-[11px] leading-relaxed text-[#4E4844]">
            <ul className="space-y-1">
              <li>
                <strong className="text-[#18181B]">Opening floor:</strong> 8 tables (dinner rush, 19:00–20:00 at 120×), 3 base waiters, 2 cooks, 12-min first-service target, Rp85.000/guest, 20-min door patience, 2 parties (2 &amp; 4 guests) queued.
              </li>
              <li>
                <strong className="text-[#18181B]">Identical worlds:</strong> Standard service and Your response share the exact same seed, arrivals, and incident schedule.
              </li>
              <li>
                <strong className="text-[#18181B]">Estimated net benefit:</strong> Standard lost sales − Response lost sales − Incremental action cost.
              </li>
              <li>
                <strong className="text-[#18181B]">Relief runner rate:</strong> Rp28.000/hr for 30 min = Rp14.000 (removed automatically at 19:30).
              </li>
            </ul>
            <div className="flex items-center justify-between border-t border-[#DFDAD2] pt-2">
              <span className="font-mono text-[#262321]">Active seed: #{seed}</span>
              <button
                type="button"
                onClick={onNewSeed}
                className="inline-flex items-center gap-1 rounded-lg border border-[#DFDAD2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#262321] hover:border-[#6E6761]"
              >
                <RefreshCw className="h-3 w-3" />
                <span>New seed</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
