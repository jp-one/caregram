import "./style.css";
import { decodeCaregram, encodeCaregram } from "./encode";
import { buildCaregramMht, buildMhtFilename } from "./mht";
import { CaregramParseError, parseCaregram } from "./parser";
import { renderCaregramSVG } from "./renderer";
import { SAMPLE_DSL } from "./sample";
import {
  buildShareUrl,
  DEFAULT_PNG_SCALE,
  parseShareFormat,
  resolveShareApiUrl,
  type ShareFormat,
} from "./share";

const SHARE_API_URL = resolveShareApiUrl(import.meta.env.VITE_VERCEL_PROJECT_NAME);

const input = document.getElementById("dsl-input") as HTMLTextAreaElement;
const svgContainer = document.getElementById("svg-container") as HTMLDivElement;
const statusBar = document.getElementById("status-bar") as HTMLDivElement;
const workspace = document.getElementById("workspace") as HTMLElement;
const btnShare = document.getElementById("btn-share") as HTMLButtonElement;
const btnShareApi = document.getElementById("btn-share-api") as HTMLButtonElement;
const btnViewOnly = document.getElementById("btn-view-only") as HTMLButtonElement;
const btnExportSvg = document.getElementById("btn-export-svg") as HTMLButtonElement;
const btnExportPng = document.getElementById("btn-export-png") as HTMLButtonElement;
const btnExportMht = document.getElementById("btn-export-mht") as HTMLButtonElement;
const shareDialog = document.getElementById("share-dialog") as HTMLDialogElement;
const btnCloseShareDialog = document.getElementById("btn-close-share-dialog") as HTMLButtonElement;
const shareApiUrlInput = document.getElementById("share-api-url") as HTMLInputElement;
const sharePngScaleSelect = document.getElementById("share-png-scale") as HTMLSelectElement;
const shareDownloadCheckbox = document.getElementById("share-download") as HTMLInputElement;
const shareGeneratedUrlInput = document.getElementById("share-generated-url") as HTMLInputElement;
const shareDialogStatus = document.getElementById("share-dialog-status") as HTMLDivElement;
const btnCopyApiShare = document.getElementById("btn-copy-api-share") as HTMLButtonElement;
const btnOpenApiShare = document.getElementById("btn-open-api-share") as HTMLButtonElement;
const shareFormatRadios = Array.from(
  document.querySelectorAll<HTMLInputElement>('input[name="share-format"]'),
);
const params = new URLSearchParams(window.location.search);

let currentSvg = "";
let currentDsl = "";
let currentCaseId: string | undefined;
let currentApiShareUrl = "";
let shareUpdateSeq = 0;

function setStatus(message: string, kind?: "error" | "warn"): void {
  statusBar.textContent = message;
  statusBar.title = message;
  statusBar.classList.toggle("error", kind === "error");
  statusBar.classList.toggle("warn", kind === "warn");
}

function render(): void {
  try {
    const { ast, warnings } = parseCaregram(input.value);
    currentSvg = renderCaregramSVG(ast);
    currentDsl = input.value;
    currentCaseId = ast.meta.case_id;
    svgContainer.innerHTML = currentSvg;
    const count = Object.keys(ast.persons).length;
    let message = `描画完了: ${count}名 / 世帯 ${ast.households.length} / 関係 ${ast.relations.length} / エコマップ ${ast.ecomaps.length}`;
    if (warnings.length > 0) {
      message += ` / 警告 ${warnings.length}件: ${warnings[0]}${warnings.length > 1 ? " ほか" : ""}`;
    }
    setStatus(message, warnings.length > 0 ? "warn" : undefined);
    if (warnings.length > 0) {
      statusBar.title = warnings.join("\n");
    }
  } catch (err) {
    if (err instanceof CaregramParseError) {
      setStatus(`描画エラー: ${err.errors.join(" / ")}`, "error");
      statusBar.title = err.errors.join("\n");
      return;
    }
    setStatus(
      `描画エラー: ${err instanceof Error ? err.message : String(err)}`,
      "error",
    );
  }
}

async function svgToPng(svg: string): Promise<string> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    const loaded = new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("SVG を PNG に変換できませんでした"));
      img.src = url;
    });
    await loaded;

    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = img.width * scale;
    canvas.height = img.height * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("PNG 生成用の Canvas を作成できませんでした");
    }
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, img.width, img.height);
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadInitialContent(): Promise<void> {
  if (params.get("view") === "only") {
    workspace.classList.add("view-only");
    btnViewOnly.textContent = "編集表示";
  }

  if (window.location.hash.startsWith("#v1:")) {
    try {
      input.value = await decodeCaregram(window.location.hash);
      render();
      setStatus("URLハッシュから復元しました");
      return;
    } catch (err) {
      setStatus(`URL復元エラー: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }
  input.value = SAMPLE_DSL;
  render();
}

let timer: number | undefined;
input.addEventListener("input", () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(render, 120);
});

function buildStaticShareUrl(hash: string): string {
  return `${window.location.origin}${window.location.pathname}${window.location.search}#${hash}`;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

btnShare.addEventListener("click", async () => {
  const hash = await encodeCaregram(input.value);
  const url = buildStaticShareUrl(hash);
  window.history.replaceState(null, "", `#${hash}`);
  try {
    await navigator.clipboard.writeText(url);
    setStatus(`共有URLをコピーしました (${hash.length} 文字)`);
  } catch {
    setStatus(`URLを更新しました (${hash.length} 文字)`);
  }
});

function getSelectedShareFormat(): ShareFormat {
  const checked = shareFormatRadios.find((radio) => radio.checked);
  return parseShareFormat(checked?.value) ?? "svg";
}

function setShareDialogStatus(message: string, isError = false): void {
  shareDialogStatus.textContent = message;
  shareDialogStatus.classList.toggle("error", isError);
}

async function updateApiSharePreview(): Promise<void> {
  const seq = ++shareUpdateSeq;
  const format = getSelectedShareFormat();
  sharePngScaleSelect.disabled = format !== "png";

  try {
    const encoded = await encodeCaregram(input.value);
    if (seq !== shareUpdateSeq) return;
    const scale = Number(sharePngScaleSelect.value) || DEFAULT_PNG_SCALE;
    const url = buildShareUrl(SHARE_API_URL, encoded, format, {
      scale,
      download: shareDownloadCheckbox.checked,
      origin: window.location.origin,
    });
    currentApiShareUrl = url;
    shareGeneratedUrlInput.value = url;
    btnCopyApiShare.disabled = false;
    btnOpenApiShare.disabled = false;
    setShareDialogStatus(`生成完了 (${format.toUpperCase()} / ${url.length} 文字)`);
  } catch (err) {
    if (seq !== shareUpdateSeq) return;
    currentApiShareUrl = "";
    shareGeneratedUrlInput.value = "";
    btnCopyApiShare.disabled = true;
    btnOpenApiShare.disabled = true;
    setShareDialogStatus(err instanceof Error ? err.message : String(err), true);
  }
}

shareApiUrlInput.value = SHARE_API_URL;

btnShareApi.addEventListener("click", () => {
  void updateApiSharePreview();
  shareDialog.showModal();
});

btnCloseShareDialog.addEventListener("click", () => {
  shareDialog.close();
});

shareDialog.addEventListener("click", (event) => {
  if (event.target === shareDialog) {
    shareDialog.close();
  }
});

for (const radio of shareFormatRadios) {
  radio.addEventListener("change", () => {
    void updateApiSharePreview();
  });
}

sharePngScaleSelect.addEventListener("change", () => {
  void updateApiSharePreview();
});

shareDownloadCheckbox.addEventListener("change", () => {
  void updateApiSharePreview();
});

btnCopyApiShare.addEventListener("click", async () => {
  if (!currentApiShareUrl) return;
  try {
    await navigator.clipboard.writeText(currentApiShareUrl);
    setShareDialogStatus(`API共有URLをコピーしました (${currentApiShareUrl.length} 文字)`);
    setStatus(`API共有URLをコピーしました (${getSelectedShareFormat().toUpperCase()})`);
  } catch {
    shareGeneratedUrlInput.focus();
    shareGeneratedUrlInput.select();
    setShareDialogStatus("クリップボードへコピーできませんでした。URLを手動でコピーしてください。", true);
  }
});

btnOpenApiShare.addEventListener("click", () => {
  if (!currentApiShareUrl) return;
  window.open(currentApiShareUrl, "_blank", "noopener,noreferrer");
});

btnViewOnly.addEventListener("click", () => {
  const isOnly = workspace.classList.toggle("view-only");
  btnViewOnly.textContent = isOnly ? "編集表示" : "Viewer表示";
});

btnExportSvg.addEventListener("click", () => {
  if (!currentSvg) return;
  downloadBlob(new Blob([currentSvg], { type: "image/svg+xml;charset=utf-8" }), "caregram.svg");
});

btnExportPng.addEventListener("click", () => {
  if (!currentSvg) return;
  void svgToPng(currentSvg)
    .then((png) => {
      const a = document.createElement("a");
      a.href = png;
      a.download = "caregram.png";
      a.click();
    })
    .catch((err: unknown) => {
      setStatus(`PNG 生成エラー: ${err instanceof Error ? err.message : String(err)}`, "error");
    });
});

btnExportMht.addEventListener("click", async () => {
  if (!currentSvg) return;
  try {
    const hash = await encodeCaregram(currentDsl);
    const shareUrl = buildStaticShareUrl(hash);
    const mht = buildCaregramMht({
      svg: currentSvg,
      shareUrl,
    });
    const filename = buildMhtFilename(currentCaseId);
    downloadBlob(new Blob([mht], { type: "multipart/related;charset=utf-8" }), filename);
    setStatus(`MHTファイルを保存しました (${filename})`);
  } catch (err) {
    setStatus(`MHT 生成エラー: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
});

loadInitialContent();
