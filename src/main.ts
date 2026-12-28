import "./style.css";
import { decodeCaregram, encodeCaregram } from "./encode";
import { parseCaregram } from "./parser";
import { renderCaregramSVG } from "./renderer";
import { SAMPLE_DSL } from "./sample";

const input = document.getElementById("dsl-input") as HTMLTextAreaElement;
const svgContainer = document.getElementById("svg-container") as HTMLDivElement;
const statusBar = document.getElementById("status-bar") as HTMLDivElement;
const imageError = document.getElementById("image-error") as HTMLDivElement;
const workspace = document.getElementById("workspace") as HTMLElement;
const btnShare = document.getElementById("btn-share") as HTMLButtonElement;
const btnViewOnly = document.getElementById("btn-view-only") as HTMLButtonElement;
const btnExportSvg = document.getElementById("btn-export-svg") as HTMLButtonElement;
const btnExportPng = document.getElementById("btn-export-png") as HTMLButtonElement;
const params = new URLSearchParams(window.location.search);
const imageOnly = params.get("tool") === "image";

let currentSvg = "";

if (imageOnly) {
  document.body.classList.add("image-only");
}

function setStatus(message: string, isError = false): void {
  statusBar.textContent = message;
  statusBar.classList.toggle("error", isError);
}

function renderSvg(dsl: string): string {
  return renderCaregramSVG(parseCaregram(dsl));
}

function render(): void {
  try {
    const ast = parseCaregram(input.value);
    currentSvg = renderCaregramSVG(ast);
    svgContainer.innerHTML = currentSvg;
    const count = Object.keys(ast.persons).length;
    setStatus(`描画完了: ${count}名 / 世帯 ${ast.households.length}`);
  } catch (err) {
    setStatus(`描画エラー: ${err instanceof Error ? err.message : String(err)}`, true);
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

async function renderImageOutput(): Promise<void> {
  try {
    const format = params.get("format");
    if (format !== "svg" && format !== "png") {
      throw new Error("出力形式には svg または png を指定してください");
    }
    if (!window.location.hash.startsWith("#v1:")) {
      throw new Error("圧縮エンコードされた DSL が URL にありません");
    }

    const dsl = await decodeCaregram(window.location.hash);
    currentSvg = renderSvg(dsl);

    if (format === "svg") {
      svgContainer.innerHTML = currentSvg;
    } else {
      const img = document.createElement("img");
      img.alt = "Caregram ジェノグラム";
      img.src = await svgToPng(currentSvg);
      svgContainer.replaceChildren(img);
    }
  } catch (err) {
    currentSvg = "";
    svgContainer.replaceChildren();
    imageError.textContent = `画像生成エラー: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function loadInitialContent(): Promise<void> {
  if (imageOnly) {
    await renderImageOutput();
    return;
  }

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
      setStatus(`URL復元エラー: ${err instanceof Error ? err.message : String(err)}`, true);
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
      setStatus(`PNG 生成エラー: ${err instanceof Error ? err.message : String(err)}`, true);
    });
});

loadInitialContent();
