"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, FilePlus2, Printer, Users } from "lucide-react";
import { formatClock, formatIdr, formatIdrShort } from "@/lib/economics";
import type { FootageReport } from "@/lib/footageReport";

const clock = (sec: number | null) => (sec === null ? "—" : formatClock(sec * 1000));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Tile({ label, value, sub, tone = "text-zinc-900" }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-black/[0.08] bg-[#F6F6F4] px-3 py-2.5 print:border-black/20 print:bg-white">
      <div className="text-xs font-medium text-zinc-500">{label}</div>
      <div className={`mt-0.5 font-mono text-lg font-bold tabular-nums tracking-tight ${tone}`}>{value}</div>
      <div className="text-[11px] leading-snug text-zinc-500">{sub}</div>
    </div>
  );
}

/**
 * The one-page report for a recording. Printable: the browser prints only
 * this block (globals.css, .print-report), so "Save as PDF" in the print
 * dialog gives the owner a file to keep or send.
 */
export default function FootageReportView({
  report: r,
  slaSec,
  avgCheckIdr,
  live,
  onNew,
}: {
  report: FootageReport;
  slaSec: number;
  avgCheckIdr: number;
  /** The source is still playing (a live camera, or a clip finished early and resumed): numbers keep moving. */
  live: boolean;
  onNew: () => void;
}) {
  const slaMin = Math.round(slaSec / 60);
  const onTimeTone = r.onTimePct === null ? "text-zinc-400" : r.onTimePct >= 85 ? "text-emerald-700" : "text-amber-700";
  // Set in the browser (the server's locale and clock would not match it).
  const [today, setToday] = useState("");
  useEffect(() => setToday(new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })), []);

  return (
    <section aria-label="Footage report" className="print-report panel space-y-4 p-4 sm:p-5 print:border-0 print:p-2 print:shadow-none">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#EA580C]">MejaVision · Footage report</div>
          <h3 className="font-display text-lg font-bold tracking-tight text-zinc-900">{r.clipName ?? "Live camera"}</h3>
          <p className="text-xs text-zinc-500">
            {clock(r.watchedSec)} of footage watched · {plural(r.tablesWatched, "table")}
            {today && ` · ${today}`}
            {!r.ended && <span className="text-amber-700"> · {live ? "report so far, still updating" : "finished early"}</span>}
          </p>
        </div>
        <div className="flex gap-2 print:hidden">
          <button className="btn-ghost !py-1.5 text-xs sm:text-sm" onClick={onNew}>
            <FilePlus2 className="h-4 w-4" />
            New footage
          </button>
          <button className="btn-primary !py-1.5 text-xs sm:text-sm" onClick={() => window.print()}>
            <Printer className="h-4 w-4" />
            Print / save PDF
          </button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Tile label="Table visits" value={String(r.visits)} sub={r.visits ? `${r.served} got food or drinks` : "No finished visits yet"} />
        <Tile
          label="Average wait for food"
          value={clock(r.avgWaitSec)}
          sub={`Seated until the first dish · target ${slaMin} min`}
          tone={r.avgWaitSec === null ? "text-zinc-400" : r.avgWaitSec > slaSec ? "text-amber-700" : "text-zinc-900"}
        />
        <Tile
          label="Served on time"
          value={r.onTimePct === null ? "—" : `${r.onTimePct}%`}
          sub={`Food within ${slaMin} min`}
          tone={onTimeTone}
        />
        <Tile
          label="Lost to walk-outs (est.)"
          value={formatIdrShort(r.lostIdr)}
          sub={r.walkaways ? `${plural(r.walkaways, "party", "parties")} left unserved` : "Nobody left unserved"}
          tone={r.lostIdr > 0 ? "text-red-700" : "text-zinc-900"}
        />
      </div>

      <div>
        <h4 className="mb-1.5 text-sm font-semibold text-zinc-900">What we found</h4>
        <ul className="space-y-1.5">
          {r.findings.map((f) => {
            const good = /^No table waited/.test(f);
            return (
              <li key={f} className="flex gap-2 text-sm text-zinc-700">
                {good ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                )}
                <span>{f}</span>
              </li>
            );
          })}
        </ul>
      </div>

      {r.problems.length > 0 && (
        <div className="break-inside-avoid">
          <h4 className="mb-1.5 text-sm font-semibold text-zinc-900">Problem moments</h4>
          <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {r.problems.map((p) => (
              <li key={p.id} className="flex gap-2.5 rounded-xl border border-black/[0.08] p-2 break-inside-avoid">
                {p.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.thumb} alt={`${p.table} at the moment of the problem`} className="h-16 w-24 shrink-0 rounded-md object-cover" />
                ) : (
                  <div className="grid h-16 w-24 shrink-0 place-items-center rounded-md bg-zinc-100 text-[10px] text-zinc-400">no snapshot</div>
                )}
                <div className="min-w-0 text-xs">
                  <div className="font-mono font-semibold text-zinc-900">{p.atSec === null ? "—" : `at ${clock(Math.round(p.atSec))}`}</div>
                  <div className="text-zinc-600">{p.text}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      {r.visits > 0 && (
        <div className="break-inside-avoid">
          <h4 className="mb-1.5 text-sm font-semibold text-zinc-900">Table by table</h4>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-xs">
              <thead className="text-zinc-500">
                <tr className="border-b border-black/10">
                  <th className="py-1.5 pr-3 font-medium">Table</th>
                  <th className="py-1.5 pr-3 font-medium">Visits</th>
                  <th className="py-1.5 pr-3 font-medium">Avg wait</th>
                  <th className="py-1.5 pr-3 font-medium">Longest wait</th>
                  <th className="py-1.5 pr-3 font-medium">Avg stay</th>
                  <th className="py-1.5 font-medium">Longest dirty</th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums text-zinc-800">
                {r.tables.map((t) => (
                  <tr key={t.table} className="border-b border-black/[0.05]">
                    <td className="py-1.5 pr-3 font-sans font-medium">{t.table}</td>
                    <td className="py-1.5 pr-3">{t.visits}</td>
                    <td className="py-1.5 pr-3">{clock(t.avgWaitSec)}</td>
                    <td className={`py-1.5 pr-3 ${t.maxWaitSec !== null && t.maxWaitSec > slaSec ? "text-amber-700" : ""}`}>{clock(t.maxWaitSec)}</td>
                    <td className="py-1.5 pr-3">{clock(t.avgStaySec)}</td>
                    <td className={`py-1.5 ${t.maxCleaningSec !== null && t.maxCleaningSec > 300 ? "text-amber-700" : ""}`}>{clock(t.maxCleaningSec)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {r.stillSeated.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-600">
          <span className="flex items-center gap-1 font-semibold text-zinc-800">
            <Users className="h-3.5 w-3.5" />
            Still seated when the footage stopped:
          </span>
          {r.stillSeated.map((s) => (
            <span key={s.table}>
              {s.table} ({plural(s.guests, "guest")}, {clock(s.staySec)}, {s.served ? "eating" : "waiting"})
            </span>
          ))}
        </div>
      )}

      <p className="border-t border-black/[0.06] pt-2 text-[11px] text-zinc-500">
        Measured by MejaVision on this device; the video was never uploaded. Revenue figures are estimates at your average bill of{" "}
        {formatIdr(avgCheckIdr)} per guest{r.revenueIdr > 0 ? ` (about ${formatIdr(r.revenueIdr)} served in this footage)` : ""}. Times are from
        the footage played at normal speed.
      </p>
    </section>
  );
}
