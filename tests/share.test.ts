import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { decodeCaregramPayload, handleShareRequest } from "../api-src/share";
import { encodeCaregram } from "../src/encode";
import { SAMPLE_DSL } from "../src/sample";
import {
  buildShareUrl,
  parseBooleanParam,
  parseShareFormat,
  parseShareScale,
  resolveShareApiUrl,
} from "../src/share";

function readPngSize(buffer: Buffer): { width: number; height: number } {
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buffer.subarray(0, 8).equals(pngSignature), "PNG シグネチャが一致しません");
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

test("share parameter helpers parse valid and invalid values", () => {
  assert.equal(parseShareFormat(undefined), "svg");
  assert.equal(parseShareFormat(""), "svg");
  assert.equal(parseShareFormat("DSL"), "dsl");
  assert.equal(parseShareFormat(" svg "), "svg");
  assert.equal(parseShareFormat("png"), "png");
  assert.equal(parseShareFormat("pdf"), null);

  assert.equal(parseShareScale(undefined), 2);
  assert.equal(parseShareScale("1"), 1);
  assert.equal(parseShareScale("4"), 4);
  assert.equal(parseShareScale("0"), null);
  assert.equal(parseShareScale("5"), null);
  assert.equal(parseShareScale("abc"), null);

  assert.equal(parseBooleanParam("1"), true);
  assert.equal(parseBooleanParam("true"), true);
  assert.equal(parseBooleanParam("0"), false);
  assert.equal(parseBooleanParam(null), false);
});

test("resolveShareApiUrl uses caregram by default and supports custom project names", () => {
  assert.equal(resolveShareApiUrl(), "https://caregram.vercel.app/api");
  assert.equal(resolveShareApiUrl(""), "https://caregram.vercel.app/api");
  assert.equal(resolveShareApiUrl("   "), "https://caregram.vercel.app/api");
  assert.equal(resolveShareApiUrl("my-caregram"), "https://my-caregram.vercel.app/api");
  assert.equal(resolveShareApiUrl(" custom-proj "), "https://custom-proj.vercel.app/api");
});

test("buildShareUrl builds API share URLs for dsl, svg, and png", () => {
  const dslUrl = buildShareUrl("https://example.vercel.app/api#old", "#v1:abc", "dsl", {
    scale: 3,
    download: true,
  });
  const parsedDsl = new URL(dslUrl);
  assert.equal(parsedDsl.searchParams.get("d"), "v1:abc");
  assert.equal(parsedDsl.searchParams.get("format"), "dsl");
  assert.equal(parsedDsl.searchParams.get("scale"), null);
  assert.equal(parsedDsl.searchParams.get("download"), "1");
  assert.equal(parsedDsl.hash, "");

  const pngUrl = buildShareUrl("https://example.vercel.app/api", "v1:abc", "png", {
    scale: 3,
  });
  const parsedPng = new URL(pngUrl);
  assert.equal(parsedPng.searchParams.get("format"), "png");
  assert.equal(parsedPng.searchParams.get("scale"), "3");

  const defaultScalePngUrl = buildShareUrl(
    "https://example.vercel.app/api",
    "v1:abc",
    "png",
    { scale: 2 },
  );
  assert.equal(new URL(defaultScalePngUrl).searchParams.get("scale"), null);

  const relativeUrl = buildShareUrl("/api", "v1:abc", "svg", {
    origin: "https://caregram.example.com",
  });
  assert.equal(relativeUrl, "https://caregram.example.com/api?d=v1%3Aabc&format=svg");

  assert.throws(() => buildShareUrl("", "v1:abc", "svg"));
  assert.throws(() => buildShareUrl("https://example.vercel.app/api", "v2:abc", "svg"));
  assert.throws(() => buildShareUrl("ftp://example.com/api", "v1:abc", "svg"));
});

test("decodeCaregramPayload matches browser encodeCaregram round-trip", async () => {
  const encoded = await encodeCaregram(SAMPLE_DSL);
  assert.equal(decodeCaregramPayload(encoded), SAMPLE_DSL);
  assert.equal(decodeCaregramPayload(`#${encoded}`), SAMPLE_DSL);
});

test("handleShareRequest returns dsl, svg, and png with proper Content-Type", async () => {
  const encoded = await encodeCaregram(SAMPLE_DSL);

  const dslRes = handleShareRequest(
    new URL(buildShareUrl("https://example.vercel.app/api", encoded, "dsl", { download: true })),
  );
  assert.equal(dslRes.status, 200);
  assert.equal(dslRes.headers["Content-Type"], "text/plain; charset=utf-8");
  assert.equal(dslRes.headers["Content-Disposition"], 'attachment; filename="caregram.yaml"');
  assert.equal(dslRes.body, SAMPLE_DSL);

  const defaultSvgUrl = new URL("https://example.vercel.app/api");
  defaultSvgUrl.searchParams.set("d", encoded);
  const svgRes = handleShareRequest(defaultSvgUrl);
  assert.equal(svgRes.status, 200);
  assert.equal(svgRes.headers["Content-Type"], "image/svg+xml; charset=utf-8");
  assert.ok(String(svgRes.body).startsWith("<svg "));
  assert.equal(svgRes.headers["Cache-Control"], "private, max-age=3600");

  const png1xRes = handleShareRequest(
    new URL(buildShareUrl("https://example.vercel.app/api", encoded, "png", { scale: 1 })),
  );
  const png2xRes = handleShareRequest(
    new URL(
      buildShareUrl("https://example.vercel.app/api", encoded, "png", {
        scale: 2,
        download: true,
      }),
    ),
  );
  assert.equal(png1xRes.status, 200);
  assert.equal(png1xRes.headers["Content-Type"], "image/png");
  assert.ok(Buffer.isBuffer(png1xRes.body));
  const size1 = readPngSize(png1xRes.body);

  assert.equal(png2xRes.status, 200);
  assert.equal(png2xRes.headers["Content-Type"], "image/png");
  assert.equal(png2xRes.headers["Content-Disposition"], 'attachment; filename="caregram.png"');
  assert.ok(Buffer.isBuffer(png2xRes.body));
  const size2 = readPngSize(png2xRes.body);

  assert.ok(size1.width > 0 && size1.height > 0);
  assert.equal(size2.width, size1.width * 2);
  assert.equal(size2.height, size1.height * 2);
});

test("handleShareRequest handles CORS, invalid methods, and error responses", async () => {
  const optionsRes = handleShareRequest(new URL("https://example.vercel.app/api"), "OPTIONS");
  assert.equal(optionsRes.status, 204);
  assert.equal(optionsRes.headers["Access-Control-Allow-Origin"], "*");

  const postRes = handleShareRequest(new URL("https://example.vercel.app/api"), "POST");
  assert.equal(postRes.status, 405);

  const missingD = handleShareRequest(new URL("https://example.vercel.app/api?format=svg"));
  assert.equal(missingD.status, 400);

  const invalidFormat = handleShareRequest(
    new URL("https://example.vercel.app/api?d=v1:abc&format=pdf"),
  );
  assert.equal(invalidFormat.status, 400);

  const invalidScale = handleShareRequest(
    new URL("https://example.vercel.app/api?d=v1:abc&format=png&scale=10"),
  );
  assert.equal(invalidScale.status, 400);

  const invalidPayload = handleShareRequest(
    new URL("https://example.vercel.app/api?d=v1:not-valid-deflate&format=svg"),
  );
  assert.equal(invalidPayload.status, 400);

  const invalidDsl = "persons:\n  bad: [invalid";
  const encodedInvalidDsl = await encodeCaregram(invalidDsl);

  const rawDslRes = handleShareRequest(
    new URL(buildShareUrl("https://example.vercel.app/api", encodedInvalidDsl, "dsl")),
  );
  assert.equal(rawDslRes.status, 200);
  assert.equal(rawDslRes.body, invalidDsl);

  const badSvgRes = handleShareRequest(
    new URL(buildShareUrl("https://example.vercel.app/api", encodedInvalidDsl, "svg")),
  );
  assert.equal(badSvgRes.status, 400);
  assert.equal(badSvgRes.headers["Cache-Control"], "no-store");
  const errorJson = JSON.parse(String(badSvgRes.body)) as { error: string; details?: string[] };
  assert.ok(Array.isArray(errorJson.details) && errorJson.details.length > 0);
});

test("bundled api/index.js loads in native Node.js ESM without missing imports", async () => {
  const encoded = await encodeCaregram(SAMPLE_DSL);
  const output = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      [
        'import { handleShareRequest } from "./api/index.js";',
        `const url = new URL("https://caregram.vercel.app/api");`,
        `url.searchParams.set("d", ${JSON.stringify(encoded)});`,
        'url.searchParams.set("format", "svg");',
        "const res = handleShareRequest(url);",
        'console.log(JSON.stringify({ status: res.status, contentType: res.headers["Content-Type"], isSvg: String(res.body).startsWith("<svg ") }));',
      ].join("\n"),
    ],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(output.trim()) as {
    status: number;
    contentType: string;
    isSvg: boolean;
  };
  assert.deepEqual(parsed, {
    status: 200,
    contentType: "image/svg+xml; charset=utf-8",
    isSvg: true,
  });
});
