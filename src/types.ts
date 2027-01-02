export type Sex = "M" | "F" | "U";

export type DeathMark = "black" | "cross";

export interface Person {
  id: string;
  sex: Sex;
  label: string;
  age?: number;
  self: boolean;
  deceased: boolean;
  diedAge?: number;
  roles: string[];
  dist?: string;
  kinship?: string;
  condition?: string;
  residence?: string;
  deathMark: DeathMark;
}

export type HouseholdStyle = "dashed" | "solid";

export type HouseholdKind = "co_residence" | "household";

export const DEFAULT_HOUSEHOLD_FILL = "rgba(9,105,218,0.03)";

export interface Household {
  id: string;
  label?: string;
  style: HouseholdStyle;
  kind: HouseholdKind;
  members: string[];
  fill: string;
}

export type RelationType =
  | "married"
  | "divorced"
  | "separated"
  | "parent";

export interface Relation {
  type: RelationType;
  from: string[];
  to: string[];
  note?: string;
}

export type EcomapLine =
  | "strong"
  | "normal"
  | "weak"
  | "stress"
  | "conflict"
  | "abuse";

export type EcomapDirection = "none" | "from_to" | "to_from" | "both";

export type EcomapIntensity = "low" | "medium" | "high";

export interface Ecomap {
  from: string;
  to: string;
  line: EcomapLine;
  direction: EcomapDirection;
  intensity: EcomapIntensity;
  note?: string;
}

export type LayoutDirection = "up" | "down" | "left" | "right";

export interface LayoutConstraint {
  person: string;
  relativeTo: string;
  direction: LayoutDirection;
  steps: number;
}

export type GridSize = "narrow" | "wide";

export type ImageType = "png" | "svg";

export interface CaregramAST {
  version: 1;
  meta: Record<string, string>;
  anonymized: boolean;
  showMeta: boolean;
  gridSize: GridSize;
  imageType: ImageType;
  persons: Record<string, Person>;
  households: Household[];
  relations: Relation[];
  ecomaps: Ecomap[];
  layout: LayoutConstraint[];
}

export interface ParseResult {
  ast: CaregramAST;
  warnings: string[];
}
