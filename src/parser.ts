import { parseDocument } from "yaml";
import { validateLayoutWithRelations } from "./layout";
import { DEFAULT_HOUSEHOLD_FILL } from "./types";
import type {
  CaregramAST,
  DeathMark,
  Ecomap,
  EcomapDirection,
  EcomapIntensity,
  EcomapLine,
  GridSize,
  ImageType,
  Household,
  HouseholdKind,
  HouseholdStyle,
  LayoutConstraint,
  LayoutDirection,
  ParseResult,
  Person,
  Relation,
  RelationType,
  Sex,
} from "./types";

export class CaregramParseError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(errors.join("\n"));
    this.name = "CaregramParseError";
    this.errors = errors;
  }
}

const TOP_LEVEL_KEYS = new Set([
  "version",
  "meta",
  "render",
  "persons",
  "households",
  "relations",
  "ecomaps",
  "layout",
]);

const RENDER_KEYS = new Set(["show_meta", "grid", "image"]);

const PERSON_KEYS = new Set([
  "sex",
  "label",
  "age",
  "self",
  "deceased",
  "died_age",
  "role",
  "dist",
  "kinship",
  "condition",
  "residence",
  "death_mark",
]);

const HOUSEHOLD_KEYS = new Set([
  "id",
  "label",
  "style",
  "kind",
  "members",
  "fill",
]);

const RELATION_KEYS = new Set(["type", "from", "to", "note"]);

const ECOMAP_KEYS = new Set([
  "from",
  "to",
  "line",
  "direction",
  "intensity",
  "note",
]);

const LAYOUT_KEYS = new Set(["person", "relative_to", "direction", "steps"]);

const LAYOUT_DIRECTIONS: readonly LayoutDirection[] = [
  "up",
  "down",
  "left",
  "right",
];

const GRID_SIZES: readonly GridSize[] = ["narrow", "wide"];

const IMAGE_TYPES: readonly ImageType[] = ["png", "svg"];

const RELATION_TYPES: readonly RelationType[] = [
  "married",
  "divorced",
  "separated",
  "parent",
];

const ECOMAP_LINES: readonly EcomapLine[] = [
  "strong",
  "normal",
  "weak",
  "stress",
  "conflict",
  "abuse",
];

const ECOMAP_INTENSITY_LINES = new Set<EcomapLine>(["conflict", "abuse"]);

const INTENSITIES: readonly EcomapIntensity[] = ["low", "medium", "high"];

const ECOMAP_DIRECTIONS: readonly EcomapDirection[] = [
  "none",
  "from_to",
  "to_from",
  "both",
];

const HOUSEHOLD_STYLES: readonly HouseholdStyle[] = ["dashed", "solid"];

const HOUSEHOLD_KINDS: readonly HouseholdKind[] = ["co_residence", "household"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function quoteList(values: readonly string[]): string {
  return values.join(" / ");
}

function isValidHouseholdFill(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === "") return false;
  if (/^[a-zA-Z]+$/.test(trimmed)) return true;
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return true;
  }
  return /^(?:rgb|rgba|hsl|hsla)\(\s*[0-9.,%/\s+deg-]+\s*\)$/.test(trimmed);
}

class Validator {
  readonly errors: string[] = [];
  readonly warnings: string[] = [];

  error(path: string, message: string): void {
    this.errors.push(`${path}: ${message}`);
  }

  warn(path: string, message: string): void {
    this.warnings.push(`${path}: ${message}`);
  }

  unknownKeys(
    path: string,
    raw: Record<string, unknown>,
    allowed: Set<string>,
  ): void {
    for (const key of Object.keys(raw)) {
      if (!allowed.has(key)) {
        this.error(`${path}.${key}`, "未定義の項目です");
      }
    }
  }
}

interface RawSection {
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

export function parseCaregram(input: string): ParseResult {
  const document = parseDocument(input, {
    version: "1.2",
    strict: true,
    uniqueKeys: true,
  });

  if (document.errors.length > 0) {
    throw new CaregramParseError(
      document.errors.map((error) => `YAML構文エラー: ${error.message.trim()}`),
    );
  }

  let raw: unknown;
  try {
    raw = document.toJS();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CaregramParseError([`YAML構文エラー: ${message}`]);
  }

  if (!isRecord(raw)) {
    throw new CaregramParseError([
      "文書: トップレベルはオブジェクトで指定してください",
    ]);
  }

  const v = new Validator();
  v.unknownKeys("文書", raw, TOP_LEVEL_KEYS);

  if ("version" in raw) {
    if (raw.version !== 1) {
      v.error("version", "1 のみ対応しています");
    }
  }

  const parsedMeta = parseMeta(v, raw.meta);
  const parsedRender = parseRender(v, raw.render);
  const sections: RawSection = {
    meta: parsedMeta.meta,
    anonymized: parsedMeta.anonymized,
    showMeta: parsedRender.showMeta,
    gridSize: parsedRender.gridSize,
    imageType: parsedRender.imageType,
    persons: parsePersons(v, raw.persons),
    households: parseHouseholds(v, raw.households),
    relations: parseRelations(v, raw.relations),
    ecomaps: parseEcomaps(v, raw.ecomaps),
    layout: parseLayout(v, raw.layout),
  };

  validateReferences(v, sections);
  validateLayoutConsistency(v, sections);
  validatePersonWarnings(v, raw.persons, sections.persons);

  if (v.errors.length > 0) {
    throw new CaregramParseError(v.errors);
  }

  const ast: CaregramAST = {
    version: 1,
    meta: sections.meta,
    anonymized: sections.anonymized,
    showMeta: sections.showMeta,
    gridSize: sections.gridSize,
    imageType: sections.imageType,
    persons: sections.persons,
    households: sections.households,
    relations: sections.relations,
    ecomaps: sections.ecomaps,
    layout: sections.layout,
  };

  return { ast, warnings: v.warnings };
}

function parseMeta(
  v: Validator,
  value: unknown,
): {
  meta: Record<string, string>;
  anonymized: boolean;
} {
  const meta: Record<string, string> = {};
  let anonymized = false;
  if (value === undefined) return { meta, anonymized };
  if (!isRecord(value)) {
    v.error("meta", "オブジェクトで指定してください");
    return { meta, anonymized };
  }
  for (const [key, item] of Object.entries(value)) {
    if (key === "show") {
      v.error(
        "meta.show",
        "廃止されました。render.show_meta を指定してください",
      );
      continue;
    }
    if (key === "grid") {
      v.error("meta.grid", "廃止されました。render.grid を指定してください");
      continue;
    }
    if (key === "image") {
      v.error("meta.image", "廃止されました。render.image を指定してください");
      continue;
    }
    if (key === "anonymized") {
      if (typeof item !== "boolean") {
        v.error("meta.anonymized", "true / false で指定してください");
        continue;
      }
      anonymized = item;
      continue;
    }
    if (typeof item !== "string") {
      v.error(`meta.${key}`, "文字列で指定してください");
      continue;
    }
    meta[key] = item;
  }
  return { meta, anonymized };
}

function parseRender(
  v: Validator,
  value: unknown,
): {
  showMeta: boolean;
  gridSize: GridSize;
  imageType: ImageType;
} {
  let showMeta = true;
  let gridSize: GridSize = "narrow";
  let imageType: ImageType = "png";
  if (value === undefined) return { showMeta, gridSize, imageType };
  if (!isRecord(value)) {
    v.error("render", "オブジェクトで指定してください");
    return { showMeta, gridSize, imageType };
  }
  v.unknownKeys("render", value, RENDER_KEYS);

  if (value.show_meta !== undefined) {
    if (typeof value.show_meta !== "boolean") {
      v.error("render.show_meta", "true / false で指定してください");
    } else {
      showMeta = value.show_meta;
    }
  }
  if (value.grid !== undefined) {
    if (
      typeof value.grid === "string" &&
      GRID_SIZES.includes(value.grid as GridSize)
    ) {
      gridSize = value.grid as GridSize;
    } else {
      v.error(
        "render.grid",
        `${quoteList(GRID_SIZES)} のいずれかを指定してください`,
      );
    }
  }
  if (value.image !== undefined) {
    if (
      typeof value.image === "string" &&
      IMAGE_TYPES.includes(value.image as ImageType)
    ) {
      imageType = value.image as ImageType;
    } else {
      v.error(
        "render.image",
        `${quoteList(IMAGE_TYPES)} のいずれかを指定してください`,
      );
    }
  }
  return { showMeta, gridSize, imageType };
}

function parsePersons(
  v: Validator,
  value: unknown,
): Record<string, Person> {
  const persons: Record<string, Person> = {};
  if (value === undefined) return persons;
  if (!isRecord(value)) {
    v.error("persons", "人物 ID をキーとするオブジェクトで指定してください");
    return persons;
  }

  for (const [id, item] of Object.entries(value)) {
    const path = `persons.${id}`;
    if (!id.trim()) {
      v.error(path, "人物 ID は空にできません");
      continue;
    }
    if (!isRecord(item)) {
      v.error(path, "属性オブジェクトで指定してください");
      continue;
    }
    v.unknownKeys(path, item, PERSON_KEYS);

    let sex: Sex = "U";
    if (item.sex !== undefined) {
      if (typeof item.sex === "string" && ["M", "F", "U"].includes(item.sex)) {
        sex = item.sex as Sex;
      } else {
        v.error(`${path}.sex`, "M / F / U のいずれかを指定してください");
      }
    }

    let age: number | undefined;
    if (item.age !== undefined) {
      if (isNonNegativeInteger(item.age)) {
        age = item.age;
      } else {
        v.error(`${path}.age`, "0 以上の整数で指定してください");
      }
    }

    let self = false;
    if (item.self !== undefined) {
      if (typeof item.self === "boolean") {
        self = item.self;
      } else {
        v.error(`${path}.self`, "true / false で指定してください");
      }
    }

    let deceased = false;
    if (item.deceased !== undefined) {
      if (typeof item.deceased === "boolean") {
        deceased = item.deceased;
      } else {
        v.error(`${path}.deceased`, "true / false で指定してください");
      }
    }

    let diedAge: number | undefined;
    if (item.died_age !== undefined) {
      if (isNonNegativeInteger(item.died_age)) {
        diedAge = item.died_age;
      } else {
        v.error(`${path}.died_age`, "0 以上の整数で指定してください");
      }
    }

    let roles: string[] = [];
    if (item.role !== undefined) {
      if (
        Array.isArray(item.role) &&
        item.role.every((role) => typeof role === "string")
      ) {
        roles = item.role as string[];
      } else {
        v.error(`${path}.role`, "文字列の配列で指定してください");
      }
    }

    const stringFields = [
      ["label", item.label],
      ["dist", item.dist],
      ["kinship", item.kinship],
      ["condition", item.condition],
      ["residence", item.residence],
    ] as const;
    for (const [key, rawValue] of stringFields) {
      if (rawValue !== undefined && typeof rawValue !== "string") {
        v.error(`${path}.${key}`, "文字列で指定してください");
      }
    }

    let deathMark: DeathMark = "cross";
    if (item.death_mark !== undefined) {
      if (item.death_mark === "black" || item.death_mark === "cross") {
        deathMark = item.death_mark;
      } else {
        v.error(`${path}.death_mark`, "black / cross のいずれかを指定してください");
      }
    }

    const label =
      typeof item.label === "string"
        ? item.label
        : typeof item.kinship === "string"
          ? item.kinship
          : id;

    persons[id] = {
      id,
      sex,
      label,
      age,
      self,
      deceased,
      diedAge,
      roles,
      dist: typeof item.dist === "string" ? item.dist : undefined,
      kinship:
        typeof item.kinship === "string" ? item.kinship : undefined,
      condition:
        typeof item.condition === "string" ? item.condition : undefined,
      residence:
        typeof item.residence === "string" ? item.residence : undefined,
      deathMark,
    };
  }
  return persons;
}

function validatePersonWarnings(
  v: Validator,
  rawPersons: unknown,
  persons: Record<string, Person>,
): void {
  if (!isRecord(rawPersons)) return;
  for (const [id, person] of Object.entries(persons)) {
    const raw = rawPersons[id];
    if (
      person.deceased &&
      person.age !== undefined &&
      person.diedAge === undefined
    ) {
      v.warn(
        `persons.${id}`,
        "deceased: true の人物に age が指定されています。享年は died_age で指定してください",
      );
    }
    if (isRecord(raw) && raw.death_mark !== undefined && !person.deceased) {
      v.warn(`persons.${id}.death_mark`, "deceased: true のときのみ有効です");
    }
  }
}

function parseHouseholds(v: Validator, value: unknown): Household[] {
  const households: Household[] = [];
  if (value === undefined) return households;
  if (!Array.isArray(value)) {
    v.error("households", "世帯オブジェクトの配列で指定してください");
    return households;
  }

  const seenIds = new Set<string>();
  value.forEach((item, index) => {
    const basePath = `households[${index}]`;
    if (!isRecord(item)) {
      v.error(basePath, "オブジェクトで指定してください");
      return;
    }
    v.unknownKeys(basePath, item, HOUSEHOLD_KEYS);

    let id = "";
    if (!isNonEmptyString(item.id)) {
      v.error(`${basePath}.id`, "空でない文字列で指定してください");
    } else {
      id = item.id;
      if (seenIds.has(id)) {
        v.error(`${basePath}.id`, `世帯 ID "${id}" が重複しています`);
      }
      seenIds.add(id);
    }

    let members: string[] = [];
    if (item.members !== undefined) {
      if (
        Array.isArray(item.members) &&
        item.members.every((member) => typeof member === "string")
      ) {
        members = item.members as string[];
      } else {
        v.error(`${basePath}.members`, "人物 ID の配列で指定してください");
      }
    }

    if (item.label !== undefined && typeof item.label !== "string") {
      v.error(`${basePath}.label`, "文字列で指定してください");
    }

    let style: HouseholdStyle = "dashed";
    if (item.style !== undefined) {
      if (
        typeof item.style === "string" &&
        (HOUSEHOLD_STYLES as readonly string[]).includes(item.style)
      ) {
        style = item.style as HouseholdStyle;
      } else {
        v.error(`${basePath}.style`, "solid / dashed のいずれかを指定してください");
      }
    }

    let kind: HouseholdKind = "co_residence";
    if (item.kind !== undefined) {
      if (
        typeof item.kind === "string" &&
        (HOUSEHOLD_KINDS as readonly string[]).includes(item.kind)
      ) {
        kind = item.kind as HouseholdKind;
      } else {
        v.error(
          `${basePath}.kind`,
          "co_residence / household のいずれかを指定してください",
        );
      }
    }

    let fill = DEFAULT_HOUSEHOLD_FILL;
    if (item.fill !== undefined) {
      if (typeof item.fill !== "string" || !isValidHouseholdFill(item.fill)) {
        v.error(
          `${basePath}.fill`,
          "CSS カラー（#rrggbb / rgb(...) / hsl(...) / 色名）または none を指定してください",
        );
      } else {
        fill = item.fill.trim();
      }
    }

    households.push({
      id,
      label: typeof item.label === "string" ? item.label : undefined,
      style,
      kind,
      members,
      fill,
    });
  });

  return households;
}

function parseIdArray(v: Validator, path: string, value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    v.error(path, "1 つ以上の人物 ID の配列で指定してください");
    return [];
  }
  const result: string[] = [];
  for (const entry of value) {
    if (!isNonEmptyString(entry)) {
      v.error(path, "人物 ID は空でない文字列で指定してください");
      continue;
    }
    result.push(entry);
  }
  return result;
}

function parseRelations(v: Validator, value: unknown): Relation[] {
  const relations: Relation[] = [];
  if (value === undefined) return relations;
  if (!Array.isArray(value)) {
    v.error("relations", "関係オブジェクトの配列で指定してください");
    return relations;
  }

  value.forEach((item, index) => {
    const path = `relations[${index}]`;
    if (!isRecord(item)) {
      v.error(path, "オブジェクトで指定してください");
      return;
    }
    v.unknownKeys(path, item, RELATION_KEYS);

    let type: RelationType | null = null;
    if (
      typeof item.type === "string" &&
      (RELATION_TYPES as readonly string[]).includes(item.type)
    ) {
      type = item.type as RelationType;
    } else {
      v.error(
        `${path}.type`,
        `未対応または未指定の関係型です（対応: ${quoteList(RELATION_TYPES)}）`,
      );
    }

    const from = parseIdArray(v, `${path}.from`, item.from);
    const to = parseIdArray(v, `${path}.to`, item.to);

    if (type !== null) {
      const single = type !== "parent";
      if (single && item.from !== undefined && from.length > 1) {
        v.error(`${path}.from`, `${type} は人物 ID を 1 つ指定してください`);
      }
      if (single && item.to !== undefined && to.length > 1) {
        v.error(`${path}.to`, `${type} は人物 ID を 1 つ指定してください`);
      }
    }

    if (item.note !== undefined && typeof item.note !== "string") {
      v.error(`${path}.note`, "文字列で指定してください");
    }

    if (type !== null && from.length > 0 && to.length > 0) {
      relations.push({
        type,
        from,
        to,
        note: typeof item.note === "string" ? item.note : undefined,
      });
    }
  });

  return relations;
}

function parseEcomaps(v: Validator, value: unknown): Ecomap[] {
  const ecomaps: Ecomap[] = [];
  if (value === undefined) return ecomaps;
  if (!Array.isArray(value)) {
    v.error("ecomaps", "エコマップ関係オブジェクトの配列で指定してください");
    return ecomaps;
  }

  value.forEach((item, index) => {
    const path = `ecomaps[${index}]`;
    if (!isRecord(item)) {
      v.error(path, "オブジェクトで指定してください");
      return;
    }
    v.unknownKeys(path, item, ECOMAP_KEYS);

    let from = "";
    if (!isNonEmptyString(item.from)) {
      v.error(`${path}.from`, "人物 ID を 1 つ指定してください");
    } else {
      from = item.from;
    }

    let to = "";
    if (!isNonEmptyString(item.to)) {
      v.error(`${path}.to`, "人物 ID を 1 つ指定してください");
    } else {
      to = item.to;
    }

    let line: EcomapLine = "normal";
    if (item.line !== undefined) {
      if (
        typeof item.line === "string" &&
        (ECOMAP_LINES as readonly string[]).includes(item.line)
      ) {
        line = item.line as EcomapLine;
      } else {
        v.error(
          `${path}.line`,
          "strong / normal / weak / stress / conflict / abuse のいずれかを指定してください",
        );
      }
    }

    let direction: EcomapDirection = ECOMAP_INTENSITY_LINES.has(line)
      ? "from_to"
      : "none";
    if (item.direction !== undefined) {
      if (
        typeof item.direction === "string" &&
        (ECOMAP_DIRECTIONS as readonly string[]).includes(item.direction)
      ) {
        direction = item.direction as EcomapDirection;
      } else {
        v.error(
          `${path}.direction`,
          "none / from_to / to_from / both のいずれかを指定してください",
        );
      }
    }

    let intensity: EcomapIntensity = "medium";
    if (item.intensity !== undefined) {
      if (
        typeof item.intensity === "string" &&
        (INTENSITIES as readonly string[]).includes(item.intensity)
      ) {
        if (!ECOMAP_INTENSITY_LINES.has(line)) {
          v.error(
            `${path}.intensity`,
            "conflict / abuse でのみ指定できます",
          );
        } else {
          intensity = item.intensity as EcomapIntensity;
        }
      } else {
        v.error(
          `${path}.intensity`,
          "low / medium / high のいずれかを指定してください",
        );
      }
    }

    if (item.note !== undefined && typeof item.note !== "string") {
      v.error(`${path}.note`, "文字列で指定してください");
    }

    if (from && to) {
      ecomaps.push({
        from,
        to,
        line,
        direction,
        intensity,
        note: typeof item.note === "string" ? item.note : undefined,
      });
    }
  });

  return ecomaps;
}

function parseLayout(v: Validator, value: unknown): LayoutConstraint[] {
  const layout: LayoutConstraint[] = [];
  if (value === undefined) return layout;
  if (!Array.isArray(value)) {
    v.error("layout", "相対配置オブジェクトの配列で指定してください");
    return layout;
  }

  const seenAxes = new Set<string>();
  value.forEach((item, index) => {
    const path = `layout[${index}]`;
    if (!isRecord(item)) {
      v.error(path, "オブジェクトで指定してください");
      return;
    }
    if (item.dx !== undefined || item.dy !== undefined) {
      v.error(
        path,
        "dx / dy は廃止されました。direction（up / down / left / right）と steps を指定してください",
      );
      return;
    }
    for (const key of Object.keys(item)) {
      if (key === "dx" || key === "dy") continue;
      if (!LAYOUT_KEYS.has(key)) {
        v.error(`${path}.${key}`, "未定義の項目です");
      }
    }

    let person = "";
    if (!isNonEmptyString(item.person)) {
      v.error(`${path}.person`, "人物 ID を 1 つ指定してください");
    } else {
      person = item.person;
    }

    let relativeTo = "";
    if (!isNonEmptyString(item.relative_to)) {
      v.error(`${path}.relative_to`, "人物 ID を 1 つ指定してください");
    } else {
      relativeTo = item.relative_to;
    }

    let direction: LayoutDirection | undefined;
    if (
      !isNonEmptyString(item.direction) ||
      !(LAYOUT_DIRECTIONS as readonly string[]).includes(item.direction)
    ) {
      v.error(
        `${path}.direction`,
        "up / down / left / right のいずれかを指定してください",
      );
    } else {
      direction = item.direction as LayoutDirection;
    }

    let steps = 1;
    if (item.steps !== undefined) {
      if (isInteger(item.steps) && item.steps >= 1) {
        steps = item.steps;
      } else {
        v.error(`${path}.steps`, "1 以上の整数で指定してください");
      }
    }

    if (!person || !relativeTo) return;
    if (person === relativeTo) {
      v.error(`${path}.relative_to`, "自身を基準にできません");
      return;
    }
    if (!direction) return;

    const axis =
      direction === "left" || direction === "right"
        ? "horizontal"
        : "vertical";
    const axisKey = JSON.stringify([person, relativeTo, axis]);
    if (seenAxes.has(axisKey)) {
      v.error(
        `${path}.direction`,
        "同じ人物と基準に対して左右（または上下）の指定が重複しています",
      );
      return;
    }
    seenAxes.add(axisKey);
    layout.push({ person, relativeTo, direction, steps });
  });

  return layout;
}

function validateLayoutConsistency(v: Validator, sections: RawSection): void {
  const errors = validateLayoutWithRelations({
    persons: sections.persons,
    relations: sections.relations,
    layout: sections.layout,
  });
  for (const error of errors) {
    v.error(error.path, error.message);
  }
}

function validateReferences(v: Validator, sections: RawSection): void {
  const personIds = new Set(Object.keys(sections.persons));

  sections.households.forEach((household, index) => {
    household.members.forEach((member) => {
      if (!personIds.has(member)) {
        v.warn(
          `households[${index}].members`,
          `未定義の人物 ID "${member}" を参照しています`,
        );
      }
    });
  });

  sections.relations.forEach((relation, index) => {
    for (const id of relation.from) {
      if (!personIds.has(id)) {
        v.warn(
          `relations[${index}].from`,
          `未定義の人物 ID "${id}" を参照しています`,
        );
      }
    }
    for (const id of relation.to) {
      if (!personIds.has(id)) {
        v.warn(
          `relations[${index}].to`,
          `未定義の人物 ID "${id}" を参照しています`,
        );
      }
    }
  });

  sections.ecomaps.forEach((ecomap, index) => {
    if (!personIds.has(ecomap.from)) {
      v.warn(
        `ecomaps[${index}].from`,
        `未定義の人物 ID "${ecomap.from}" を参照しています`,
      );
    }
    if (!personIds.has(ecomap.to)) {
      v.warn(
        `ecomaps[${index}].to`,
        `未定義の人物 ID "${ecomap.to}" を参照しています`,
      );
    }
  });

  sections.layout.forEach((entry, index) => {
    if (!personIds.has(entry.person)) {
      v.warn(
        `layout[${index}].person`,
        `未定義の人物 ID "${entry.person}" を参照しています`,
      );
    }
    if (!personIds.has(entry.relativeTo)) {
      v.warn(
        `layout[${index}].relative_to`,
        `未定義の人物 ID "${entry.relativeTo}" を参照しています`,
      );
    }
  });
}
