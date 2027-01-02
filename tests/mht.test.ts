import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { NON_ANONYMIZED_WARNING } from "../src/anonymization";
import { encodeCaregram } from "../src/encode";
import {
  buildCaregramMht,
  buildMhtFilename,
  encodeBase64Mime,
  encodeQuotedPrintable,
} from "../src/mht";
import { parseCaregram } from "../src/parser";
import { renderCaregramSVG } from "../src/renderer";
import { SAMPLE_DSL } from "../src/sample";

function decodeQuotedPrintable(encoded: string): string {
  const unfolded = encoded.replace(/=\r\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i += 1) {
    if (unfolded[i] === "=" && /^[0-9A-F]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unfolded.charCodeAt(i));
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function decodeBase64Mime(encoded: string): string {
  const raw = encoded.replace(/\r\n/g, "");
  return Buffer.from(raw, "base64").toString("utf8");
}

function extractSvgDataUri(html: string): string {
  const match = html.match(/<img[^>]*\bsrc="(data:image\/svg\+xml;base64,[^"]+)"/);
  assert.ok(match, "img タグに SVG の data URI が埋め込まれていること");
  return match[1];
}

function decodeSvgDataUri(dataUri: string): string {
  const prefix = "data:image/svg+xml;base64,";
  assert.ok(dataUri.startsWith(prefix), "SVG の data URI 形式であること");
  return Buffer.from(dataUri.slice(prefix.length), "base64").toString("utf8");
}

test("buildMhtFilename formats caregram-[case_id].mht and sanitizes invalid characters", () => {
  assert.equal(buildMhtFilename("CASE-042"), "caregram-CASE-042.mht");
  assert.equal(buildMhtFilename("  CASE_001  "), "caregram-CASE_001.mht");
  assert.equal(buildMhtFilename("2027/01:01 test"), "caregram-2027-01-01-test.mht");
  assert.equal(buildMhtFilename("事例-001"), "caregram-事例-001.mht");
  assert.equal(buildMhtFilename(undefined), "caregram.mht");
  assert.equal(buildMhtFilename(null), "caregram.mht");
  assert.equal(buildMhtFilename(""), "caregram.mht");
  assert.equal(buildMhtFilename("   "), "caregram.mht");
  assert.equal(buildMhtFilename("///..."), "caregram.mht");
});

test("encodeQuotedPrintable encodes UTF-8, equals, trailing whitespace, and From lines within 76 chars", () => {
  const sample = [
    "From Caregram ジェノグラム・エコマップ",
    `href="https://jp-one.github.io/caregram/?a=1&b=2#${"x".repeat(180)}"`,
    "trailing space and tab \t",
    "a=b=c",
  ].join("\n");

  const encoded = encodeQuotedPrintable(sample);
  for (const line of encoded.split("\r\n")) {
    assert.ok(line.length <= 76, `行長が 76 文字を超えています: ${line.length}`);
    assert.ok(!/[ \t]$/.test(line), "行末に生の空白またはタブが残っています");
  }
  assert.ok(encoded.startsWith("=46rom "), "先頭の From がエスケープされていません");
  assert.equal(decodeQuotedPrintable(encoded), sample.replace(/\n/g, "\r\n"));
});

test("encodeBase64Mime wraps base64 output at 76 characters per line and round-trips UTF-8", () => {
  const sample = `<svg xmlns="http://www.w3.org/2000/svg"><text>介護太郎・主介護者★1 ${"あ".repeat(60)}</text></svg>`;
  const encoded = encodeBase64Mime(sample);
  for (const line of encoded.split("\r\n")) {
    assert.ok(line.length <= 76, `Base64 行長が 76 文字を超えています: ${line.length}`);
  }
  assert.equal(decodeBase64Mime(encoded), sample);
});

test("buildCaregramMht creates a valid multipart/related MHT containing share URL link and embedded SVG img", async () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const svg = renderCaregramSVG(ast);
  const hash = await encodeCaregram(SAMPLE_DSL);
  const shareUrl = `https://jp-one.github.io/caregram/?view=only&mode=1#${hash}`;
  const fixedDate = new Date("2027-01-01T09:00:00Z");

  const mht = buildCaregramMht({
    svg,
    shareUrl,
    imageType: "svg",
    anonymized: true,
    date: fixedDate,
    boundary: "----CaregramBoundary-test----",
  });

  assert.ok(mht.includes("\r\n"), "CRLF 改行を使用していること");
  assert.ok(!/(?<!\r)\n/.test(mht), "LF 単独の改行を含まないこと");
  assert.ok(mht.includes("MIME-Version: 1.0\r\n"));
  assert.ok(mht.includes('Content-Type: multipart/related;\r\n\ttype="text/html";'));
  assert.ok(mht.includes("Date: Fri, 01 Jan 2027 09:00:00 GMT\r\n"));
  assert.ok(mht.includes("Snapshot-Content-Location: https://jp-one.github.io/caregram/caregram.html\r\n"));
  assert.ok(mht.endsWith("------CaregramBoundary-test------\r\n"));

  const sections = mht.split("------CaregramBoundary-test----\r\n");
  assert.equal(sections.length, 2, "HTML パートのみを持つこと");

  const htmlPart = sections[1].replace(/\r\n------CaregramBoundary-test------\r\n$/, "");

  const [htmlHeaders, htmlBody] = htmlPart.split("\r\n\r\n");
  assert.ok(htmlHeaders.includes('Content-Type: text/html; charset="utf-8"'));
  assert.ok(htmlHeaders.includes("Content-Transfer-Encoding: quoted-printable"));
  assert.ok(htmlHeaders.includes("Content-Location: https://jp-one.github.io/caregram/caregram.html"));
  assert.ok(!mht.includes("Content-Type: image/svg+xml"), "SVG を別パートとして持たないこと");
  const decodedHtml = decodeQuotedPrintable(htmlBody);

  const escapedShareUrl = shareUrl.replace(/&/g, "&amp;");
  assert.ok(
    decodedHtml.includes(`<a class="share-link" href="${escapedShareUrl}" target="_blank" rel="noopener noreferrer">共有URLを開く</a>`),
    "エスケープ済みの共有URLリンクが含まれていること",
  );
  assert.ok(
    !decodedHtml.includes("caregram.svg"),
    "SVG を内部 URL で参照しないこと",
  );
  const svgDataUri = extractSvgDataUri(decodedHtml);
  const decodedSvg = decodeSvgDataUri(svgDataUri);
  assert.ok(decodedSvg.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg '));
  assert.equal(decodedSvg, `<?xml version="1.0" encoding="UTF-8"?>\n${svg}`);
  assert.ok(
    decodedHtml.includes('<div class="image-title">画像<span class="image-type">SVG</span></div>'),
    "画像の見出し行に画像タイプ（SVG）が表示されていること",
  );
  assert.ok(
    !decodedHtml.includes('class="warning"'),
    "anonymized: true のとき警告を表示しないこと",
  );
  assert.ok(!decodedHtml.includes("<script"), "MHT 内にスクリプトを含めないこと");
});

test("buildCaregramMht shows an anonymization warning when anonymized is false", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
  const mht = buildCaregramMht({
    svg,
    shareUrl: "https://example.com/caregram/#v1:abc",
    imageType: "svg",
    anonymized: false,
    boundary: "----CaregramBoundary-warning----",
  });
  const htmlPart = mht
    .split("------CaregramBoundary-warning----\r\n")[1]
    .replace(/\r\n------CaregramBoundary-warning------\r\n$/, "");
  const decodedHtml = decodeQuotedPrintable(htmlPart.split("\r\n\r\n")[1]);

  assert.ok(
    decodedHtml.includes(
      `<div class="warning" role="alert">${NON_ANONYMIZED_WARNING}</div>`,
    ),
    "anonymized: false のとき警告を表示すること",
  );
  assert.ok(!decodedHtml.includes("<script"), "MHT 内にスクリプトを含めないこと");
});

test("buildCaregramMht embeds PNG data URI and image type heading when imageType is png (default)", async () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const svg = renderCaregramSVG(ast);
  const hash = await encodeCaregram(SAMPLE_DSL);
  const shareUrl = `https://jp-one.github.io/caregram/#${hash}`;
  const pngDataUri = "data:image/png;base64,iVBORw0KGgo=";
  const boundary = "----CaregramBoundary-png----";

  const mht = buildCaregramMht({
    svg,
    shareUrl,
    pngDataUri,
    anonymized: true,
    boundary,
  });
  const htmlPart = mht
    .split(`--${boundary}\r\n`)[1]
    .replace(new RegExp(`\r\n--${boundary}--\r\n$`), "");
  const decodedHtml = decodeQuotedPrintable(htmlPart.split("\r\n\r\n")[1]);

  assert.ok(decodedHtml.includes('<div class="image-title">画像<span class="image-type">PNG</span></div>'));
  assert.ok(decodedHtml.includes(`<img src="${pngDataUri}"`));
  assert.ok(!decodedHtml.includes("image/svg+xml"), "PNG 指定時は SVG を埋め込まないこと");
  assert.ok(!decodedHtml.includes("<script"), "MHT 内にスクリプトを含めないこと");

  assert.throws(
    () => buildCaregramMht({ svg, shareUrl }),
    /PNG 画像の data URI が指定されていません/,
  );
});

test("buildCaregramMht handles edge cases and validates inputs", () => {
  const xmlSvg = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>';
  const mht = buildCaregramMht({
    svg: xmlSvg,
    shareUrl: "https://example.com/caregram/caregram.html#v1:abc",
    imageType: "svg",
    anonymized: true,
    boundary: "----CaregramBoundary-alt----",
  });
  assert.ok(
    mht.includes("Content-Location: https://example.com/caregram/caregram-archive.html\r\n"),
    "共有URLのパスと衝突しない HTML Content-Location を使用すること",
  );
  const htmlPart = mht
    .split("------CaregramBoundary-alt----\r\n")[1]
    .replace(/\r\n------CaregramBoundary-alt------\r\n$/, "");
  const decodedHtml = decodeQuotedPrintable(htmlPart.split("\r\n\r\n")[1]);
  const decodedSvg = decodeSvgDataUri(extractSvgDataUri(decodedHtml));
  assert.equal(decodedSvg, xmlSvg, "既存の XML 宣言を重複付与しないこと");

  assert.throws(() => buildCaregramMht({ svg: "", shareUrl: "https://example.com/#v1:abc" }));
  assert.throws(() =>
    buildCaregramMht({ svg: "<svg></svg>", shareUrl: "not-a-url", imageType: "svg" }),
  );
  assert.throws(() =>
    buildCaregramMht({ svg: "<svg></svg>", shareUrl: "javascript:alert(1)", imageType: "svg" }),
  );
});

test("buildCaregramMht output parses cleanly with Python email MIME parser", async () => {
  const { ast } = parseCaregram(SAMPLE_DSL);
  const svg = renderCaregramSVG(ast);
  const hash = await encodeCaregram(SAMPLE_DSL);
  const shareUrl = `https://jp-one.github.io/caregram/#${hash}`;
  const mht = buildCaregramMht({
    svg,
    shareUrl,
    imageType: "svg",
    anonymized: true,
  });

  const pythonScript = [
    "import email, json, sys",
    "from email import policy",
    "raw = sys.stdin.buffer.read()",
    "msg = email.message_from_bytes(raw, policy=policy.default)",
    "parts = []",
    "for part in msg.iter_parts():",
    "    parts.append({",
    '        "content_type": part.get_content_type(),',
    '        "charset": part.get_content_charset(),',
    '        "content_location": part.get("Content-Location"),',
    '        "content_id": part.get("Content-ID"),',
    '        "payload": part.get_payload(decode=True).decode("utf-8"),',
    '        "defects": [str(d) for d in part.defects],',
    "    })",
    "print(json.dumps({",
    '    "content_type": msg.get_content_type(),',
    '    "defects": [str(d) for d in msg.defects],',
    '    "parts": parts,',
    "}))",
  ].join("\n");

  let stdout: string;
  try {
    stdout = execFileSync("python3", ["-c", pythonScript], {
      input: mht,
      encoding: "utf8",
    });
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      return;
    }
    throw err;
  }

  const parsed = JSON.parse(stdout) as {
    content_type: string;
    defects: string[];
    parts: Array<{
      content_type: string;
      charset: string | null;
      content_location: string | null;
      content_id: string | null;
      payload: string;
      defects: string[];
    }>;
  };

  assert.equal(parsed.content_type, "multipart/related");
  assert.deepEqual(parsed.defects, []);
  assert.equal(parsed.parts.length, 1);
  assert.equal(parsed.parts[0].content_type, "text/html");
  assert.equal(parsed.parts[0].charset, "utf-8");
  assert.deepEqual(parsed.parts[0].defects, []);
  assert.ok(parsed.parts[0].payload.includes(`href="${shareUrl}"`));
  assert.ok(!parsed.parts[0].payload.includes("<script"), "MHT 内にスクリプトを含めないこと");
  const svgDataUri = extractSvgDataUri(parsed.parts[0].payload);
  assert.equal(decodeSvgDataUri(svgDataUri), `<?xml version="1.0" encoding="UTF-8"?>\n${svg}`);
});
