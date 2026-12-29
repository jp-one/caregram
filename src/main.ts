import "./style.css";
import { decodeCaregram, encodeCaregram } from "./encode";
import { CaregramParseError, parseCaregram } from "./parser";
import { renderCaregramSVG } from "./renderer";
import { SAMPLE_DSL } from "./sample";

const input = document.getElementById("dsl-input") as HTMLTextAreaElement;
const svgContainer = document.getElementById("svg-container") as HTMLDivElement;
const statusBar = document.getElementById("status-bar") as HTMLDivElement;
const workspace = document.getElementById("workspace") as HTMLElement;
const btnShare = document.getElementById("btn-share") as HTMLButtonElement;
const btnViewOnly = document.getElementById("btn-view-only") as HTMLButtonElement;
const btnExportSvg = document.getElementById("btn-export-svg") as HTMLButtonElement;
const btnExportPng = document.getElementById("btn-export-png") as HTMLButtonElement;
const btnExportEmf = document.getElementById("btn-export-emf") as HTMLButtonElement;
const params = new URLSearchParams(window.location.search);

let currentSvg = "";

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

async function svgToEmf(svg: SVGSVGElement): Promise<Blob> {
  const { EMFWriter, extractIR, renderIR } = await import("@node-projects/layout2vector");
  const width = svg.viewBox.baseVal.width || svg.width.baseVal.value;
  const height = svg.viewBox.baseVal.height || svg.height.baseVal.value;
  const ir = await extractIR(svg);
  const bytes = await renderIR(ir, new EMFWriter({ width, height }));
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: "application/octet-stream" });
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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

btnShare.addEventListener("click", async () => {
  const hash = await encodeCaregram(input.value);
  const url = `${window.location.origin}${window.location.pathname}${window.location.search}#${hash}`;
  window.history.replaceState(null, "", `#${hash}`);
  try {
    await navigator.clipboard.writeText(url);
    setStatus(`共有URLをコピーしました (${hash.length} 文字)`);
  } catch {
    setStatus(`URLを更新しました (${hash.length} 文字)`);
  }
});

btnViewOnly.addEventListener("click", () => {
  const isOnly = workspace.classList.toggle("view-only");
  btnViewOnly.textContent = isOnly ? "編集表示" : "Viewer表示";
});

btnExportSvg.addEventListener("click", () => {
  if (!currentSvg) return;
  const blob = new Blob([currentSvg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "caregram.svg";
  a.click();
  URL.revokeObjectURL(url);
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

btnExportEmf.addEventListener("click", () => {
  if (!currentSvg) return;
  const svg = svgContainer.querySelector("svg");
  if (!svg) {
    setStatus("EMF 生成エラー: 描画結果がありません", "error");
    return;
  }
  void svgToEmf(svg)
    .then((emf) => {
      downloadBlob(emf, "caregram.emf");
      setStatus("EMFのダウンロードを開始しました");
    })
    .catch((err: unknown) => {
      setStatus(`EMF 生成エラー: ${err instanceof Error ? err.message : String(err)}`, "error");
    });
});

loadInitialContent();
