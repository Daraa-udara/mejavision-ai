// Answer key for the 49-second demo clip (public/demo/restaurant-cctv.mp4),
// written by a person watching it (a frame every 3 s, and frames at 0, 10,
// 25 and 40 s at full size). The accuracy scorecard compares the AI against
// this. Times are seconds into the clip; intervals are [from, to).
//
// The clip is a steady scene with moving distractions: two parties eat the
// whole time, two tables stay empty, and people walk past. Its negative
// controls (no guest, dish or walk-away may be reported for them):
// - the left mall aisle: a couple (0:00-0:03), a woman pulling a yellow
//   rolling bag right past Meja 3, 2 and 1 (0:05-0:15), and a worker in a
//   black and yellow polo walking towards the camera (0:34-0:45);
// - shoppers standing or walking by the rear shop shelves behind Meja 4
//   (around 0:05-0:10 and 0:34-0:40);
// - the small menu / napkin holder on Meja 3 (not a dish).
//
// "unknown" marks moments a person cannot judge from this camera either;
// they are left out of the score rather than guessed.

export const CLIP_END = 48.95;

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
    key: "front-right",
    note: "Two diners eating the whole clip (red top, purple top): plates, bowls, utensils and drinks",
    occupied: ALL,
    food: ALL,
  },
  { key: "mid-right", note: "One diner in a white t-shirt eating the whole clip: bowl, plate and cup", occupied: ALL, food: ALL },
  {
    key: "upper-mid",
    note: "Empty 4-seat table, only a small menu / napkin holder (the woman with the yellow bag walks past at 0:05-0:15)",
    occupied: [],
    food: [],
  },
  { key: "far-back", note: "Empty table by the rear shop (shoppers behind it at about 0:05-0:10 and 0:34-0:40)", occupied: [], food: [] },
];

export const inIntervals = (t: number, iv: Interval[] | undefined) => !!iv?.some(([a, b]) => t >= a && t < b);
