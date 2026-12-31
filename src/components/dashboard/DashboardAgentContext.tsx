"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type {
  AgentAction,
  AgentResponse,
  AgentSession,
  Decision,
  PendingAction,
  TraceStep,
} from "@/lib/agent/protocol";
import { assessAction, parseBudgetIdr } from "@/lib/agent/tools";
import { isAgentResponseStale } from "@/lib/dashboard/uxHelpers";
import { floorEngine } from "@/lib/floorEngine";
import { audit } from "@/lib/store";
import type { SourceMode } from "@/lib/types";
import { useFloorStore } from "@/store/useFloorStore";
import type { CardDecision } from "@/components/HitlCard";

export type AgentPanelStatus =
  | "idle"
  | "analyzing"
  | "no_action"
  | "pending"
  | "completed"
  | "error";

export interface AutoExecutedItem {
  id: string;
  tool: AgentAction["tool"];
  tableId: string;
  summary: string;
}

export interface AgentContextValue {
  goal: string;
  setGoal: (value: string) => void;
  busy: boolean;
  status: AgentPanelStatus;
  engine: string | null;
  trace: TraceStep[];
  pending: PendingAction[];
  decisions: Record<string, CardDecision>;
  autoExecuted: AutoExecutedItem[];
  summary: string | null;
  suggestedNextStep: string | null;
  error: string | null;
  lastNotice: string | null;
  pendingReplaceGoal: string | null;
  hasRunAudit: boolean;
  hasCompletedDecision: boolean;
  budgetCapIdr: number | null;
  requestAudit: (goalOverride?: string, options?: { force?: boolean }) => Promise<void>;
  cancelPendingReplace: () => void;
  decideCard: (p: PendingAction, d: CardDecision) => Promise<void>;
  recomputeCard: (p: PendingAction, action: AgentAction) => PendingAction;
  invalidateForSessionChange: (reasonNotice?: string) => void;
  prefillTableReview: (tableName: string, detail?: string) => void;
}

const AgentContext = createContext<AgentContextValue | null>(null);

function describeAutoAction(action: AgentAction): AutoExecutedItem {
  if (action.tool === "trigger_kitchen_prep_priority") {
    return {
      id: `${action.tool}-${action.input.table_id}-${Date.now().toString(36)}`,
      tool: action.tool,
      tableId: action.input.table_id,
      summary: `Raised kitchen prep priority for ${action.input.table_id} to ${action.input.priority_level.toUpperCase()} (low-stakes, reversible).`,
    };
  }
  return {
    id: `${action.tool}-${Date.now().toString(36)}`,
    tool: action.tool,
    tableId: "table_id" in action.input ? String(action.input.table_id) : "floor",
    summary: `Executed ${action.tool.replace(/_/g, " ")}.`,
  };
}

export function DashboardAgentProvider({ children }: { children: React.ReactNode }) {
  const source = useFloorStore((s) => s.source);

  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<AgentPanelStatus>("idle");
  const [engine, setEngine] = useState<string | null>(null);
  const [trace, setTrace] = useState<TraceStep[]>([]);
  const [pending, setPending] = useState<PendingAction[]>([]);
  const [decisions, setDecisions] = useState<Record<string, CardDecision>>({});
  const [autoExecuted, setAutoExecuted] = useState<AutoExecutedItem[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const [suggestedNextStep, setSuggestedNextStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastNotice, setLastNotice] = useState<string | null>(null);
  const [pendingReplaceGoal, setPendingReplaceGoal] = useState<string | null>(null);
  const [hasRunAudit, setHasRunAudit] = useState(false);
  const [hasCompletedDecision, setHasCompletedDecision] = useState(false);
  const [budgetCapIdr, setBudgetCapIdr] = useState<number | null>(null);

  const sessionRef = useRef<AgentSession | null>(null);
  const decisionsRef = useRef<Record<string, CardDecision>>({});
  const resumingRef = useRef(false);
  const budgetRef = useRef<number | null>(null);
  const epochRef = useRef(1);
  const sourceRef = useRef<SourceMode>(source);
  const inFlightRef = useRef(false);
  const pendingRef = useRef<PendingAction[]>([]);
  pendingRef.current = pending;

  useEffect(() => {
    fetch("/api/agent")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { engine?: string; model?: string | null } | null) => {
        if (d?.engine) {
          setEngine(d.engine === "local" ? "local reasoner" : (d.model ?? d.engine));
        }
      })
      .catch(() => {});
  }, []);

  const invalidateForSessionChange = useCallback((reasonNotice?: string) => {
    epochRef.current += 1;
    inFlightRef.current = false;
    resumingRef.current = false;
    sessionRef.current = null;
    decisionsRef.current = {};
    budgetRef.current = null;
    setBudgetCapIdr(null);
    setBusy(false);
    setPending([]);
    setDecisions({});
    setAutoExecuted([]);
    setTrace([]);
    setSummary(null);
    setSuggestedNextStep(null);
    setError(null);
    setPendingReplaceGoal(null);
    setStatus("idle");
    setLastNotice(reasonNotice ?? null);
  }, []);

  // Automatically invalidate any active/in-flight AI session when data source changes.
  useEffect(() => {
    if (sourceRef.current !== source) {
      const hadOpen = pendingRef.current.some((p) => !decisionsRef.current[p.toolUseId]);
      sourceRef.current = source;
      invalidateForSessionChange(
        hadOpen
          ? "Source changed — previous AI session and pending approvals were cleared so decisions cannot cross sessions."
          : undefined,
      );
    }
  }, [source, invalidateForSessionChange]);

  const callApi = async (body: object): Promise<AgentResponse> => {
    const r = await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await r.json()) as AgentResponse | { error?: string };
    if (!r.ok || !("trace" in json)) {
      throw new Error(("error" in json && json.error) || `HTTP ${r.status}`);
    }
    return json;
  };

  const applyResponse = useCallback(
    (res: AgentResponse, appendTrace: boolean) => {
      setEngine(res.engine === "local" ? "local reasoner" : (res.model ?? res.engine));

      const appliedAuto: AutoExecutedItem[] = [];
      for (const a of res.autoActions) {
        try {
          const snap = floorEngine.snapshot();
          const assessed = assessAction("auto", a, snap, "", null);
          floorEngine.applyAgentAction(a, {
            approvedBy: "agent",
            costIdr: 0,
            protectedIdr: assessed.protectedIdr,
            title: assessed.title,
          });
          appliedAuto.push(describeAutoAction(a));
        } catch {
          // Table vanished between planning and execution; skip safely.
        }
      }

      if (appliedAuto.length > 0) {
        setAutoExecuted((prev) => (appendTrace ? [...prev, ...appliedAuto] : appliedAuto));
      }

      setTrace((prev) => (appendTrace ? [...prev, ...res.trace] : res.trace));

      for (const p of res.pending) {
        audit("agent", "hitl_drafted", `${p.title} · awaiting manager approval`);
      }

      sessionRef.current = res.session;
      decisionsRef.current = {};
      resumingRef.current = false;
      setPending(res.pending);
      setDecisions({});

      if (res.status === "awaiting_approval" && res.pending.length > 0) {
        setStatus("pending");
        setSummary(null);
        setSuggestedNextStep(
          `Review ${res.pending.length} proposed action${res.pending.length === 1 ? "" : "s"} below. Approve, modify, or reject each one.`,
        );
      } else {
        const finalSummary =
          res.summary ?? "Floor and cashflow check finished. No approvals are needed right now.";
        setSummary(finalSummary);
        setStatus(appliedAuto.length > 0 || appendTrace ? "completed" : "no_action");
        setSuggestedNextStep(
          appliedAuto.length > 0
            ? "Kitchen prep priorities were escalated automatically. Watch the floor timers or run another audit as conditions change."
            : appendTrace
              ? "Review the updated table states on the floor and check the Audit Ledger for the recorded log."
              : "No urgent exceptions require approval right now. Start a rush scenario or wait for table activity to test AI approvals.",
        );
      }
    },
    [],
  );

  const requestAudit = useCallback(
    async (goalOverride?: string, options?: { force?: boolean }) => {
      const g = (goalOverride ?? goal).trim();
      const effectiveGoal = g || "Run Floor & Cashflow Audit";
      if (inFlightRef.current) return;

      const openCount = pendingRef.current.filter((p) => !decisionsRef.current[p.toolUseId]).length;
      if (openCount > 0 && !options?.force) {
        setPendingReplaceGoal(effectiveGoal);
        return;
      }

      setPendingReplaceGoal(null);
      inFlightRef.current = true;
      const reqEpoch = epochRef.current;
      const reqSource = sourceRef.current;

      setBusy(true);
      setStatus("analyzing");
      setError(null);
      setLastNotice(null);
      setSummary(null);
      setSuggestedNextStep(null);
      setTrace([]);
      setPending([]);
      setDecisions({});
      setAutoExecuted([]);
      decisionsRef.current = {};
      sessionRef.current = null;
      resumingRef.current = false;

      const parsedBudget = parseBudgetIdr(effectiveGoal);
      budgetRef.current = parsedBudget;
      setBudgetCapIdr(parsedBudget);
      setHasRunAudit(true);

      audit("manager", "agent_goal", effectiveGoal);

      try {
        const res = await callApi({ goal: g, snapshot: floorEngine.snapshot() });
        if (
          isAgentResponseStale({
            requestEpoch: reqEpoch,
            currentEpoch: epochRef.current,
            requestSource: reqSource,
            currentSource: sourceRef.current,
          })
        ) {
          return;
        }
        applyResponse(res, false);
      } catch (e) {
        if (
          isAgentResponseStale({
            requestEpoch: reqEpoch,
            currentEpoch: epochRef.current,
            requestSource: reqSource,
            currentSource: sourceRef.current,
          })
        ) {
          return;
        }
        const message = e instanceof Error ? e.message : String(e);
        setError(message);
        setStatus("error");
        setSuggestedNextStep("Check your connection or session and try running the audit again.");
        setTrace((prev) => [
          ...prev,
          { id: `e${Date.now()}`, kind: "error", title: "Agent request failed", detail: message },
        ]);
      } finally {
        if (reqEpoch === epochRef.current) {
          inFlightRef.current = false;
          setBusy(false);
        }
      }
    },
    [goal, applyResponse],
  );

  const cancelPendingReplace = useCallback(() => {
    setPendingReplaceGoal(null);
  }, []);

  const decideCard = useCallback(
    async (p: PendingAction, d: CardDecision) => {
      // Prevent duplicate execution for the same pending card.
      if (decisionsRef.current[p.toolUseId]) return;

      const reqEpoch = epochRef.current;
      const reqSource = sourceRef.current;

      const currentTables = useFloorStore.getState().tables;
      const targetTableId = "table_id" in p.action.input ? String(p.action.input.table_id) : null;
      const tableStillExists = !targetTableId || currentTables.some((t) => t.id === targetTableId);

      const action = d.modified ? ({ tool: p.action.tool, input: d.modified } as AgentAction) : p.action;
      if (d.approved) {
        if (tableStillExists) {
          const assessed = d.modified
            ? assessAction(p.toolUseId, action, floorEngine.snapshot(), p.reasoning, budgetRef.current)
            : p;
          floorEngine.applyAgentAction(action, {
            approvedBy: "manager",
            costIdr: assessed.costIdr,
            protectedIdr: assessed.protectedIdr,
            title: assessed.title + (d.modified ? " (modified)" : ""),
          });
          setLastNotice(`Approved: ${assessed.title}${d.modified ? " (modified)" : ""}. Logged to Audit Ledger.`);
        } else {
          setLastNotice(`Skipped "${p.title}" because ${targetTableId} is no longer on the floor.`);
        }
      } else {
        if (d.markVipExempt && targetTableId && tableStillExists) {
          useFloorStore.getState().markVipExempt(targetTableId, true, "manager");
        }
        audit(
          "manager",
          d.markVipExempt ? "hitl_rejected_vip_exempt" : "hitl_rejected",
          `${p.title}${d.note ? ` · "${d.note}"` : ""}`,
        );
        setLastNotice(
          d.markVipExempt
            ? `Rejected "${p.title}" and marked ${targetTableId} as VIP exempt.`
            : `Rejected "${p.title}". No action or cost was applied.`,
        );
      }

      const next = { ...decisionsRef.current, [p.toolUseId]: d };
      decisionsRef.current = next;
      setDecisions(next);
      setHasCompletedDecision(true);

      const currentPending = pendingRef.current;
      const remaining = currentPending.filter((x) => !next[x.toolUseId]).length;

      if (remaining > 0) {
        setSuggestedNextStep(
          `${remaining} pending decision${remaining === 1 ? "" : "s"} still need your review below.`,
        );
        return;
      }

      if (sessionRef.current && !resumingRef.current) {
        resumingRef.current = true;
        inFlightRef.current = true;
        setBusy(true);
        setError(null);
        try {
          const payload: Decision[] = currentPending.map((x) => ({
            toolUseId: x.toolUseId,
            approved: next[x.toolUseId].approved,
            modifiedInput: next[x.toolUseId].modified,
            markVipExempt: next[x.toolUseId].markVipExempt,
            note: next[x.toolUseId].note,
          }));
          const res = await callApi({
            session: sessionRef.current,
            decisions: payload,
            snapshot: floorEngine.snapshot(),
          });
          if (
            isAgentResponseStale({
              requestEpoch: reqEpoch,
              currentEpoch: epochRef.current,
              requestSource: reqSource,
              currentSource: sourceRef.current,
            })
          ) {
            return;
          }
          applyResponse(res, true);
        } catch (e) {
          if (
            isAgentResponseStale({
              requestEpoch: reqEpoch,
              currentEpoch: epochRef.current,
              requestSource: reqSource,
              currentSource: sourceRef.current,
            })
          ) {
            return;
          }
          const message = e instanceof Error ? e.message : String(e);
          setError(
            `${message} Your decisions above were already recorded locally. You can run a fresh audit whenever ready.`,
          );
          setStatus("error");
          setTrace((prev) => [
            ...prev,
            { id: `r${Date.now()}`, kind: "error", title: "Resume failed", detail: message },
          ]);
        } finally {
          if (reqEpoch === epochRef.current) {
            inFlightRef.current = false;
            resumingRef.current = false;
            setBusy(false);
          }
        }
      }
    },
    [applyResponse],
  );

  const recomputeCard = useCallback((p: PendingAction, action: AgentAction) => {
    return assessAction(p.toolUseId, action, floorEngine.snapshot(), p.reasoning, budgetRef.current);
  }, []);

  const prefillTableReview = useCallback((tableName: string, detail?: string) => {
    setGoal(
      detail
        ? `Review ${tableName} (${detail}) and recommend the lowest-cost recovery or upsell action.`
        : `Review ${tableName} and recommend the best next action.`,
    );
  }, []);

  return (
    <AgentContext.Provider
      value={{
        goal,
        setGoal,
        busy,
        status,
        engine,
        trace,
        pending,
        decisions,
        autoExecuted,
        summary,
        suggestedNextStep,
        error,
        lastNotice,
        pendingReplaceGoal,
        hasRunAudit,
        hasCompletedDecision,
        budgetCapIdr,
        requestAudit,
        cancelPendingReplace,
        decideCard,
        recomputeCard,
        invalidateForSessionChange,
        prefillTableReview,
      }}
    >
      {children}
    </AgentContext.Provider>
  );
}

export function useDashboardAgent(): AgentContextValue {
  const ctx = useContext(AgentContext);
  if (!ctx) throw new Error("useDashboardAgent must be used inside DashboardAgentProvider");
  return ctx;
}
