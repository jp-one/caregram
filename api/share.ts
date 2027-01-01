import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";
import { CaregramParseError, parseCaregram } from "../src/parser";
import { renderCaregramSVG } from "../src/renderer";
import {
  DEFAULT_PNG_SCALE,
  parseBooleanParam,
  parseShareFormat,
  parseShareScale,
} from "../src/share";

const MAX_ENCODED_LENGTH = 64 * 1024;
const MAX_DSL_BYTES = 512 * 1024;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const BUNDLED_FONT_REL_PATHS = [
  "400Regular/NotoSansJP_400Regular.ttf",
  "600SemiBold/NotoSansJP_600SemiBold.ttf",
  "700Bold/NotoSansJP_700Bold.ttf",
] as const;

const COMMON_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

class ShareApiError extends Error {
  readonly status: number;
  readonly details?: string[];

  constructor(status: number, message: string, details?: string[]) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export interface ShareResponse {
  status: number;
  headers: Record<string, string>;
  body: string | Buffer;
}

let cachedFontFiles: string[] | null = null;

function resolveFontFiles(): string[] {
  if (cachedFontFiles) return cachedFontFiles;

  const envPath = process.env.CAREGRAM_FONT_PATH;
  if (envPath) {
    const customFiles = envPath
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0 && existsSync(entry));
    if (customFiles.length > 0) {
      cachedFontFiles = customFiles;
      return customFiles;
    }
  }

  let fontPackageDir: string;
  try {
    const require = createRequire(import.meta.url);
    fontPackageDir = dirname(require.resolve("@expo-google-fonts/noto-sans-jp/package.json"));
  } catch {
    fontPackageDir = join(process.cwd(), "node_modules/@expo-google-fonts/noto-sans-jp");
  }

  cachedFontFiles = BUNDLED_FONT_REL_PATHS.map((relPath) => join(fontPackageDir, relPath)).filter(
    (fullPath) => existsSync(fullPath),
  );
  return cachedFontFiles;
}

function jsonError(status: number, message: string, details?: string[]): ShareResponse {
  const payload = details ? { error: message, details } : { error: message };
  return {
    status,
    headers: {
      ...COMMON_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify(payload),
  };
}

export function decodeCaregramPayload(encoded: string): string {
  const raw = encoded.replace(/^#/, "");
  if (raw.length > MAX_ENCODED_LENGTH) {
    throw new ShareApiError(413, `データが大きすぎます (上限 ${MAX_ENCODED_LENGTH} 文字)`);
  }
  if (!raw.startsWith("v1:")) {
    throw new ShareApiError(400, "未対応のデータバージョンです (v1: のみ対応)");
  }
  const b64 = raw.slice(3);
  if (!BASE64URL_PATTERN.test(b64)) {
    throw new ShareApiError(400, "共有データの Base64URL 形式が不正です");
  }

  const compressed = Buffer.from(b64, "base64url");
  try {
    const decompressed = inflateRawSync(compressed, { maxOutputLength: MAX_DSL_BYTES });
    return decompressed.toString("utf8");
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ERR_BUFFER_TOO_LARGE") {
      throw new ShareApiError(413, `展開後のDSLが大きすぎます (上限 ${MAX_DSL_BYTES} バイト)`);
    }
    throw new ShareApiError(400, "共有データを展開できませんでした");
  }
}

export function renderSvgToPng(svg: string, scale = DEFAULT_PNG_SCALE): Buffer {
  const fontFiles = resolveFontFiles();
  const resvg = new Resvg(svg, {
    fitTo: { mode: "zoom", value: scale },
    background: "#ffffff",
    font: {
      fontFiles,
      loadSystemFonts: true,
      defaultFontFamily: "Noto Sans JP",
      sansSerifFamily: "Noto Sans JP",
    },
  });
  return resvg.render().asPng();
}

export function handleShareRequest(url: URL, method = "GET"): ShareResponse {
  const upperMethod = method.toUpperCase();
  if (upperMethod === "OPTIONS") {
    return {
      status: 204,
      headers: {
        ...COMMON_HEADERS,
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
      body: "",
    };
  }
  if (upperMethod !== "GET" && upperMethod !== "HEAD") {
    return {
      status: 405,
      headers: {
        ...COMMON_HEADERS,
        Allow: "GET, HEAD, OPTIONS",
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
      body: JSON.stringify({ error: "GET / HEAD / OPTIONS のみ対応しています" }),
    };
  }

  try {
    const format = parseShareFormat(url.searchParams.get("format"));
    if (!format) {
      throw new ShareApiError(400, "未対応の format です (dsl, svg, png のいずれかを指定してください)");
    }

    const scale = parseShareScale(url.searchParams.get("scale"));
    if (scale === null) {
      throw new ShareApiError(400, "scale は 1〜4 の数値で指定してください");
    }

    const download = parseBooleanParam(url.searchParams.get("download"));
    const encoded = url.searchParams.get("d");
    if (!encoded) {
      throw new ShareApiError(400, "クエリパラメータ d (v1:...) が必要です");
    }

    const dsl = decodeCaregramPayload(encoded);
    const cacheHeaders: Record<string, string> = {
      ...COMMON_HEADERS,
      "Cache-Control": "private, max-age=3600",
    };

    if (format === "dsl") {
      const headers: Record<string, string> = {
        ...cacheHeaders,
        "Content-Type": "text/plain; charset=utf-8",
      };
      if (download) {
        headers["Content-Disposition"] = 'attachment; filename="caregram.yaml"';
      }
      return { status: 200, headers, body: dsl };
    }

    let svg: string;
    try {
      const { ast } = parseCaregram(dsl);
      svg = renderCaregramSVG(ast);
    } catch (err) {
      if (err instanceof CaregramParseError) {
        throw new ShareApiError(400, "DSLの解析に失敗しました", err.errors);
      }
      throw new ShareApiError(
        400,
        `描画に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (format === "svg") {
      const headers: Record<string, string> = {
        ...cacheHeaders,
        "Content-Type": "image/svg+xml; charset=utf-8",
      };
      if (download) {
        headers["Content-Disposition"] = 'attachment; filename="caregram.svg"';
      }
      return { status: 200, headers, body: svg };
    }

    const png = renderSvgToPng(svg, scale);
    const headers: Record<string, string> = {
      ...cacheHeaders,
      "Content-Type": "image/png",
    };
    if (download) {
      headers["Content-Disposition"] = 'attachment; filename="caregram.png"';
    }
    return { status: 200, headers, body: png };
  } catch (err) {
    if (err instanceof ShareApiError) {
      return jsonError(err.status, err.message, err.details);
    }
    return jsonError(500, "共有データの生成中に予期しないエラーが発生しました");
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? "/", "http://localhost");
  const method = req.method ?? "GET";
  const result = handleShareRequest(url, method);
  const bodyBuffer = Buffer.isBuffer(result.body)
    ? result.body
    : Buffer.from(result.body, "utf8");

  res.statusCode = result.status;
  for (const [key, value] of Object.entries(result.headers)) {
    res.setHeader(key, value);
  }
  if (result.status !== 204) {
    res.setHeader("Content-Length", String(bodyBuffer.byteLength));
  }

  if (method.toUpperCase() === "HEAD" || result.status === 204) {
    res.end();
    return;
  }
  res.end(bodyBuffer);
}
