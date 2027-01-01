export type ShareFormat = "dsl" | "svg" | "png";

export const DEFAULT_VERCEL_PROJECT_NAME = "caregram";
export const SHARE_FORMATS: readonly ShareFormat[] = ["dsl", "svg", "png"];
export const DEFAULT_SHARE_FORMAT: ShareFormat = "svg";
export const DEFAULT_PNG_SCALE = 2;
export const MIN_PNG_SCALE = 1;
export const MAX_PNG_SCALE = 4;

export function resolveShareApiUrl(projectName?: string | null): string {
  const normalized = projectName?.trim() || DEFAULT_VERCEL_PROJECT_NAME;
  return `https://${normalized}.vercel.app/api`;
}

export interface BuildShareUrlOptions {
  scale?: number;
  download?: boolean;
  origin?: string;
}

export function isShareFormat(value: string): value is ShareFormat {
  return (SHARE_FORMATS as readonly string[]).includes(value);
}

export function parseShareFormat(value: string | null | undefined): ShareFormat | null {
  if (value === null || value === undefined) return DEFAULT_SHARE_FORMAT;
  const normalized = value.trim().toLowerCase();
  if (normalized === "") return DEFAULT_SHARE_FORMAT;
  return isShareFormat(normalized) ? normalized : null;
}

export function parseShareScale(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return DEFAULT_PNG_SCALE;
  const normalized = value.trim();
  if (normalized === "") return DEFAULT_PNG_SCALE;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < MIN_PNG_SCALE || parsed > MAX_PNG_SCALE) {
    return null;
  }
  return parsed;
}

export function parseBooleanParam(value: string | null | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

export function buildShareUrl(
  baseUrl: string,
  encodedPayload: string,
  format: ShareFormat = DEFAULT_SHARE_FORMAT,
  options: BuildShareUrlOptions = {},
): string {
  const trimmedBase = baseUrl.trim();
  if (!trimmedBase) {
    throw new Error("共有APIのURLを入力してください");
  }
  const payload = encodedPayload.replace(/^#/, "");
  if (!payload.startsWith("v1:")) {
    throw new Error("未対応のペイロード形式です (v1: のみ対応)");
  }

  let url: URL;
  try {
    url = options.origin ? new URL(trimmedBase, options.origin) : new URL(trimmedBase);
  } catch {
    throw new Error("共有APIのURL形式が正しくありません");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("共有APIのURLは http:// または https:// で指定してください");
  }

  url.searchParams.set("d", payload);
  url.searchParams.set("format", format);

  if (format === "png" && options.scale !== undefined && options.scale !== DEFAULT_PNG_SCALE) {
    if (
      !Number.isFinite(options.scale) ||
      options.scale < MIN_PNG_SCALE ||
      options.scale > MAX_PNG_SCALE
    ) {
      throw new Error(`PNG倍率は ${MIN_PNG_SCALE}〜${MAX_PNG_SCALE} の範囲で指定してください`);
    }
    url.searchParams.set("scale", String(options.scale));
  } else {
    url.searchParams.delete("scale");
  }

  if (options.download) {
    url.searchParams.set("download", "1");
  } else {
    url.searchParams.delete("download");
  }

  url.hash = "";
  return url.toString();
}
