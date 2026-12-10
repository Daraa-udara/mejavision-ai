// Plain-words description of a floor event, shared by the camera view's
// change feed and the 3D tour's event feed.

import { formatClock } from "./economics";
import type { FloorEvent } from "./types";

export const EVENT_TEXT: Record<FloorEvent["kind"], (e: FloorEvent) => string> = {
  SEATED: () => "guests sat down → Waiting",
  SERVED: (e) => `food or drinks seen → Dining${e.waitMs !== undefined ? ` (waited ${formatClock(e.waitMs)})` : ""}`,
  SLA_ESCALATED: () => "no food or drinks within the SLA → Urgent",
  LEFT: () => "guests left",
  CLEANED: () => "table clear → Available",
  WALKAWAY: () => "guests left before being served",
};
