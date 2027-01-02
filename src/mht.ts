import { NON_ANONYMIZED_WARNING } from "./anonymization";
import type { ImageType } from "./types";

export interface CaregramMhtOptions {
  svg: string;
  shareUrl: string;
  imageType?: ImageType;
  pngDataUri?: string;
  anonymized?: boolean;
  date?: Date;
  boundary?: string;
}

const MIME_LINE_LENGTH = 76;
const HTML_FILENAME = "caregram.html";
const ALT_HTML_FILENAME = "caregram-archive.html";
const FROM_SPACE_BYTES = [0x46, 0x72, 0x6f, 0x6d, 0x20] as const;

function sanitizeCaseId(caseId?: string | null): string {
  return (caseId ?? "")
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
}

export function buildMhtFilename(caseId?: string | null): string {
  const sanitized = sanitizeCaseId(caseId);
  return sanitized ? `caregram-${sanitized}.mht` : "caregram.mht";
}

function escHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function startsWithFromSpace(bytes: Uint8Array): boolean {
  if (bytes.length < FROM_SPACE_BYTES.length) return false;
  for (let i = 0; i < FROM_SPACE_BYTES.length; i += 1) {
    if (bytes[i] !== FROM_SPACE_BYTES[i]) return false;
  }
  return true;
}

export function encodeQuotedPrintable(text: string): string {
  const encoder = new TextEncoder();
  const lines = text.split(/\r\n|\n|\r/);
  const encodedLines: string[] = [];

  for (const line of lines) {
    const bytes = encoder.encode(line);
    const guardFrom = startsWithFromSpace(bytes);
    let current = "";
    let col = 0;

    for (let i = 0; i < bytes.length; i += 1) {
      const byte = bytes[i];
      const isLast = i === bytes.length - 1;
      let token: string;

      if (i === 0 && guardFrom) {
        token = "=46";
      } else if (byte === 0x20 || byte === 0x09) {
        token = isLast
          ? `=${byte.toString(16).toUpperCase().padStart(2, "0")}`
          : String.fromCharCode(byte);
      } else if (byte >= 0x21 && byte <= 0x7e && byte !== 0x3d) {
        token = String.fromCharCode(byte);
      } else {
        token = `=${byte.toString(16).toUpperCase().padStart(2, "0")}`;
      }

      const maxCol = isLast ? MIME_LINE_LENGTH : MIME_LINE_LENGTH - 1;
      if (col + token.length > maxCol) {
        current += "=\r\n";
        col = 0;
      }
      current += token;
      col += token.length;
    }

    encodedLines.push(current);
  }

  return encodedLines.join("\r\n");
}

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function encodeBase64Mime(text: string): string {
  const b64 = encodeBase64(text);
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += MIME_LINE_LENGTH) {
    lines.push(b64.slice(i, i + MIME_LINE_LENGTH));
  }
  return lines.join("\r\n");
}

function ensureXmlDeclaration(svg: string): string {
  const trimmed = svg.trimStart();
  if (/^<\?xml\b/i.test(trimmed)) {
    return svg;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n${svg}`;
}

function resolveArchiveUrls(shareUrl: string): {
  htmlLocation: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(shareUrl);
  } catch {
    throw new Error("共有URLの形式が正しくありません");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("共有URLは http:// または https:// で指定してください");
  }

  const slashIndex = parsed.pathname.lastIndexOf("/");
  const dirPath = slashIndex >= 0 ? parsed.pathname.slice(0, slashIndex + 1) : "/";
  const baseDirUrl = new URL(dirPath, parsed.origin);

  let htmlLocation = new URL(HTML_FILENAME, baseDirUrl).toString();
  const shareWithoutHash = `${parsed.origin}${parsed.pathname}${parsed.search}`;
  if (htmlLocation === shareWithoutHash) {
    htmlLocation = new URL(ALT_HTML_FILENAME, baseDirUrl).toString();
  }

  return { htmlLocation };
}

function createBoundary(): string {
  const raw =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().replace(/-/g, "")
      : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  return `----CaregramBoundary-${raw}----`;
}

function buildMhtHtml(
  shareUrl: string,
  imageDataUri: string,
  imageType: ImageType,
  anonymized: boolean,
): string {
  const safeShareUrl = escHtml(shareUrl);
  const safeImageDataUri = escHtml(imageDataUri);
  const imageTypeLabel = imageType === "png" ? "PNG" : "SVG";
  const warningHtml = anonymized
    ? []
    : [
        `<div class="warning" role="alert">${escHtml(NON_ANONYMIZED_WARNING)}</div>`,
      ];

  return [
    "<!doctype html>",
    '<html lang="ja">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    "<title>Caregram</title>",
    "<style>",
    "*{box-sizing:border-box}",
    'body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif;color:#1f2328;background:#f6f8fa}',
    ".warning{padding:10px 16px;border-bottom:1px solid #d4a72c;background:#fff8c5;color:#7d4e00;font-size:0.85rem;font-weight:600;line-height:1.45}",
    ".header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 16px;background:#ffffff;border-bottom:1px solid #d0d7de}",
    ".brand{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}",
    ".brand strong{font-size:1.05rem}",
    ".note{font-size:0.78rem;color:#656d76}",
    ".share-link{display:inline-flex;align-items:center;padding:6px 12px;border:1px solid #0969da;border-radius:6px;background:#0969da;color:#ffffff;font-size:0.85rem;text-decoration:none}",
    ".share-link:hover{opacity:0.92}",
    ".diagram{padding:20px;display:flex;flex-direction:column;align-items:center;gap:12px}",
    ".image-heading{display:flex;align-items:center;gap:12px;flex-wrap:wrap;width:100%}",
    ".image-title{font-size:0.9rem;font-weight:600}",
    ".image-type{display:inline-block;margin-left:6px;padding:2px 8px;border:1px solid #d0d7de;border-radius:999px;background:#ffffff;color:#656d76;font-size:0.75rem;font-weight:500}",
    ".diagram img{display:block;max-width:100%;height:auto;background:#ffffff;border:1px solid #d0d7de;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,0.04)}",
    "@media print{body{background:#ffffff}.header{padding:0 0 8px;border-bottom:1px solid #d0d7de}.share-link{background:#ffffff;color:#0969da}.diagram{padding:12px 0 0}.diagram img{border:none;border-radius:0;box-shadow:none}}",
    "</style>",
    "</head>",
    "<body>",
    '<header class="header">',
    '<div class="brand">',
    "<strong>Caregram</strong>",
    '<span class="note">共有URLには記述内容が含まれます。共有前に匿名化してください。</span>',
    "</div>",
    `<a class="share-link" href="${safeShareUrl}" target="_blank" rel="noopener noreferrer">共有URLを開く</a>`,
    "</header>",
    ...warningHtml,
    '<main class="diagram">',
    '<div class="image-heading">',
    `<div class="image-title">画像<span class="image-type">${imageTypeLabel}</span></div>`,
    "</div>",
    `<img src="${safeImageDataUri}" alt="Caregram ジェノグラム・エコマップ" />`,
    "</main>",
    "</body>",
    "</html>",
  ].join("\r\n");
}

export function buildCaregramMht(options: CaregramMhtOptions): string {
  const { svg, shareUrl, date = new Date() } = options;
  if (!svg.trim()) {
    throw new Error("SVG データが空です");
  }

  const imageType = options.imageType ?? "png";
  let imageDataUri: string;
  if (imageType === "png") {
    if (!options.pngDataUri?.startsWith("data:image/png;base64,")) {
      throw new Error("PNG 画像の data URI が指定されていません");
    }
    imageDataUri = options.pngDataUri;
  } else {
    const svgXml = ensureXmlDeclaration(svg);
    imageDataUri = `data:image/svg+xml;base64,${encodeBase64(svgXml)}`;
  }

  const { htmlLocation } = resolveArchiveUrls(shareUrl);
  const boundary = options.boundary ?? createBoundary();
  const anonymized = options.anonymized ?? false;
  const html = buildMhtHtml(shareUrl, imageDataUri, imageType, anonymized);

  const encodedHtml = encodeQuotedPrintable(html);

  if (encodedHtml.includes(boundary)) {
    throw new Error("MHT バウンダリが本文と衝突しました");
  }

  return [
    "From: <Saved by Caregram>",
    `Snapshot-Content-Location: ${htmlLocation}`,
    "Subject: Caregram",
    `Date: ${date.toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: multipart/related;",
    '\ttype="text/html";',
    `\tboundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: quoted-printable",
    `Content-Location: ${htmlLocation}`,
    "",
    encodedHtml,
    `--${boundary}--`,
    "",
  ].join("\r\n");
}
