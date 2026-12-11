// What the cameras look for, in the six groups a manager cares about.
// Both detectors (COCO-SSD and RT-DETR) name things with the 80 COCO
// classes; each class that matters for a table belongs to one group, with
// one colour everywhere it is drawn.

export type VisionGroup = "person" | "table" | "chair" | "utensil" | "food" | "personal";

export const GROUPS: VisionGroup[] = ["person", "table", "chair", "utensil", "food", "personal"];

export const GROUP_META: Record<VisionGroup, { label: string; hex: string }> = {
  person: { label: "People", hex: "#22D3EE" }, // cyan
  table: { label: "Tables", hex: "#3B82F6" }, // blue
  chair: { label: "Chairs", hex: "#818CF8" }, // indigo
  utensil: { label: "Utensils", hex: "#F59E0B" }, // amber
  food: { label: "Food", hex: "#10B981" }, // emerald
  personal: { label: "Personal", hex: "#94A3B8" }, // slate: laptops, phones, bags (never "dining")
};

/**
 * Guests' own things. They are shown (dashed, slate) and masked out of the
 * table-top surface check, but they NEVER make a table Dining or Needs
 * cleaning: a laptop is not a meal, and a phone left behind is not a mess.
 */
export const PERSONAL = new Set(["laptop", "cell phone", "book", "backpack", "handbag", "keyboard", "mouse", "remote"]);

/** A dish the detector has no class for, found by the table-top surface check. */
export const PLATED_ITEM = "plated_item";

/** Drinkware and cutlery. */
export const UTENSILS = new Set(["cup", "wine glass", "bottle", "fork", "knife", "spoon"]);
/** Knives, forks and spoons: laid on clean tables too, so not proof that anyone ate. */
export const CUTLERY = new Set(["fork", "knife", "spoon"]);
/**
 * Food, plates and bowls. "plate" comes from the table-top surface analyzer
 * and "food or drink" from the SigLIP2 table check: they catch a dish that
 * is not one of COCO's food classes.
 */
export const FOOD = new Set([
  "bowl", "pizza", "cake", "sandwich", "donut", "hot dog", "apple", "banana", "orange", "broccoli", "carrot",
  "plate", "food or drink", PLATED_ITEM,
]);

export function groupOf(label: string): VisionGroup | null {
  if (label === "person") return "person";
  if (label === "dining table") return "table";
  if (label === "chair" || label === "couch" || label === "bench") return "chair";
  if (UTENSILS.has(label)) return "utensil";
  if (FOOD.has(label)) return "food";
  if (PERSONAL.has(label)) return "personal";
  return null;
}

/** Small things on the table, which need a lower confidence to be found at all. */
export const isSmall = (label: string) => {
  const g = groupOf(label);
  return g === "utensil" || g === "food" || g === "personal";
};

/** Shown name of a label ("plated_item" → "Unclassed dish"). */
export const displayLabel = (label: string) => (label === PLATED_ITEM ? "Unclassed dish" : label);

/** The 80 COCO classes in the contiguous order RT-DETR outputs them. */
export const COCO80 = [
  "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat", "traffic light",
  "fire hydrant", "stop sign", "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep", "cow",
  "elephant", "bear", "zebra", "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
  "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove", "skateboard", "surfboard", "tennis racket", "bottle",
  "wine glass", "cup", "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
  "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch", "potted plant", "bed",
  "dining table", "toilet", "tv", "laptop", "mouse", "remote", "keyboard", "cell phone", "microwave", "oven",
  "toaster", "sink", "refrigerator", "book", "clock", "vase", "scissors", "teddy bear", "hair drier", "toothbrush",
] as const;

/** Live-camera detection settings (calibration bar). */
export interface LiveVisionOptions {
  /** Minimum confidence for people, tables and chairs. */
  large: number;
  /** Minimum confidence for utensils and food. */
  small: number;
  /** Count knives, forks and spoons as "this table was used". */
  cutlery: boolean;
  /** A bottle alone on the table counts as Dining. */
  loneBottle: boolean;
  /** Table-top surface change detection (unclassed dishes). */
  surface: boolean;
  /** Surface check sensitivity 0..1. */
  sensitivity: number;
  /** AI Dish Verify: ask the vision AI about seated parties with no dish seen and ambiguous tables (on by default; local-only without a server key). */
  aiVerify: boolean;
}

export const DEFAULT_LIVE_OPTIONS: LiveVisionOptions = {
  large: 0.35,
  small: 0.25,
  cutlery: false,
  loneBottle: false,
  surface: true,
  sensitivity: 0.5,
  aiVerify: true,
};
