"use client";

import { useMemo, useState } from "react";
import { Link2, ShieldCheck, ShieldX } from "lucide-react";
import { useStore, verifyAuditChain } from "@/lib/store";
import { formatClock, formatIdr } from "@/lib/economics";

const ACTOR_TONE: Record<string, string> = {
  agent: "bg-violet-500/15 text-violet-300",
  manager: "bg-emerald-500/15 text-emerald-300",
  staff: "bg-cyan-500/15 text-cyan-300",
  system: "bg-zinc-800 text-zinc-400",
};

export default function AuditLedger() {
  const [tab, setTab] = useState<"audit" | "ledger" | "events">("audit");
  const auditLog = useStore((s) => s.audit);
  const ledger = useStore((s) => s.ledger);
  const events = useStore((s) => s.events);
  const valid = useMemo(() => verifyAuditChain(auditLog), [auditLog]);
  const cost = ledger.reduce((a, l) => a + l.costIdr, 0);
  const prot = ledger.reduce((a, l) => a + l.protectedIdr, 0);

  return (
    <section className="panel p-3">
      <div className="mb-2 flex items-center gap-1">
        {(
          [
            ["audit", `Audit trail (${auditLog.length})`],
            ["ledger", `Economic ledger (${ledger.length})`],
            ["events", "Floor events"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-md px-2 py-1 text-xs ${tab === k ? "bg-zinc-800 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"}`}>
            {label}
          </button>
        ))}
        {tab === "audit" && (
          <span className={`chip ml-auto ${valid ? "bg-emerald-500/10 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`} title="Each entry hashes the previous one (FNV-1a chain)">
            {valid ? <ShieldCheck className="h-3 w-3" /> : <ShieldX className="h-3 w-3" />}
            {valid ? "chain verified" : "chain broken"}
          </span>
        )}
      </div>

      <div className="max-h-64 overflow-y-auto">
        {tab === "audit" && (
          <ul className="space-y-1">
            {auditLog.length === 0 && <li className="text-xs text-zinc-500">No entries yet.</li>}
            {[...auditLog].reverse().map((e) => (
              <li key={e.seq} className="rounded border border-zinc-800/70 bg-zinc-950/50 px-2 py-1.5 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[10px] text-zinc-600">#{e.seq}</span>
                  <span className={`chip ${ACTOR_TONE[e.actor]}`}>{e.actor}</span>
                  <span className="font-medium text-zinc-300">{e.action}</span>
                  <span className="ml-auto font-mono text-[10px] text-zinc-600">{new Date(e.wall).toLocaleTimeString("id-ID")}</span>
                </div>
                <div className="mt-0.5 text-zinc-400">{e.detail}</div>
                <div className="mt-0.5 flex items-center gap-1 font-mono text-[9px] text-zinc-600">
                  <Link2 className="h-2.5 w-2.5" />{e.prevHash} → {e.hash}
                </div>
              </li>
            ))}
          </ul>
        )}
        {tab === "ledger" && (
          <>
            <div className="mb-2 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded border border-zinc-800 p-2"><div className="text-zinc-500">Committed cost</div><div className="font-mono text-rose-300">{formatIdr(cost)}</div></div>
              <div className="rounded border border-zinc-800 p-2"><div className="text-zinc-500">Revenue protected</div><div className="font-mono text-emerald-300">{formatIdr(prot)}</div></div>
            </div>
            <table className="w-full text-xs">
              <tbody>
                {ledger.length === 0 && <tr><td className="text-zinc-500">No executed agent actions yet.</td></tr>}
                {[...ledger].reverse().map((l) => (
                  <tr key={l.id} className="border-t border-zinc-800/70">
                    <td className="py-1 pr-2 text-zinc-300">{l.label}</td>
                    <td className="py-1 text-right font-mono text-rose-300">-{formatIdr(l.costIdr)}</td>
                    <td className="py-1 pl-2 text-right font-mono text-emerald-300">+{formatIdr(l.protectedIdr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {tab === "events" && (
          <ul className="space-y-0.5 font-mono text-[11px]">
            {events.length === 0 && <li className="font-sans text-xs text-zinc-500">No floor events yet.</li>}
            {events.slice(0, 60).map((e) => (
              <li key={e.id} className="flex gap-2 text-zinc-400">
                <span className="text-zinc-600">{formatClock(e.t)}</span>
                <span className="w-16 text-zinc-300">{e.tableName}</span>
                <span className={e.kind === "WALKAWAY" ? "text-rose-300" : e.kind === "SLA_ESCALATED" ? "text-amber-300" : "text-zinc-300"}>{e.kind}</span>
                {e.waitMs !== undefined && <span>wait {formatClock(e.waitMs)}{e.slaMet === false ? " ✗SLA" : e.slaMet ? " ✓SLA" : ""}</span>}
                {e.dirtyMs !== undefined && e.dirtyMs > 0 && <span>idle {formatClock(e.dirtyMs)}</span>}
                {e.revenueIdr !== undefined && <span className={e.kind === "WALKAWAY" ? "text-rose-400" : "text-emerald-400"}>{formatIdr(e.revenueIdr)}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
