import "./style.css";
import { mountAiDslContext } from "./ai-context";
import { NON_ANONYMIZED_WARNING } from "./anonymization";
import { selectDslCandidate } from "./clipboard-dsl";
import { decodeCaregram, encodeCaregram } from "./encode";
import { buildCaregramMht, buildMhtFilename } from "./mht";
import { CaregramParseError, parseCaregram } from "./parser";
import { renderCaregramSVG } from "./renderer";
import { SAMPLE_DSL } from "./sample";
import type { ImageType } from "./types";
import {
  clearLocalState,
  loadLocalState,
  type LocalState,
  saveStoredDsl,
  saveStoredEditorSize,
} from "./storage";

const input = document.getElementById("dsl-input") as HTMLTextAreaElement;
const svgContainer = document.getElementById("svg-container") as HTMLDivElement;
const anonymizedWarning = document.getElementById(
  "anonymized-warning",
) as HTMLDivElement;
const statusBar = document.getElementById("status-bar") as HTMLDivElement;
const workspace = document.getElementById("workspace") as HTMLElement;
const paneResizer = document.getElementById("pane-resizer") as HTMLDivElement;
const previewHeadingLabel = document.getElementById(
  "preview-heading-label",
) as HTMLSpanElement;
const btnExportMht = document.getElementById("btn-export-mht") as HTMLButtonElement;
const btnReset = document.getElementById("btn-reset") as HTMLButtonElement;
const btnPasteDsl = document.getElementById("btn-paste-dsl") as HTMLButtonElement;
const params = new URLSearchParams(window.location.search);
const isViewOnly = params.get("view") === "only";

const DEFAULT_EDITOR_SIZE = 42;
const MIN_EDITOR_PX_HORIZONTAL = 180;
const MIN_EDITOR_PX_VERTICAL = 160;
const RESIZER_SIZE_PX = 6;
const SPLIT_KEY_STEP = 2;
const SPLIT_KEY_LARGE_STEP = 10;
const PNG_IMAGE_SCALE = 1;
const stackedMediaQuery = window.matchMedia("(max-width: 820px)");

let currentSvg = "";
let currentDsl = "";
let currentCaseId: string | undefined;
let currentAnonymized = false;
let currentImageType: ImageType = "png";
let previewRenderToken = 0;
let editorSizePercent = DEFAULT_EDITOR_SIZE;
let activeResizePointerId: number | null = null;
let resizeStartPercent: number | null = null;
let hasUserEditedDsl = false;
let hasUserResizedPane = false;

function setStatus(message: string, kind?: "error" | "warn"): void {
  statusBar.textContent = message;
  statusBar.title = message;
  statusBar.classList.toggle("error", kind === "error");
  statusBar.classList.toggle("warn", kind === "warn");
}

function render(options?: { persist?: boolean; statusPrefix?: string }): void {
  const persist = options?.persist ?? true;
  try {
    const { ast, warnings } = parseCaregram(input.value);
    currentSvg = renderCaregramSVG(ast);
    currentDsl = input.value;
    currentCaseId = ast.meta.case_id;
    currentAnonymized = ast.anonymized;
    currentImageType = ast.imageType;
    updateAnonymizationWarning(currentAnonymized);
    renderPreview(currentImageType);
    if (persist && !isViewOnly) {
      void saveStoredDsl(currentDsl);
    }
    const count = Object.keys(ast.persons).length;
    let message = `描画完了: ${count}名 / 世帯 ${ast.households.length} / 関係 ${ast.relations.length} / エコマップ ${ast.ecomaps.length}`;
    if (options?.statusPrefix) {
      message = `${options.statusPrefix} / ${message}`;
    }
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

function updateAnonymizationWarning(anonymized: boolean): void {
  anonymizedWarning.textContent = anonymized ? "" : NON_ANONYMIZED_WARNING;
  anonymizedWarning.hidden = anonymized;
}

function renderPreview(imageType: ImageType): void {
  const token = ++previewRenderToken;
  previewHeadingLabel.textContent =
    imageType === "png" ? "プレビュー（PNG）" : "プレビュー（SVG）";
  if (imageType === "svg") {
    svgContainer.innerHTML = currentSvg;
    return;
  }
  svgContainer.innerHTML = currentSvg;
  void svgToPng(currentSvg)
    .then((png) => {
      if (token !== previewRenderToken) return;
      const img = document.createElement("img");
      img.src = png;
      img.alt = "Caregram ジェノグラム・エコマップ";
      svgContainer.replaceChildren(img);
    })
    .catch((err: unknown) => {
      if (token !== previewRenderToken) return;
      setStatus(
        `PNG プレビュー生成エラー: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    });
}

async function renderSvgToCanvas(
  svg: string,
  scale: number,
): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    const loaded = new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("SVG を PNG に変換できませんでした"));
      img.src = url;
    });
    await loaded;

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("PNG 生成用の Canvas を作成できませんでした");
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function svgToPng(svg: string): Promise<string> {
  const canvas = await renderSvgToCanvas(svg, PNG_IMAGE_SCALE);
  return canvas.toDataURL("image/png");
}

async function loadInitialContent(): Promise<void> {
  if (isViewOnly) {
    workspace.classList.add("view-only");
    btnReset.hidden = true;
  }

  const savedStatePromise: Promise<LocalState> = isViewOnly ? Promise.resolve({}) : loadLocalState();

  if (window.location.hash.startsWith("#v1:")) {
    try {
      const [decoded, savedState] = await Promise.all([
        decodeCaregram(window.location.hash),
        savedStatePromise,
      ]);
      if (!hasUserResizedPane && savedState.editorSizePercent !== undefined) {
        setEditorSize(savedState.editorSizePercent);
      }
      if (!hasUserEditedDsl) {
        input.value = decoded;
        render({ persist: false });
        setStatus("URLハッシュから復元しました");
      }
      return;
    } catch (err) {
      setStatus(`URL復元エラー: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  const savedState = await savedStatePromise;
  if (!hasUserResizedPane && savedState.editorSizePercent !== undefined) {
    setEditorSize(savedState.editorSizePercent);
  }
  if (!hasUserEditedDsl) {
    input.value = savedState.dsl ?? SAMPLE_DSL;
    render({ persist: false });
  }
}

let timer: number | undefined;
input.addEventListener("input", () => {
  hasUserEditedDsl = true;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => render(), 120);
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

btnExportMht.addEventListener("click", async () => {
  if (!currentSvg) return;
  if (
    !currentAnonymized &&
    !window.confirm(
      `${NON_ANONYMIZED_WARNING}\n\nこのままMHTファイルを保存しますか？`,
    )
  ) {
    return;
  }
  try {
    const hash = await encodeCaregram(currentDsl);
    const shareUrl = buildStaticShareUrl(hash);
    const pngDataUri =
      currentImageType === "png" ? await svgToPng(currentSvg) : undefined;
    const mht = buildCaregramMht({
      svg: currentSvg,
      shareUrl,
      imageType: currentImageType,
      pngDataUri,
      anonymized: currentAnonymized,
    });
    const filename = buildMhtFilename(currentCaseId);
    downloadBlob(new Blob([mht], { type: "multipart/related;charset=utf-8" }), filename);
    setStatus(`MHTファイルを保存しました (${filename})`);
  } catch (err) {
    setStatus(`MHT 生成エラー: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
});

btnReset.addEventListener("click", async () => {
  if (isViewOnly) return;
  if (!window.confirm("保存されている記述内容と区切り位置を初期状態に戻しますか？")) {
    return;
  }
  window.clearTimeout(timer);
  hasUserEditedDsl = true;
  hasUserResizedPane = true;
  const cleared = await clearLocalState();
  if (window.location.hash.startsWith("#v1:")) {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }
  setEditorSize(DEFAULT_EDITOR_SIZE);
  input.value = SAMPLE_DSL;
  render({ persist: false });
  if (cleared) {
    setStatus("記述内容と区切り位置を初期化しました");
  } else {
    setStatus("表示を初期化しました（ローカルデータベースの削除に失敗しました）", "warn");
  }
});

function focusEditorForManualPaste(): void {
  input.focus();
  input.select();
  setStatus(
    "クリップボードを読み取れません。入力欄を全選択しました。Ctrl+V（⌘V）で貼り付けてください。",
    "warn",
  );
}

async function pasteDslFromClipboard(): Promise<void> {
  if (isViewOnly) return;
  if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
    focusEditorForManualPaste();
    return;
  }
  let clipboardText: string;
  try {
    clipboardText = await navigator.clipboard.readText();
  } catch {
    focusEditorForManualPaste();
    return;
  }
  const selection = selectDslCandidate(clipboardText);
  if (!selection.candidate) {
    const errors =
      selection.errors.length > 0
        ? selection.errors
        : ["貼り付けできる記述がありません"];
    setStatus(`貼り付けエラー: ${errors[0]}`, "error");
    statusBar.title = errors.join("\n");
    return;
  }
  const { text, source } = selection.candidate;
  const lineCount = text.split("\n").length;
  const sourceLabel =
    source === "code_block" ? "コードブロックの記述" : "クリップボードの記述";
  if (
    !window.confirm(
      `${sourceLabel}（${lineCount}行）で現在の記述をすべて置き換えますか？`,
    )
  ) {
    return;
  }
  window.clearTimeout(timer);
  hasUserEditedDsl = true;
  input.value = text;
  render({
    statusPrefix: `クリップボードから記述を貼り付けました（${lineCount}行）`,
  });
}

btnPasteDsl.addEventListener("click", () => {
  void pasteDslFromClipboard();
});

function getEditorPercentBounds(): { minPercent: number; maxPercent: number } {
  const rect = workspace.getBoundingClientRect();
  const isStacked = stackedMediaQuery.matches;
  const totalSize = isStacked ? rect.height : rect.width;
  const minPx = isStacked ? MIN_EDITOR_PX_VERTICAL : MIN_EDITOR_PX_HORIZONTAL;
  if (totalSize <= 0) {
    return { minPercent: 20, maxPercent: 80 };
  }
  const minPercent = Math.min(50, (minPx / totalSize) * 100);
  const maxPercent = Math.max(50, ((totalSize - minPx - RESIZER_SIZE_PX) / totalSize) * 100);
  return { minPercent, maxPercent };
}

function setEditorSize(percent: number): void {
  const { minPercent, maxPercent } = getEditorPercentBounds();
  const clamped = Math.min(maxPercent, Math.max(minPercent, percent));
  editorSizePercent = Math.round(clamped * 100) / 100;
  workspace.style.setProperty("--editor-size", `${editorSizePercent}%`);
  paneResizer.setAttribute("aria-valuenow", String(Math.round(editorSizePercent)));
}

function updateResizerOrientation(): void {
  const isStacked = stackedMediaQuery.matches;
  paneResizer.setAttribute("aria-orientation", isStacked ? "horizontal" : "vertical");
  const { minPercent, maxPercent } = getEditorPercentBounds();
  paneResizer.setAttribute("aria-valuemin", String(Math.round(minPercent)));
  paneResizer.setAttribute("aria-valuemax", String(Math.round(maxPercent)));
}

function stopPaneResize(pointerId?: number): void {
  if (activeResizePointerId === null) return;
  if (pointerId !== undefined && pointerId !== activeResizePointerId) return;
  const id = activeResizePointerId;
  activeResizePointerId = null;
  if (paneResizer.hasPointerCapture(id)) {
    paneResizer.releasePointerCapture(id);
  }
  paneResizer.classList.remove("is-dragging");
  document.body.classList.remove("resizing", "resizing-col", "resizing-row");
  const changed = resizeStartPercent !== null && editorSizePercent !== resizeStartPercent;
  resizeStartPercent = null;
  if (changed && !isViewOnly) {
    void saveStoredEditorSize(editorSizePercent);
  }
}

paneResizer.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  hasUserResizedPane = true;
  resizeStartPercent = editorSizePercent;
  activeResizePointerId = event.pointerId;
  paneResizer.setPointerCapture(event.pointerId);
  paneResizer.classList.add("is-dragging");
  document.body.classList.add(
    "resizing",
    stackedMediaQuery.matches ? "resizing-row" : "resizing-col",
  );
  updateResizerOrientation();
});

paneResizer.addEventListener("pointermove", (event) => {
  if (activeResizePointerId !== event.pointerId) return;
  const rect = workspace.getBoundingClientRect();
  const isStacked = stackedMediaQuery.matches;
  const totalSize = isStacked ? rect.height : rect.width;
  if (totalSize <= 0) return;
  const offset = (isStacked ? event.clientY - rect.top : event.clientX - rect.left) - RESIZER_SIZE_PX / 2;
  setEditorSize((offset / totalSize) * 100);
});

paneResizer.addEventListener("pointerup", (event) => {
  stopPaneResize(event.pointerId);
});

paneResizer.addEventListener("pointercancel", (event) => {
  stopPaneResize(event.pointerId);
});

paneResizer.addEventListener("dblclick", () => {
  hasUserResizedPane = true;
  setEditorSize(DEFAULT_EDITOR_SIZE);
  if (!isViewOnly) {
    void saveStoredEditorSize(editorSizePercent);
  }
});

paneResizer.addEventListener("keydown", (event) => {
  const isStacked = stackedMediaQuery.matches;
  const step = event.shiftKey ? SPLIT_KEY_LARGE_STEP : SPLIT_KEY_STEP;
  const decreaseKey = isStacked ? "ArrowUp" : "ArrowLeft";
  const increaseKey = isStacked ? "ArrowDown" : "ArrowRight";
  const prevPercent = editorSizePercent;
  let handled = true;

  if (event.key === decreaseKey) {
    event.preventDefault();
    setEditorSize(editorSizePercent - step);
  } else if (event.key === increaseKey) {
    event.preventDefault();
    setEditorSize(editorSizePercent + step);
  } else if (event.key === "Home") {
    event.preventDefault();
    setEditorSize(getEditorPercentBounds().minPercent);
  } else if (event.key === "End") {
    event.preventDefault();
    setEditorSize(getEditorPercentBounds().maxPercent);
  } else {
    handled = false;
  }

  if (handled) {
    hasUserResizedPane = true;
    if (editorSizePercent !== prevPercent && !isViewOnly) {
      void saveStoredEditorSize(editorSizePercent);
    }
  }
});

window.addEventListener("resize", updateResizerOrientation);
updateResizerOrientation();

mountAiDslContext();
loadInitialContent();
