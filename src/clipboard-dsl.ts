import { CaregramParseError, parseCaregram } from "./parser";

export type DslCandidateSource = "whole" | "code_block";

export interface DslCandidate {
  text: string;
  source: DslCandidateSource;
}

export interface DslCandidateSelection {
  candidate: DslCandidate | null;
  errors: string[];
}

type ParseAttempt = { ok: true } | { ok: false; errors: string[] };

const DSL_FENCE_LANGUAGES = new Set(["yaml", "yml", "json"]);

export function normalizeClipboardText(raw: string): string {
  return raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
}

export function extractFencedCodeBlocks(text: string): string[] {
  const blocks: string[] = [];
  let fence: { marker: string; language: string } | null = null;
  let buffer: string[] = [];

  for (const line of text.split("\n")) {
    if (fence) {
      const closeMatch = line.match(/^[ \t]*(`{3,})[ \t]*$/);
      if (closeMatch && closeMatch[1].length >= fence.marker.length) {
        if (fence.language === "" || DSL_FENCE_LANGUAGES.has(fence.language)) {
          blocks.push(buffer.join("\n"));
        }
        fence = null;
        buffer = [];
        continue;
      }
      buffer.push(line);
      continue;
    }

    const openMatch = line.match(/^[ \t]*(`{3,})[ \t]*([^\s`]*)[ \t]*$/);
    if (openMatch) {
      fence = {
        marker: openMatch[1],
        language: openMatch[2].toLowerCase(),
      };
      buffer = [];
    }
  }

  return blocks;
}

function tryParseDsl(text: string): ParseAttempt {
  try {
    parseCaregram(text);
    return { ok: true };
  } catch (err) {
    if (err instanceof CaregramParseError) {
      return { ok: false, errors: err.errors };
    }
    return {
      ok: false,
      errors: [err instanceof Error ? err.message : String(err)],
    };
  }
}

export function selectDslCandidate(rawClipboardText: string): DslCandidateSelection {
  const whole = normalizeClipboardText(rawClipboardText);
  if (!whole) {
    return {
      candidate: null,
      errors: ["クリップボードにテキストがありません"],
    };
  }

  const wholeAttempt = tryParseDsl(whole);
  if (wholeAttempt.ok) {
    return { candidate: { text: whole, source: "whole" }, errors: [] };
  }

  const blocks = extractFencedCodeBlocks(whole)
    .map(normalizeClipboardText)
    .filter((block) => block.length > 0);
  let lastBlockErrors: string[] | undefined;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const attempt = tryParseDsl(blocks[index]);
    if (attempt.ok) {
      return {
        candidate: { text: blocks[index], source: "code_block" },
        errors: [],
      };
    }
    if (index === blocks.length - 1) {
      lastBlockErrors = attempt.errors;
    }
  }

  return {
    candidate: null,
    errors: lastBlockErrors ?? wholeAttempt.errors,
  };
}
