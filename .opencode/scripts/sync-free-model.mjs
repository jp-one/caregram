#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const CLOUD_ROLES = ["build", "plan", "tuner", "reviewer"];

function parseArgs(argv) {
  const args = {
    config: path.resolve(process.cwd(), "opencode.json"),
    model: process.env.OPENCODE_FREE_MODEL || "",
    dryRun: false,
    list: false,
    standalone: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--config" && argv[i + 1]) {
      args.config = path.resolve(process.cwd(), argv[++i]);
    } else if (token === "--model" && argv[i + 1]) {
      args.model = argv[++i];
    } else if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--list") {
      args.list = true;
    } else if (token === "--standalone") {
      args.standalone = true;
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
  --config <path>       Path to opencode.json (default: ./opencode.json)
  --model <id>          Explicitly set provider/model instead of auto-picking
  --list                List detected free-tier candidate models and exit
  --dry-run             Print planned changes without writing or backing up
  --standalone          Pass --standalone to \`opencode models\`
  -h, --help            Show this help message`);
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

function extractFreeCandidates(models) {
  const free = models.filter((id) => {
    if (id.startsWith("ollama/")) return false;
    return (
      /-free(?:#.*)?$/i.test(id) ||
      /:free(?:#.*)?$/i.test(id) ||
      id === "opencode/big-pickle"
    );
  });

  const priority = [
    /deepseek.*free/i,
    /qwen.*free/i,
    /glm.*free/i,
    /mimo.*free/i,
    /flint.*free/i,
    /hy4.*free/i,
    /nemotron.*lightning.*free/i,
    /-free$/i,
    /:free$/i,
    /^opencode\/big-pickle$/i,
  ];

  const score = (id) => {
    const idx = priority.findIndex((re) => re.test(id));
    return idx === -1 ? priority.length : idx;
  };

  return [...new Set(free)].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let selectedModel = args.model;
  let candidates = [];

  if (!selectedModel || args.list) {
    const allModels = discoverModels(args.standalone);
    candidates = extractFreeCandidates(allModels);
    if (args.list) {
      if (candidates.length === 0) {
        console.error("No free-tier cloud models detected from `opencode models`.");
        process.exit(1);
      }
      console.log(candidates.join("\n"));
      return;
    }
    if (candidates.length === 0) {
      console.error("No free-tier cloud models detected. Specify one with --model provider/model.");
      process.exit(1);
    }
    selectedModel = candidates[0];
  }

  if (!/^[^/#]+\/[^#]+(?:#[^#]+)?$/.test(selectedModel)) {
    console.error(`Invalid model format: "${selectedModel}". Expected provider/model.`);
    process.exit(1);
  }

  if (!fs.existsSync(args.config)) {
    console.error(`Config file not found: ${args.config}`);
    process.exit(1);
  }

  const config = readJson(args.config);
  const sectionKey = config.agents ? "agents" : config.agent ? "agent" : "agents";
  if (!config[sectionKey] || typeof config[sectionKey] !== "object") {
    config[sectionKey] = {};
  }

  const changes = [];
  for (const role of CLOUD_ROLES) {
    const current = config[sectionKey][role]?.model ?? "(unset)";
    if (!config[sectionKey][role] || typeof config[sectionKey][role] !== "object") {
      config[sectionKey][role] = {};
    }
    if (current !== selectedModel) {
      changes.push({ role, from: current, to: selectedModel });
      config[sectionKey][role].model = selectedModel;
    }
  }

  if (args.dryRun) {
    console.log(`[dry-run] Selected free model: ${selectedModel}`);
    console.log(`[dry-run] Target file: ${args.config}`);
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
    console.log(`Already up to date (${selectedModel}). Backup saved to ${backupPath}.`);
    return;
  }

  fs.writeFileSync(args.config, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  console.log(`Updated ${args.config} using free model: ${selectedModel}`);
  console.log(`Backup created: ${backupPath}`);
  for (const c of changes) {
    console.log(`  - ${sectionKey}.${c.role}.model: ${c.from} -> ${c.to}`);
  }
  console.log(`Rollback: cp "${backupPath}" "${args.config}"`);
}

main();
