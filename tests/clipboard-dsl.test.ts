import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractFencedCodeBlocks,
  normalizeClipboardText,
  selectDslCandidate,
} from "../src/clipboard-dsl";

const VALID_DSL = `version: 1
persons:
  p1: { sex: F, age: 84, self: true, kinship: "本人" }
`;

test("素のYAMLをそのままDSL候補として採用する", () => {
  const result = selectDslCandidate(VALID_DSL);
  assert.equal(result.candidate?.source, "whole");
  assert.equal(result.candidate?.text, VALID_DSL.trim());
  assert.deepEqual(result.errors, []);
});

test("素のJSONもDSL候補として採用する", () => {
  const json = JSON.stringify({
    version: 1,
    persons: { p1: { sex: "F", age: 84, self: true } },
  });
  const result = selectDslCandidate(json);
  assert.equal(result.candidate?.source, "whole");
  assert.deepEqual(result.errors, []);
});

test("コードブロックだけの貼り付けでは中身を採用する", () => {
  const result = selectDslCandidate("```yaml\n" + VALID_DSL + "```");
  assert.equal(result.candidate?.source, "code_block");
  assert.equal(result.candidate?.text, VALID_DSL.trim());
});

test("説明文とコードブロックが混ざっていてもコードブロックを抽出する", () => {
  const text = `以下が提案です。\n\n\`\`\`yaml\n${VALID_DSL}\`\`\`\n\n必要なら調整してください。`;
  const result = selectDslCandidate(text);
  assert.equal(result.candidate?.source, "code_block");
  assert.equal(result.candidate?.text, VALID_DSL.trim());
});

test("複数のコードブロックがある場合は最後の有効なDSLを採用する", () => {
  const secondDsl = `version: 1\npersons:\n  p2: { sex: M, age: 80, kinship: "夫" }\n`;
  const text = `\`\`\`yaml\nversion: 1\npersons:\n  p1: { sex: F, age: 84 }\n\`\`\`\n途中の説明\n\`\`\`yaml\n${secondDsl}\`\`\``;
  const result = selectDslCandidate(text);
  assert.equal(result.candidate?.source, "code_block");
  assert.equal(result.candidate?.text, secondDsl.trim());
});

test("言語指定のないコードブロックも抽出できる", () => {
  const result = selectDslCandidate("```\n" + VALID_DSL + "```");
  assert.equal(result.candidate?.source, "code_block");
  assert.equal(result.candidate?.text, VALID_DSL.trim());
});

test("BOMとCRLFを正規化する", () => {
  const result = selectDslCandidate("\uFEFFversion: 1\r\npersons:\r\n  p1: { sex: F }\r\n");
  assert.equal(result.candidate?.source, "whole");
  assert.ok(result.candidate?.text);
  assert.equal(result.candidate?.text.includes("\r"), false);
  assert.equal(result.candidate?.text.startsWith("\uFEFF"), false);
});

test("壊れたDSLは候補にせずエラーを返す", () => {
  const result = selectDslCandidate("version: 2\npersons:\n  p1: { sex: F }\n");
  assert.equal(result.candidate, null);
  assert.ok(result.errors.length > 0);
});

test("説明文だけでDSLを含まない場合は候補にせずエラーを返す", () => {
  const result = selectDslCandidate("このケースでは本人と長女が同居しています。");
  assert.equal(result.candidate, null);
  assert.ok(result.errors.length > 0);
});

test("空のクリップボードはエラーを返す", () => {
  const result = selectDslCandidate("  \n\t ");
  assert.equal(result.candidate, null);
  assert.deepEqual(result.errors, ["クリップボードにテキストがありません"]);
});

test("コードブロック抽出は対象外の言語ブロックを無視する", () => {
  const blocks = extractFencedCodeBlocks(
    "```text\nfoo\n```\n```yaml\nversion: 1\n```\n```json\n{}\n```",
  );
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].trim(), "version: 1");
  assert.equal(blocks[1].trim(), "{}");
});

test("normalizeClipboardTextはBOMと改行コードを正規化して前後の空白を除く", () => {
  assert.equal(
    normalizeClipboardText("\uFEFFa\r\nb\rc  \n"),
    "a\nb\nc",
  );
});
