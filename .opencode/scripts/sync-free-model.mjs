#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const PRIMARY_ROLES = ["plan", "tuner"];
const VISION_ROLES = [];
const LOCAL_MODEL = "ollama/qwen3.5:9b";
const LOCAL_ROLES = [
  "hybrid",
  "explore",
  "worker-fast",
  "vision-dsl",
  "reviewer",
  "usage-analyst",
];
const CATALOG_URL = "https://models.opencode.ai/experimental/v2.0/api.json?type=chat,image";
const LOCAL_VISION_FALLBACK = LOCAL_MODEL;

function parseArgs(argv) {
  const args = {
    config: path.resolve(process.cwd(), "opencode.jsonc"),
    model: process.env.OPENCODE_FREE_MODEL || "",
    visionModel: process.env.OPENCODE_FREE_VISION_MODEL || "",
    dryRun: false,
    list: false,
    standalone: false,
    noCatalog: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--config" && argv[i + 1]) {
      args.config = path.resolve(process.cwd(), argv[++i]);
    } else if (token === "--model" && argv[i + 1]) {
      args.model = argv[++i];
    } else if (token === "--vision-model" && argv[i + 1]) {
      args.visionModel = argv[++i];
    } else if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--list") {
      args.list = true;
    } else if (token === "--standalone") {
      args.standalone = true;
    } else if (token === "--no-catalog") {
      args.noCatalog = true;
    } else if (token === "--help" || token === "-h") {
      printHelp();
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${token}`);
      printHelp();
      process.exit(1);
    }
  }
  return args;
}

function printHelp() {
  console.log(`Usage: node .opencode/scripts/sync-free-model.mjs [options]

Options:
  --config <path>         Path to opencode.jsonc (default: ./opencode.jsonc)
  --model <id>            Explicitly set DYNAMIC_FREE_PRIMARY (plan/tuner)
  --vision-model <id>     Explicitly set DYNAMIC_FREE_VISION (reserved; no cloud vision role by default)
  --list                  List detected free-tier candidate models with vision status
  --dry-run               Print planned changes without writing or backing up
  --standalone            Pass --standalone to \`opencode models\`
  --no-catalog            Skip remote models.opencode.ai capability lookup
  -h, --help              Show this help message`);
}

function runOpencodeModels(useStandalone) {
  const cmdArgs = useStandalone ? ["--standalone", "models"] : ["models"];
  const output = execFileSync("opencode", cmdArgs, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes("/") && !/\s/.test(line));
}

function discoverModels(forceStandalone) {
  try {
    const list = runOpencodeModels(forceStandalone);
    if (list.length > 0 || forceStandalone) return list;
  } catch (err) {
    if (forceStandalone) throw err;
  }
  return runOpencodeModels(true);
}

async function fetchCatalogCapabilities(skipCatalog) {
  const map = new Map();
  if (skipCatalog) return { map, ok: false, skipped: true };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(CATALOG_URL, { signal: controller.signal });
    if (!res.ok) return { map, ok: false, skipped: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    const ocModels = data?.opencode?.models || {};
    for (const [modelId, meta] of Object.entries(ocModels)) {
      const inputs = meta?.capabilities?.input || meta?.modalities?.input || meta?.input || [];
      const supportsImage = Array.isArray(inputs) && inputs.some((t) => t === "image" || t === "image/png");
      const supportsTools = Boolean(meta?.capabilities?.tools?.supported ?? meta?.capabilities?.tools ?? meta?.tool_call);
      map.set(`opencode/${modelId}`, { inputs, supportsImage, supportsTools });
    }
    return { map, ok: true, skipped: false };
  } catch (err) {
    return { map, ok: false, skipped: false, error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

function rankFreeCandidates(models, priority) {
  const score = (id) => {
    const idx = priority.findIndex((re) => re.test(id));
    return idx === -1 ? priority.length : idx;
  };
  return [...new Set(models)].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}

function extractFreeCandidates(models) {
  const free = models.filter((id) => {
    if (id.startsWith("ollama/")) return false;
    return (
      /-free(?:#.*)?$/i.test(id) ||
      /:free(?:#.*)?$/i.test(id) ||
      id === "opencode/big-pickle"
    );
  });

  const primaryPriority = [
    /deepseek.*free/i,
    /qwen.*free/i,
    /glm.*free/i,
    /mimo.*free/i,
    /muse.*ember.*free/i,
    /crux.*free/i,
    /flint.*free/i,
    /hy4.*free/i,
    /nemotron.*lightning.*free/i,
    /-free$/i,
    /:free$/i,
    /^opencode\/big-pickle$/i,
  ];

  return rankFreeCandidates(free, primaryPriority);
}

function pickVisionCandidate(freeCandidates, catalogMap) {
  const visionPriority = [
    /deepseek.*free/i,
    /qwen.*free/i,
    /mimo.*free/i,
    /muse.*ember.*free/i,
    /crux.*free/i,
    /hy4.*free/i,
    /-free$/i,
    /:free$/i,
  ];
  const verified = freeCandidates.filter((id) => catalogMap.get(id)?.supportsImage === true);
  return rankFreeCandidates(verified, visionPriority)[0] || "";
}

function stripJsonc(raw) {
  let out = "";
  let i = 0;
  let inString = false;
  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inString) {
      out += ch;
      if (ch === "\\" && i + 1 < raw.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < raw.length && raw[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < raw.length && !(raw[i] === "*" && raw[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  // Remove trailing commas outside strings.
  let cleaned = "";
  inString = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (ch === "\\" && j + 1 < out.length) {
        cleaned += out[j + 1];
        j += 1;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ",") {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k += 1;
      if (out[k] === "}" || out[k] === "]") continue;
    }
    cleaned += ch;
  }
  return cleaned;
}

/**
 * Find exact raw string literal spans for <sectionKey>.<role>.model in a JSONC document
 * so comments and formatting stay untouched when updating models.
 */
function findAgentModelSpans(raw, sectionKey) {
  const spans = new Map();
  let i = 0;
  const len = raw.length;

  function skipWsAndComments() {
    while (i < len) {
      const ch = raw[i];
      const next = raw[i + 1];
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      if (ch === "/" && next === "/") {
        while (i < len && raw[i] !== "\n") i += 1;
        continue;
      }
      if (ch === "/" && next === "*") {
        i += 2;
        while (i < len && !(raw[i] === "*" && raw[i + 1] === "/")) i += 1;
        i += 2;
        continue;
      }
      break;
    }
  }

  function readStringToken() {
    const start = i;
    i += 1; // opening quote
    let value = "";
    while (i < len) {
      const ch = raw[i];
      if (ch === "\\") {
        value += raw.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '"') {
        i += 1;
        return { start, end: i, value: JSON.parse(`"${value}"`) };
      }
      value += ch;
      i += 1;
    }
    throw new Error("Unterminated string in JSONC");
  }

  function skipValue() {
    skipWsAndComments();
    const ch = raw[i];
    if (ch === '"') {
      readStringToken();
    } else if (ch === "{") {
      i += 1;
      while (i < len) {
        skipWsAndComments();
        if (raw[i] === "}") {
          i += 1;
          return;
        }
        readStringToken();
        skipWsAndComments();
        if (raw[i] === ":") i += 1;
        skipValue();
        skipWsAndComments();
        if (raw[i] === ",") i += 1;
      }
    } else if (ch === "[") {
      i += 1;
      while (i < len) {
        skipWsAndComments();
        if (raw[i] === "]") {
          i += 1;
          return;
        }
        skipValue();
        skipWsAndComments();
        if (raw[i] === ",") i += 1;
      }
    } else {
      while (i < len && !/[\s,}\]]/.test(raw[i])) i += 1;
    }
  }

  skipWsAndComments();
  if (raw[i] !== "{") return spans;
  i += 1;
  while (i < len) {
    skipWsAndComments();
    if (raw[i] === "}") break;
    const topKey = readStringToken().value;
    skipWsAndComments();
    if (raw[i] === ":") i += 1;
    skipWsAndComments();
    if (topKey === sectionKey && raw[i] === "{") {
      i += 1;
      while (i < len) {
        skipWsAndComments();
        if (raw[i] === "}") {
          i += 1;
          break;
        }
        const roleKey = readStringToken().value;
        skipWsAndComments();
        if (raw[i] === ":") i += 1;
        skipWsAndComments();
        if (raw[i] === "{") {
          i += 1;
          while (i < len) {
            skipWsAndComments();
            if (raw[i] === "}") {
              i += 1;
              break;
            }
            const propKey = readStringToken().value;
            skipWsAndComments();
            if (raw[i] === ":") i += 1;
            skipWsAndComments();
            if (propKey === "model" && raw[i] === '"') {
              const token = readStringToken();
              spans.set(roleKey, token);
            } else {
              skipValue();
            }
            skipWsAndComments();
            if (raw[i] === ",") i += 1;
          }
        } else {
          skipValue();
        }
        skipWsAndComments();
        if (raw[i] === ",") i += 1;
      }
    } else {
      skipValue();
    }
    skipWsAndComments();
    if (raw[i] === ",") i += 1;
  }
  return spans;
}

function validateModelId(id, label) {
  if (!/^[^/#]+\/[^#]+(?:#[^#]+)?$/.test(id)) {
    console.error(`Invalid ${label} format: "${id}". Expected provider/model.`);
    process.exit(1);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const catalog = await fetchCatalogCapabilities(args.noCatalog);
  const syncVision = VISION_ROLES.length > 0;

  let selectedPrimary = args.model;
  let selectedVision = args.visionModel;
  let freeCandidates = [];

  if (!syncVision && args.visionModel) {
    console.warn("[warn] No cloud vision roles are configured; --vision-model is ignored.");
  }

  if (!selectedPrimary || (syncVision && !selectedVision) || args.list) {
    const allModels = discoverModels(args.standalone);
    freeCandidates = extractFreeCandidates(allModels);

    if (args.list) {
      if (freeCandidates.length === 0) {
        console.error("No free-tier cloud models detected from `opencode models`.");
        process.exit(1);
      }
      if (!catalog.ok && !catalog.skipped) {
        console.warn(`[warn] Catalog lookup failed (${catalog.error}); vision support marked [unknown].`);
      }
      for (const id of freeCandidates) {
        const cap = catalog.map.get(id);
        const tag = cap ? (cap.supportsImage ? "[vision]" : "[text-only]") : "[unknown]";
        console.log(`${id} ${tag}`);
      }
      return;
    }

    if (!selectedPrimary) {
      if (freeCandidates.length === 0) {
        console.error("No free-tier cloud models detected. Specify one with --model provider/model.");
        process.exit(1);
      }
      selectedPrimary = freeCandidates[0];
    }

    if (syncVision && !selectedVision && catalog.ok) {
      selectedVision = pickVisionCandidate(freeCandidates, catalog.map);
    }
  }

  validateModelId(selectedPrimary, "primary model");
  if (syncVision && selectedVision) validateModelId(selectedVision, "vision model");

  if (!fs.existsSync(args.config)) {
    console.error(`Config file not found: ${args.config}`);
    process.exit(1);
  }

  // Warn if a legacy opencode.json sits beside opencode.jsonc.
  const configDir = path.dirname(args.config);
  const legacyPath = path.join(configDir, "opencode.json");
  if (path.basename(args.config) === "opencode.jsonc" && fs.existsSync(legacyPath)) {
    console.warn(`[warn] Legacy ${legacyPath} exists alongside opencode.jsonc and may cause conflicting overrides.`);
  }

  const raw = fs.readFileSync(args.config, "utf8");
  const config = JSON.parse(stripJsonc(raw));
  const sectionKey = config.agents ? "agents" : config.agent ? "agent" : "agents";
  const spans = findAgentModelSpans(raw, sectionKey);

  if (syncVision) {
    if (!selectedVision) {
      const existingVision = config[sectionKey]?.["vision-dsl"]?.model;
      if (existingVision) {
        selectedVision = existingVision;
        if (!catalog.ok && !catalog.skipped) {
          console.warn(`[warn] Catalog lookup failed (${catalog.error}); keeping current vision-dsl model: ${selectedVision}`);
        } else {
          console.warn(`[warn] No verified cloud vision free model found; keeping current vision-dsl model: ${selectedVision}`);
        }
      } else {
        selectedVision = LOCAL_VISION_FALLBACK;
        console.warn(`[warn] No verified cloud vision free model found; falling back to ${LOCAL_VISION_FALLBACK}`);
      }
    } else if (catalog.ok && !args.visionModel && catalog.map.get(selectedVision)?.supportsImage === false) {
      console.error(`[error] Selected vision model ${selectedVision} is marked text-only in OpenCode catalog.`);
      process.exit(1);
    } else if (catalog.ok && args.visionModel && catalog.map.get(args.visionModel)?.supportsImage === false) {
      console.warn(`[warn] Explicitly requested --vision-model ${args.visionModel} is marked text-only in OpenCode catalog.`);
    }
  }

  for (const role of LOCAL_ROLES) {
    const model = config[sectionKey]?.[role]?.model;
    if (model && model !== LOCAL_MODEL) {
      console.warn(
        `[warn] ${sectionKey}.${role}.model is "${model}"; local-first roles should use "${LOCAL_MODEL}".`,
      );
    }
  }

  const planned = [
    ...PRIMARY_ROLES.map((role) => ({ role, target: selectedPrimary })),
    ...VISION_ROLES.map((role) => ({ role, target: selectedVision })),
  ];

  const changes = [];
  const missingRoles = [];
  for (const { role, target } of planned) {
    const span = spans.get(role);
    if (!span) {
      if (config[sectionKey]?.[role]) {
        console.warn(`[warn] ${sectionKey}.${role}.model not found as inline string literal; skipped.`);
      } else {
        missingRoles.push(role);
      }
      continue;
    }
    if (span.value !== target) {
      changes.push({ role, from: span.value, to: target, start: span.start, end: span.end });
    }
  }

  if (args.dryRun) {
    console.log(`[dry-run] Selected primary free model (DYNAMIC_FREE_PRIMARY): ${selectedPrimary}`);
    if (syncVision) {
      const vCap = catalog.map.get(selectedVision);
      const vTag = vCap ? (vCap.supportsImage ? "vision verified" : "text-only") : "unverified";
      console.log(`[dry-run] Selected vision model (DYNAMIC_FREE_VISION): ${selectedVision} (${vTag})`);
    } else {
      console.log("[dry-run] DYNAMIC_FREE_VISION: reserved (no cloud vision roles)");
    }
    console.log(`[dry-run] Local-first roles: ${LOCAL_ROLES.join(", ")} -> ${LOCAL_MODEL}`);
    console.log(`[dry-run] Target file: ${args.config}`);
    if (missingRoles.length > 0) {
      console.log(`[dry-run] Roles not defined in config (skipped): ${missingRoles.join(", ")}`);
    }
    if (changes.length === 0) {
      console.log("[dry-run] Already up to date.");
    } else {
      for (const c of changes) {
        console.log(`[dry-run] ${sectionKey}.${c.role}.model: ${c.from} -> ${c.to}`);
      }
    }
    return;
  }

  const backupPath = `${args.config}.bak`;
  fs.copyFileSync(args.config, backupPath);

  if (changes.length === 0) {
    const visionSummary = syncVision ? `, vision: ${selectedVision}` : "";
    console.log(`Already up to date (primary: ${selectedPrimary}${visionSummary}). Backup saved to ${backupPath}.`);
    return;
  }

  // Apply replacements from end to start so character offsets stay valid.
  let updated = raw;
  const sorted = [...changes].sort((a, b) => b.start - a.start);
  for (const c of sorted) {
    updated = `${updated.slice(0, c.start)}${JSON.stringify(c.to)}${updated.slice(c.end)}`;
  }

  // Sanity-parse updated JSONC before writing.
  JSON.parse(stripJsonc(updated));
  fs.writeFileSync(args.config, updated, "utf8");

  console.log(`Updated ${args.config} (comments preserved)`);
  console.log(`  primary (DYNAMIC_FREE_PRIMARY): ${selectedPrimary}`);
  if (syncVision) {
    console.log(`  vision  (DYNAMIC_FREE_VISION) : ${selectedVision}`);
  } else {
    console.log("  vision  (DYNAMIC_FREE_VISION) : reserved (no cloud vision roles)");
  }
  console.log(`Backup created: ${backupPath}`);
  for (const c of changes) {
    console.log(`  - ${sectionKey}.${c.role}.model: ${c.from} -> ${c.to}`);
  }
  console.log(`Rollback: cp "${backupPath}" "${args.config}"`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
