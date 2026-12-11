// What is on a table top, as the state machine needs it. Pure (tested).
//
// - Food, drinks (cups, glasses) and unclassed dishes make a table Dining.
// - A lone bottle (often just water put out by staff) only counts when the
//   "Count lone bottle as Dining" switch is on.
// - Knives, forks and spoons are counted and shown, but only count as used
//   when the cutlery switch is on (tables are laid before guests arrive).
// - Personal items (laptop, phone, book, bag…) NEVER count for Dining or
//   Needs cleaning.

import { CUTLERY, FOOD, PERSONAL, PLATED_ITEM } from "../visionClasses";
import { centroid, inPoly, type Pt, type Quad } from "./geometry";

export interface EvidenceOptions {
  cutlery: boolean;
  loneBottle: boolean;
}

export interface Item {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TableEvidence {
  /** Food, a drink or an unclassed dish: counts toward Dining. */
  dish: boolean;
  /** Utensils that need clearing (cups, glasses, bottles; cutlery only when switched on). */
  utensils: number;
  /** Every utensil seen, cutlery included (shown in the HUD). */
  utensilsAll: number;
  food: number;
  drinks: number;
  personal: number;
  plated: boolean;
  labels: string[];
}

const DRINKS = new Set(["cup", "wine glass"]);

export function tableEvidence(items: Item[], opts: EvidenceOptions): TableEvidence {
  let food = 0,
    drinks = 0,
    bottles = 0,
    cutlery = 0,
    personal = 0,
    plated = false;
  const labels = new Set<string>();
  for (const d of items) {
    if (PERSONAL.has(d.label)) {
      personal++;
      continue; // never evidence of a meal or a mess
    }
    if (d.label === PLATED_ITEM) plated = true;
    else if (FOOD.has(d.label)) food++;
    else if (DRINKS.has(d.label)) drinks++;
    else if (d.label === "bottle") bottles++;
    else if (CUTLERY.has(d.label)) cutlery++;
    else continue;
    labels.add(d.label);
  }
  const mealish = food > 0 || drinks > 0 || plated;
  const dish = mealish || (bottles > 0 && opts.loneBottle);
  return {
    dish,
    // A bottle alone (water, oil, a sauce) stands on many tables all day: it
    // is used tableware only with the "lone bottle" switch on.
    utensils: drinks + (opts.loneBottle ? bottles : 0) + (opts.cutlery ? cutlery : 0),
    utensilsAll: drinks + bottles + cutlery,
    food: food + (plated ? 1 : 0),
    drinks,
    personal,
    plated,
    labels: [...labels],
  };
}

/** The table top grown by `by` about its centre (cups on the rim still count). */
export function grownQuad(q: Quad, by = 0.1): Pt[] {
  const c = centroid(q);
  return q.map((p) => ({ x: c.x + (p.x - c.x) * (1 + by), y: c.y + (p.y - c.y) * (1 + by) }));
}

/** Items whose centre lies on the table top. */
export function itemsOn<T extends Item>(items: T[], q: Quad): T[] {
  const g = grownQuad(q);
  return items.filter((d) => inPoly(d.x + d.w / 2, d.y + d.h / 2, g));
}
