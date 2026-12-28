import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const historyDirectory = fileURLToPath(new URL("../history/", import.meta.url));
const allowedAgents = new Set(["copilot", "antigravity", "opencode"]);

async function main() {
  const values = new Map();

  for (let i = 2; i < process.argv.length; i += 1) {
    const option = process.argv[i];
    if (!option.startsWith("--")) {
      throw new Error(`予期しない引数です: ${option}`);
    }

    const value = process.argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${option} には値が必要です`);
    }
    if (values.has(option)) {
      throw new Error(`${option} は一度だけ指定できます`);
    }

    values.set(option, value);
    i += 1;
  }

  const allowedOptions = new Set([
    "--agent",
    "--title",
    "--request",
    "--result",
    "--details",
    "--files",
    "--checks",
  ]);
  for (const option of values.keys()) {
    if (!allowedOptions.has(option)) {
      throw new Error(`未対応のオプションです: ${option}`);
    }
  }

  const agent = values.get("--agent");
  if (!allowedAgents.has(agent)) {
    throw new Error("--agent は copilot、antigravity、opencode のいずれかを指定してください");
  }

  function getSummary(option, maxLength = 300) {
    const value = values.get(option)?.replace(/\s+/g, " ").trim();
    if (!value) {
      throw new Error(`${option} は必須です`);
    }
    if (value.length > maxLength) {
      throw new Error(`${option} は${maxLength}文字以内で指定してください`);
    }
    return escapeMarkdown(value);
  }

  function getOptionalSummary(option) {
    if (!values.has(option)) return null;
    return getSummary(option);
  }

  const title = getSummary("--title", 100);
  const request = getSummary("--request");
  const result = getSummary("--result");
  const detailsValue = values.get("--details")?.trim();
  if (!detailsValue) {
    throw new Error("--details は必須です");
  }
  if (detailsValue.length > 3000) {
    throw new Error("--details は3000文字以内で指定してください");
  }
  const details = detailsValue
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((line) => `- ${escapeMarkdown(line)}`);
  if (details.length === 0) {
    throw new Error("--details に変更内容を指定してください");
  }
  const files = getOptionalSummary("--files");
  const checks = getOptionalSummary("--checks");
  const now = new Date();
  const date = now.toISOString();
  const jst = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value]),
  );
  const jstDate = `${jst.year}-${jst.month}-${jst.day} ${jst.hour}:${jst.minute}:${jst.second} JST`;
  const filename = `${date.replace(/[:.]/g, "-")}.md`;
  const agentNames = {
    copilot: "Copilot",
    antigravity: "Antigravity",
    opencode: "OpenCode",
  };

  const entry = [
    `# ${jstDate} - ${title}`,
    "",
    `- Agent: ${agentNames[agent]}`,
    "",
    "## 概要",
    `- Request: ${request}`,
    `- Result: ${result}`,
    ...(files ? [`- Files: ${files}`] : []),
    ...(checks ? [`- Checks: ${checks}`] : []),
    "",
    "## 変更内容",
    ...details,
    "",
  ].join("\n");

  await mkdir(historyDirectory, { recursive: true });
  await writeFile(`${historyDirectory}/${filename}`, entry, { encoding: "utf8", flag: "wx" });
  console.log(`.agents/history/${filename} に ${agentNames[agent]} の履歴を追加しました`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

function escapeMarkdown(value) {
  const escapedCharacters = new Map([
    ["\\", "\\\\"],
    ["`", "\\`"],
    ["*", "\\*"],
    ["_", "\\_"],
    ["[", "\\["],
    ["]", "\\]"],
    ["<", "\\<"],
    [">", "\\>"],
  ]);
  return [...value].map((character) => escapedCharacters.get(character) ?? character).join("");
}
