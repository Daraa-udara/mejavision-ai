// Answer key for the 35-second demo clip, written by a person watching it
// frame by frame (1 frame per second, 0.5 s around the old man getting up).
// The accuracy scorecard compares the AI against this. Times are seconds
// into the clip; intervals are [from, to).
//
// "unknown" marks moments a person cannot judge from this camera either;
// they are left out of the score rather than guessed.

export const CLIP_END = 35.2;

export type Interval = [number, number];

export interface TruthTable {
  /** Zone key from cafeCctv.ts. */
  key: string;
  /** What a person sees at this spot. */
  note: string;
  /** A guest is SEATED here (standing staff and people walking past do not count). */
  occupied: Interval[];
  /** Food or drink on the table (cutlery, menus and paper do not count). */
  food: Interval[];
  unknownOccupied?: Interval[];
  unknownFood?: Interval[];
}

const ALL: Interval[] = [[0, CLIP_END]];

export const CAFE_TRUTH: TruthTable[] = [
  {
    key: "window",
    note: "Two men eating at the window table the whole clip, partly hidden by staff at the card terminal in front",
    occupied: ALL,
    food: ALL,
  },
  { key: "back", note: "Two guests eating, plates and food", occupied: ALL, food: ALL },
  {
    key: "wall",
    note: "Man in a check shirt seated the whole clip, mostly hidden by people standing in front; only a paper slip on the table",
    occupied: ALL,
    food: [],
  },
  { key: "bench-left", note: "Empty, a menu", occupied: [], food: [] },
  { key: "bar-two-top", note: "Guests with a cup and a glass", occupied: ALL, food: ALL },
  {
    key: "bench-right",
    note: "Old man seated until 0:15, gets up and walks to the bar; his glass stays",
    occupied: [[0, 15]],
    food: ALL,
  },
  { key: "centre", note: "Empty, a menu (the old man walks past at 0:22-0:25)", occupied: [], food: [] },
  { key: "lamp", note: "Woman with a cup", occupied: ALL, food: ALL },
  {
    key: "front-left",
    note: "Empty, a menu (a man gets up from the table below at 0:00-0:02)",
    occupied: [],
    food: [],
    unknownOccupied: [[0, 2.5]],
  },
  { key: "front-right", note: "Empty, glasses left behind", occupied: [], food: ALL },
];

export const inIntervals = (t: number, iv: Interval[] | undefined) => !!iv?.some(([a, b]) => t >= a && t < b);
