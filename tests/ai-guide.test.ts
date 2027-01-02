import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseCaregram } from "../src/parser";

const GUIDE_PATH = new URL("../docs/ai-dsl-guide.md", import.meta.url);
const guide = readFileSync(GUIDE_PATH, "utf8");

function extractYamlBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  for (const match of markdown.matchAll(/```yaml\n([\s\S]*?)```/g)) {
    blocks.push(match[1]);
  }
  return blocks;
}

test("AI向けDSLガイドのYAMLサンプルはすべて解析できる", () => {
  const blocks = extractYamlBlocks(guide);
  assert.ok(blocks.length >= 2, "YAMLサンプルが複数含まれていること");
  for (const block of blocks) {
    assert.doesNotThrow(() => parseCaregram(block), "ガイド内のDSLサンプルが解析できること");
  }
});

test("AI向けDSLガイドに主要な仕様項目が含まれる", () => {
  for (const keyword of [
    "meta",
    "render",
    "persons",
    "households",
    "relations",
    "ecomaps",
    "layout",
    "anonymized",
    "married",
    "divorced",
    "separated",
    "parent",
    "conflict",
    "abuse",
    "from_to",
    "to_from",
    "both",
    "care_main",
    "KP1",
  ]) {
    assert.ok(guide.includes(keyword), `ガイドに ${keyword} が含まれること`);
  }
});

test("AI向けDSLガイドに完全なDSLを1つのコードブロックで出力する指示がある", () => {
  assert.ok(guide.includes("完全な YAML 文書を 1 つだけ"));
  assert.ok(guide.includes("yaml` のコードブロック"));
});

test("AI向けDSLガイドでcase_idとas_ofを必須とし、case_idに日本語を許可している", () => {
  assert.ok(guide.includes("`meta.case_id` と `meta.as_of` は必須"));
  assert.ok(guide.includes("`case_id` は日本語で指定してよい"));
});
