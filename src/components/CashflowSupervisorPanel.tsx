"use client";

import { Coins, Crown, PlusCircle, ShieldCheck, Sparkles, Utensils } from "lucide-react";
import { useFloorStore } from "@/store/useFloorStore";
import {
  isTableLowYield,
  tableDwellMinutes,
  tableOpportunityCostIdr,
} from "@/lib/status";
import { formatIdr } from "@/lib/economics";

export default function CashflowSupervisorPanel() {
  const tables = useFloorStore((s) => s.tables);
  const clock = useFloorStore((s) => s.clock);
  const settings = useFloorStore((s) => s.settings);
  const queueDepth = useFloorStore((s) => s.sim.queueDepth);
  const updatePolicy = useFloorStore((s) => s.updatePolicy);
  const markVipExempt = useFloorStore((s) => s.markVipExempt);
  const addPosOrder = useFloorStore((s) => s.addPosOrder);

  const dining = tables.filter((t) => t.status === "DINING" || t.posBillIdr > 0);
  const flagged = dining.filter((t) => isTableLowYield(t, clock, settings, queueDepth));
  const totalOpp = flagged.reduce(
    (acc, t) => acc + tableOpportunityCostIdr(t, clock, settings, queueDepth),
    0,
  );

  return (
    <section className="panel p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-violet-100 text-violet-700">
            <Coins className="h-4 w-4" />
          </span>
          <div>
            <h2 className="panel-title !text-zinc-900">AI Cashflow Supervisor · Dwell vs. POS Spend</h2>
            <p className="text-[10.5px] text-zinc-500">
              Policy: min <span className="font-mono font-semibold text-zinc-800">{formatIdr(settings.minSpendIdr)}</span> /{" "}
              <span className="font-mono font-semibold text-zinc-800">{settings.maxDwellMins}m</span> · Queue:{" "}
              <span className="font-mono font-semibold text-zinc-800">{queueDepth}</span> parties
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {flagged.length > 0 ? (
            <span className="chip border border-violet-500/40 bg-violet-50 text-violet-800">
              {flagged.length} Low-Yield / Overtime · Opp. Cost {formatIdr(totalOpp)}
            </span>
          ) : (
            <span className="chip border border-emerald-500/30 bg-emerald-50 text-emerald-800">
              <ShieldCheck className="h-3 w-3" /> All tables meeting yield policy
            </span>
          )}
        </div>
      </div>

      {/* Live policy controls: the dwell window (restaurant minutes, same clock as every timer) + min spend */}
      <div className="mb-3 grid gap-3 rounded-xl border border-black/[0.06] bg-[#F6F6F4] p-2.5 sm:grid-cols-2">
        <label className="block">
          <div className="mb-1 flex justify-between text-[10.5px] font-medium text-zinc-700">
            <span>Dwell window before the spend check</span>
            <span className="font-mono font-bold text-violet-700">{settings.maxDwellMins} min</span>
          </div>
          <input
            type="range"
            min={60}
            max={180}
            step={15}
            value={settings.maxDwellMins}
            onChange={(e) => updatePolicy({ maxDwellMins: Number(e.target.value) })}
            className="mv-slider w-full"
          />
        </label>
        <label className="block">
          <div className="mb-1 flex justify-between text-[10.5px] font-medium text-zinc-700">
            <span>Minimum order policy ({settings.maxDwellMins}m peak window)</span>
            <span className="font-mono font-bold text-zinc-900">{formatIdr(settings.minSpendIdr)}</span>
          </div>
          <input
            type="range"
            min={25_000}
            max={200_000}
            step={5_000}
            value={settings.minSpendIdr}
            onChange={(e) => updatePolicy({ minSpendIdr: Number(e.target.value) })}
            className="mv-slider w-full"
          />
        </label>
      </div>

      {dining.length === 0 ? (
        <div className="rounded-xl border border-dashed border-black/10 p-5 text-center text-xs text-zinc-500">
          No active dining bills yet. Seat &amp; serve tables to monitor live POS spend vs. dwell duration.
        </div>
      ) : (
        <div className="grid gap-2.5 md:grid-cols-2 lg:grid-cols-3">
          {dining.map((t) => {
            const dwell = tableDwellMinutes(t, clock, settings);
            const lowYield = isTableLowYield(t, clock, settings, queueDepth);
            const oppCost = tableOpportunityCostIdr(t, clock, settings, queueDepth);
            const ware = t.lastObs?.tablewareLabels ?? [];

            return (
              <div
                key={t.id}
                className={`rounded-xl border p-3 transition-colors ${
                  lowYield
                    ? "border-violet-500/60 bg-violet-50/75 shadow-[0_4px_18px_rgba(124,58,237,0.09)]"
                    : "border-black/[0.07] bg-white"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display text-xs font-bold text-zinc-900">{t.name}</span>
                      <span className="text-[10px] font-medium text-zinc-500">
                        Zone {t.zone} · {t.guests || 2} guests
                      </span>
                    </div>
                    <div className="mt-0.5 whitespace-nowrap font-mono text-[11px] text-zinc-600">
                      Dwell <span className={lowYield ? "font-bold text-violet-800" : "font-semibold text-zinc-900"}>{dwell}m</span>
                      {" · "}
                      POS{" "}
                      {t.posEstimated && (
                        <span className="text-zinc-500" title="No till connected: guests × average check">
                          est.{" "}
                        </span>
                      )}
                      <span className="font-bold text-zinc-900">{formatIdr(t.posBillIdr)}</span>
                    </div>
                  </div>
                  {lowYield ? (
                    <span className="chip bg-[#7C3AED] text-white">LOW_YIELD</span>
                  ) : t.vipExempt ? (
                    <span className="chip border border-amber-400/50 bg-amber-50 text-amber-800">
                      <Crown className="h-3 w-3" /> VIP
                    </span>
                  ) : (
                    <span className="chip border border-emerald-500/30 bg-emerald-50 text-emerald-700">
                      On Target
                    </span>
                  )}
                </div>

                {/* POS items + ROI-Zoom tableware cross-check */}
                <div className="mt-2 space-y-1 text-[10.5px] text-zinc-600">
                  <div className="truncate">
                    {t.posItems.length > 0
                      ? t.posItems.map((i) => `${i.qty}× ${i.name}`).join(", ")
                      : "No POS items logged"}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 text-[10px] text-zinc-500">
                    <Utensils className="h-3 w-3" />
                    <span>ROI-Zoom:</span>
                    {ware.length > 0 ? ware.join(", ") : "no tableware"}
                  </div>
                </div>

                {lowYield && (
                  <div className="mt-2 flex items-center justify-between rounded-lg border border-violet-300/70 bg-white/80 px-2.5 py-1 text-[10.5px]">
                    <span className="font-medium text-violet-800">Opportunity cost</span>
                    <span className="font-mono font-bold text-violet-900">{formatIdr(oppCost)}</span>
                  </div>
                )}

                {t.softUpsell && (
                  <div className="mt-2 flex items-center gap-1 text-[10.5px] font-medium text-emerald-700">
                    <Sparkles className="h-3 w-3" />
                    Upsell sent: {t.softUpsell.offer}
                  </div>
                )}

                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    onClick={() =>
                      addPosOrder(t.id, {
                        name: "Pastry & Coffee Add-on",
                        qty: 1,
                        priceIdr: 45_000,
                      })
                    }
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-black/10 bg-[#F6F6F4] px-2 py-1 text-[10.5px] font-semibold text-zinc-800 transition-colors hover:bg-zinc-200/70"
                  >
                    <PlusCircle className="h-3 w-3" />
                    +POS Rp45k
                  </button>
                  <button
                    onClick={() => markVipExempt(t.id, !t.vipExempt)}
                    className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                      t.vipExempt
                        ? "border-amber-400 bg-amber-50 text-amber-800"
                        : "border-black/10 bg-white text-zinc-600 hover:text-zinc-900"
                    }`}
                  >
                    <Crown className="h-3 w-3" />
                    {t.vipExempt ? "VIP On" : "VIP"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
