"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Link2, ShieldCheck, ShieldX } from "lucide-react";
import { useFloorStore, verifyAuditChain } from "@/store/useFloorStore";
import { formatClock, formatIdr } from "@/lib/economics";
import { formatWallTime } from "@/lib/wallTime";

const ACTOR_TONE: Record<string, string> = {
  agent: "border border-violet-300 bg-violet-50 text-violet-800",
  manager: "border border-emerald-300 bg-emerald-50 text-emerald-800",
  staff: "border border-cyan-300 bg-cyan-50 text-cyan-800",
  system: "border border-black/10 bg-[#F6F6F4] text-zinc-700",
};

export default function AuditLedger() {
  const [tab, setTab] = useState<"audit" | "ledger" | "events">("audit");
  const auditLog = useFloorStore((s) => s.audit);
  const ledger = useFloorStore((s) => s.ledger);
  const events = useFloorStore((s) => s.events);
  const valid = useMemo(() => verifyAuditChain(auditLog), [auditLog]);
  const cost = ledger.reduce((a, l) => a + l.costIdr, 0);
  const prot = ledger.reduce((a, l) => a + l.protectedIdr, 0);

  return (
    <section className="panel p-4">
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-1 rounded-xl border border-black/[0.07] bg-[#F6F6F4] p-1">
          {(
            [
              ["audit", `Audit (${auditLog.length})`],
              ["ledger", `Ledger (${ledger.length})`],
              ["events", "Events"],
            ] as const
          ).map(([k, label]) => {
            const active = tab === k;
            return (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={`relative rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                  active ? "text-white" : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="audit-tab-pill"
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-lg bg-[#18181B]"
                  />
                )}
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>

        {tab === "audit" && (
          <span
            className={`chip ml-auto border ${
              valid
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "border-red-300 bg-red-50 text-red-800"
            }`}
            title="Each entry is sealed with the one before it, so any later edit shows up"
          >
            {valid ? <ShieldCheck className="h-3 w-3" /> : <ShieldX className="h-3 w-3" />}
            {valid ? "chain verified" : "chain broken"}
          </span>
        )}
      </div>

      <div className="max-h-72 overflow-y-auto pr-1">
        <AnimatePresence mode="wait">
          {tab === "audit" && (
            <motion.ul
              key="audit"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-1.5"
            >
              {auditLog.length === 0 && (
                <li className="rounded-xl border border-black/[0.05] bg-[#F6F6F4] p-3 text-xs text-zinc-500">
                  No entries yet.
                </li>
              )}
              {[...auditLog].reverse().map((e) => (
                <li
                  key={e.seq}
                  className="rounded-xl border border-black/[0.06] bg-[#F6F6F4]/80 px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] text-zinc-400">#{e.seq}</span>
                    <span className={`chip ${ACTOR_TONE[e.actor]}`}>{e.actor}</span>
                    <span className="truncate font-semibold text-zinc-800">{e.action}</span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-zinc-400">
                      {formatWallTime(e.wall)}
                    </span>
                  </div>
                  <div className="mt-1 text-zinc-700">{e.detail}</div>
                  <div className="mt-1 flex items-center gap-1 font-mono text-[9px] text-zinc-400">
                    <Link2 className="h-2.5 w-2.5 text-emerald-600" />
                    {e.prevHash} → {e.hash}
                  </div>
                </li>
              ))}
            </motion.ul>
          )}

          {tab === "ledger" && (
            <motion.div
              key="ledger"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
            >
              <div className="mb-2.5 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl border border-red-200 bg-red-50/70 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">Committed cost</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-red-700">{formatIdr(cost)}</div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">Revenue protected</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-emerald-800">{formatIdr(prot)}</div>
                </div>
              </div>
              <table className="w-full text-xs">
                <tbody>
                  {ledger.length === 0 && (
                    <tr>
                      <td className="py-2 text-zinc-500">No executed agent actions yet.</td>
                    </tr>
                  )}
                  {[...ledger].reverse().map((l) => (
                    <tr key={l.id} className="border-t border-black/[0.06]">
                      <td className="py-1.5 pr-2 text-zinc-800">{l.label}</td>
                      <td className="py-1.5 text-right font-mono text-red-700">-{formatIdr(l.costIdr)}</td>
                      <td className="py-1.5 pl-2 text-right font-mono font-semibold text-emerald-700">+{formatIdr(l.protectedIdr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </motion.div>
          )}

          {tab === "events" && (
            <motion.ul
              key="events"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="space-y-1 font-mono text-[11px]"
            >
              {events.length === 0 && (
                <li className="font-sans text-xs text-zinc-500">No floor events yet.</li>
              )}
              {events.slice(0, 60).map((e) => (
                <li
                  key={e.id}
                  className="flex flex-wrap gap-2 rounded-lg border border-black/[0.05] bg-[#F6F6F4] px-2 py-1 text-zinc-700"
                >
                  <span className="text-zinc-400">{formatClock(e.t)}</span>
                  <span className="w-16 font-semibold text-zinc-900">{e.tableName}</span>
                  <span
                    className={
                      e.kind === "WALKAWAY"
                        ? "font-bold text-red-700"
                        : e.kind === "SLA_ESCALATED"
                          ? "font-bold text-amber-700"
                          : "text-cyan-700"
                    }
                  >
                    {e.kind}
                  </span>
                  {e.waitMs !== undefined && (
                    <span className="text-zinc-500">
                      wait {formatClock(e.waitMs)}
                      {e.slaMet === false ? " ✗SLA" : e.slaMet ? " ✓SLA" : ""}
                    </span>
                  )}
                  {e.dirtyMs !== undefined && e.dirtyMs > 0 && (
                    <span className="text-zinc-500">idle {formatClock(e.dirtyMs)}</span>
                  )}
                  {e.revenueIdr !== undefined && (
                    <span className={e.kind === "WALKAWAY" ? "text-red-700" : "font-semibold text-emerald-700"}>
                      {formatIdr(e.revenueIdr)}
                    </span>
                  )}
                </li>
              ))}
            </motion.ul>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
