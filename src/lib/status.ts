import type { TableStatus } from "./types";

export const STATUS_META: Record<TableStatus, { label: string; text: string; bg: string; border: string; hex: string; dot: string }> = {
  AVAILABLE: { label: "Available", text: "text-emerald-300", bg: "bg-emerald-500/10", border: "border-emerald-500/40", hex: "#10b981", dot: "bg-emerald-400" },
  WAITING: { label: "Waiting", text: "text-amber-300", bg: "bg-amber-500/10", border: "border-amber-500/50", hex: "#f59e0b", dot: "bg-amber-400" },
  URGENT: { label: "Urgent", text: "text-rose-300", bg: "bg-rose-500/15", border: "border-rose-500/70", hex: "#f43f5e", dot: "bg-rose-500" },
  DINING: { label: "Dining", text: "text-cyan-300", bg: "bg-cyan-500/10", border: "border-cyan-500/40", hex: "#06b6d4", dot: "bg-cyan-400" },
  DIRTY: { label: "Dirty", text: "text-purple-300", bg: "bg-purple-500/10", border: "border-purple-500/50", hex: "#a855f7", dot: "bg-purple-400" },
};
