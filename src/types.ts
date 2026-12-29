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

export interface Household {
  id: string;
  label?: string;
  style: HouseholdStyle;
  kind: HouseholdKind;
  members: string[];
}

export type RelationType =
  | "married"
  | "divorced"
  | "separated"
  | "parent"
  | "conflict"
  | "abuse";

export type RelationDirection = "none" | "from_to" | "to_from" | "both";

export type RelationIntensity = "low" | "medium" | "high";

export interface Relation {
  type: RelationType;
  from: string[];
  to: string[];
  direction: RelationDirection;
  intensity: RelationIntensity;
  note?: string;
}

export type EcomapLine = "strong" | "normal" | "weak" | "stress";

export type EcomapDirection = "none" | "from_to" | "to_from" | "both";

export interface Ecomap {
  from: string;
  to: string;
  line: EcomapLine;
  direction: EcomapDirection;
  note?: string;
}

export interface CaregramAST {
  version: 1;
  meta: Record<string, string>;
  persons: Record<string, Person>;
  households: Household[];
  relations: Relation[];
  ecomaps: Ecomap[];
}

export interface ParseResult {
  ast: CaregramAST;
  warnings: string[];
}
