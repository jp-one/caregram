#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_DAYS = 7;
const DEFAULT_TIMEZONE = "Asia/Tokyo";

function parseArgs(argv) {
  const args = {
    days: DEFAULT_DAYS,
    project: "",
    timezone: DEFAULT_TIMEZONE,
    out: "",
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--days" && argv[i + 1]) {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value <= 0) {
        throw new Error("--days requires a positive number");
      }
      args.days = value;
    } else if (token === "--project" && argv[i + 1]) {
      args.project = argv[++i];
    } else if (token === "--timezone" && argv[i + 1]) {
      args.timezone = argv[++i];
    } else if (token === "--out" && argv[i + 1]) {
      args.out = path.resolve(process.cwd(), argv[++i]);
    } else if (token === "--help" || token === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

function printHelp() {
  console.log(`Usage: node .opencode/scripts/collect-model-usage.mjs [options]

Collect sanitized OpenCode model usage data for the current project.

Options:
  --days <n>          Look back n days (default: ${DEFAULT_DAYS})
  --project <id>      OpenCode project ID (default: match current directory)
  --timezone <iana>   IANA time zone for activity grouping (default: ${DEFAULT_TIMEZONE})
  --out <path>        Write JSON to a file instead of stdout
  -h, --help          Show this help message

The output contains only aggregate model/agent usage, token counts, costs, and
tool totals. Session titles, prompts, file contents, and credentials are never
included.`);
}

function runApi(apiPath) {
  try {
    const output = execFileSync("opencode", ["api", "get", apiPath], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30000,
    });
    return JSON.parse(output);
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : "";
    const message = stderr || err?.message || String(err);
    throw new Error(`opencode api get ${apiPath} failed: ${message}`);
  }
}

function unwrapData(value) {
  return value && typeof value === "object" && "data" in value ? value.data : value;
}

function resolveProject(projectArg) {
  if (projectArg) return { id: projectArg, canonical: "" };

  const projectsRaw = runApi("/api/project");
  const projects = Array.isArray(projectsRaw) ? projectsRaw : unwrapData(projectsRaw);
  if (!Array.isArray(projects) || projects.length === 0) {
    throw new Error("No OpenCode projects were returned by /api/project");
  }

  const cwd = fs.realpathSync(process.cwd());
  const match = projects.find((project) => {
    if (!project?.canonical) return false;
    try {
      return fs.realpathSync(project.canonical) === cwd;
    } catch {
      return false;
    }
  });

  if (!match) {
    const ids = projects.map((p) => p?.id).filter(Boolean).join(", ");
    throw new Error(
      `No OpenCode project matches ${cwd}. Use --project <id>. Available: ${ids || "(none)"}`,
    );
  }

  return match;
}

function createTokenTotals() {
  return {
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
  };
}

function addTokens(target, tokens) {
  if (!tokens) return;
  target.input += Number(tokens.input) || 0;
  target.output += Number(tokens.output) || 0;
  target.reasoning += Number(tokens.reasoning) || 0;
  target.cacheRead += Number(tokens.cache?.read) || 0;
  target.cacheWrite += Number(tokens.cache?.write) || 0;
}

function formatModelRef(model) {
  if (!model || !model.providerID || !model.id) return "unknown";
  return `${model.providerID}/${model.id}`;
}

function aggregateModels(statsModels) {
  const byModel = new Map();
  for (const entry of statsModels || []) {
    const model = entry?.model;
    const key = formatModelRef(model);
    if (!byModel.has(key)) {
      byModel.set(key, {
        model: key,
        providerID: model?.providerID || "unknown",
        modelID: model?.id || "unknown",
        steps: 0,
        tokens: createTokenTotals(),
        cost: 0,
      });
    }
    const target = byModel.get(key);
    target.steps += Number(entry?.steps) || 0;
    target.cost += Number(entry?.cost) || 0;
    addTokens(target.tokens, entry?.tokens);
  }

  return [...byModel.values()].sort((a, b) => b.steps - a.steps || a.model.localeCompare(b.model));
}

function aggregateAgents(sessions) {
  const byAgent = new Map();
  for (const session of sessions) {
    const agent = session?.agent || "unknown";
    const model = formatModelRef(session?.model);
    const key = `${agent}::${model}`;
    if (!byAgent.has(key)) {
      byAgent.set(key, {
        agent,
        model,
        sessions: 0,
        succeeded: 0,
        failed: 0,
        otherOutcomes: 0,
        lastUsedMs: 0,
      });
    }
    const target = byAgent.get(key);
    target.sessions += 1;
    if (session?.outcome === "succeeded") target.succeeded += 1;
    else if (session?.outcome === "failed") target.failed += 1;
    else target.otherOutcomes += 1;
    target.lastUsedMs = Math.max(target.lastUsedMs, Number(session?.time?.updated) || 0);
  }

  return [...byAgent.values()]
    .map(({ lastUsedMs, ...rest }) => ({
      ...rest,
      lastUsed: lastUsedMs ? new Date(lastUsedMs).toISOString() : null,
    }))
    .sort((a, b) => b.sessions - a.sessions || a.agent.localeCompare(b.agent));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const project = resolveProject(args.project);

  const now = Date.now();
  const from = now - args.days * 24 * 60 * 60 * 1000;

  const params = new URLSearchParams({
    timezone: args.timezone,
    tools: "summary",
    from: String(from),
    to: String(now),
  });
  if (project.id) params.set("project", project.id);

  const [statsResponse, sessionsResponse] = [
    runApi(`/api/experimental/session/stats?${params.toString()}`),
    runApi("/api/session"),
  ];

  const stats = unwrapData(statsResponse);
  const sessions = unwrapData(sessionsResponse);
  if (!stats || typeof stats !== "object") {
    throw new Error("Unexpected session stats response");
  }
  if (!Array.isArray(sessions)) {
    throw new Error("Unexpected session list response");
  }

  const filteredSessions = sessions.filter((session) => {
    if (project.id && session?.projectID !== project.id) return false;
    const updated = Number(session?.time?.updated) || 0;
    return updated >= from && updated <= now;
  });

  const output = {
    schema: "caregram.model-usage.v1",
    generatedAt: new Date(now).toISOString(),
    range: {
      from: new Date(from).toISOString(),
      to: new Date(now).toISOString(),
      fromMs: from,
      toMs: now,
      days: args.days,
      timezone: args.timezone,
    },
    project: {
      id: project.id || "unknown",
      canonical: project.canonical || "",
    },
    totals: {
      sessions: stats.sessions ?? filteredSessions.length,
      subagents: stats.subagents ?? 0,
      prompts: stats.prompts ?? 0,
      steps: stats.steps ?? 0,
      tokens: stats.tokens ?? null,
      cost: stats.cost ?? 0,
      activeDays: stats.activeDays ?? 0,
      streak: stats.streak ?? 0,
      tools: stats.tools ?? null,
    },
    models: aggregateModels(stats.models),
    agents: aggregateAgents(filteredSessions),
  };

  const json = `${JSON.stringify(output, null, 2)}\n`;
  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, json, "utf8");
    console.log(`Wrote model usage summary to ${args.out}`);
  } else {
    process.stdout.write(json);
  }
}

try {
  main();
} catch (err) {
  console.error(`[error] ${err?.message || String(err)}`);
  process.exit(1);
}
