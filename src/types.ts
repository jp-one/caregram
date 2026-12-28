export type Sex = "M" | "F" | "U";

export interface Person {
  id: string;
  sex: Sex;
  label: string;
  age?: number;
  self?: boolean;
  deceased?: boolean;
  diedAge?: number;
  roles: string[];
  dist?: string;
}

export interface Household {
  id: string;
  label?: string;
  style?: "dashed" | "solid";
  members: string[];
}

export type RelationType = "married" | "divorced" | "separated" | "parent" | "conflict";

export interface Relation {
  type: RelationType;
  from: string[];
  to: string[];
  note?: string;
}

export interface CaregramAST {
  meta: Record<string, string>;
  persons: Record<string, Person>;
  households: Household[];
  relations: Relation[];
}
