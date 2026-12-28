import type { CaregramAST, Household, Person, Relation, Sex } from "./types";

function parseInlineObject(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  const inner = raw.trim().replace(/^\{/, "").replace(/\}$/, "").trim();
  if (!inner) return result;

  const parts: string[] = [];
  let buf = "";
  let bracketDepth = 0;
  let inQuotes = false;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '"') inQuotes = !inQuotes;
    if (!inQuotes) {
      if (ch === "[") bracketDepth += 1;
      if (ch === "]") bracketDepth -= 1;
      if (ch === "," && bracketDepth === 0) {
        parts.push(buf.trim());
        buf = "";
        continue;
      }
    }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());

  for (const part of parts) {
    const idx = part.indexOf(":");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    result[key] = val;
  }
  return result;
}

function unquote(val: string): string {
  return val.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1").trim();
}

function parseArray(val?: string): string[] {
  if (!val) return [];
  return val
    .trim()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .split(",")
    .map((s) => unquote(s.trim()))
    .filter(Boolean);
}

function hasBalancedObject(raw: string): boolean {
  let depth = 0;
  let inQuotes = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '"') inQuotes = !inQuotes;
    if (inQuotes) continue;
    if (ch === "{") depth += 1;
    if (ch === "}") depth -= 1;
  }

  return depth === 0;
}

export function parseCaregram(input: string): CaregramAST {
  const ast: CaregramAST = {
    meta: {},
    persons: {},
    households: [],
    relations: [],
  };

  let section: "meta" | "persons" | "households" | "relations" | "" = "";
  let currentHousehold: Household | null = null;
  let pendingPersonId: string | null = null;
  let pendingPersonObject = "";

  const lines = input.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "").trimEnd();
    if (!line.trim()) continue;

    const trimmed = line.trim();
    if (pendingPersonId) {
      pendingPersonObject += ` ${trimmed}`;
      if (!hasBalancedObject(pendingPersonObject)) continue;

      const id = pendingPersonId;
      const obj = parseInlineObject(pendingPersonObject);
      const sexRaw = (obj.sex ?? "U").toUpperCase();
      const sex: Sex = sexRaw === "M" || sexRaw === "F" ? sexRaw : "U";

      ast.persons[id] = {
        id,
        sex,
        label: obj.label ? unquote(obj.label) : id,
        age: obj.age ? Number(obj.age) : undefined,
        self: obj.self === "true",
        deceased: obj.deceased === "true",
        diedAge: obj.died_age ? Number(obj.died_age) : undefined,
        roles: parseArray(obj.role),
        dist: obj.dist ? unquote(obj.dist) : undefined,
      };
      pendingPersonId = null;
      pendingPersonObject = "";
      continue;
    }

    if (/^(meta|persons|households|relations):$/.test(trimmed)) {
      section = trimmed.slice(0, -1) as "meta" | "persons" | "households" | "relations";
      currentHousehold = null;
      continue;
    }

    if (section === "meta") {
      const idx = trimmed.indexOf(":");
      if (idx > -1) {
        ast.meta[trimmed.slice(0, idx).trim()] = unquote(trimmed.slice(idx + 1).trim());
      }
    } else if (section === "persons") {
      const idx = trimmed.indexOf(":");
      if (idx === -1) continue;
      const id = trimmed.slice(0, idx).trim();
      const rawObject = trimmed.slice(idx + 1).trim();
      if (rawObject.startsWith("{") && !hasBalancedObject(rawObject)) {
        pendingPersonId = id;
        pendingPersonObject = rawObject;
        continue;
      }

      const obj = parseInlineObject(rawObject);
      const sexRaw = (obj.sex ?? "U").toUpperCase();
      const sex: Sex = sexRaw === "M" || sexRaw === "F" ? sexRaw : "U";

      const person: Person = {
        id,
        sex,
        label: obj.label ? unquote(obj.label) : id,
        age: obj.age ? Number(obj.age) : undefined,
        self: obj.self === "true",
        deceased: obj.deceased === "true",
        diedAge: obj.died_age ? Number(obj.died_age) : undefined,
        roles: parseArray(obj.role),
        dist: obj.dist ? unquote(obj.dist) : undefined,
      };
      ast.persons[id] = person;
    } else if (section === "households") {
      const indent = rawLine.length - rawLine.trimStart().length;
      if (indent <= 2 && trimmed.endsWith(":")) {
        currentHousehold = {
          id: trimmed.slice(0, -1).trim(),
          members: [],
          style: "dashed",
        };
        ast.households.push(currentHousehold);
      } else if (currentHousehold) {
        const idx = trimmed.indexOf(":");
        if (idx === -1) continue;
        const key = trimmed.slice(0, idx).trim();
        const val = trimmed.slice(idx + 1).trim();
        if (key === "members") currentHousehold.members = parseArray(val);
        if (key === "label") currentHousehold.label = unquote(val);
        if (key === "style") currentHousehold.style = val === "solid" ? "solid" : "dashed";
      }
    } else if (section === "relations") {
      const rel = parseRelationLine(trimmed);
      if (rel) ast.relations.push(rel);
    }
  }

  return ast;
}

function parseRelationLine(line: string): Relation | null {
  // 婚姻・別居・離婚: p2 --(married:1962, deceased)--> p1
  const coupleMatch = line.match(/^([\w]+)\s*--\(([^)]*)\)-->\s*([\w]+)$/);
  if (coupleMatch) {
    const [, from, info, to] = coupleMatch;
    const type = info.includes("divorced")
      ? "divorced"
      : info.includes("separated")
      ? "separated"
      : "married";
    return { type, from: [from], to: [to], note: info.trim() };
  }

  // 葛藤・注意線: c2 -.(conflict:low).-> c1
  const conflictMatch = line.match(/^([\w]+)\s*-\.\(([^)]*)\)\.->\s*([\w]+)$/);
  if (conflictMatch) {
    const [, from, info, to] = conflictMatch;
    return { type: "conflict", from: [from], to: [to], note: info.trim() };
  }

  // 親子: p1, p2 -> [c1, c2]
  const parentMatch = line.match(/^([^->]+)->\s*(.+)$/);
  if (parentMatch) {
    const from = parentMatch[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const to = parseArray(parentMatch[2].trim());
    return { type: "parent", from, to: to.length > 0 ? to : [parentMatch[2].trim()] };
  }

  return null;
}
