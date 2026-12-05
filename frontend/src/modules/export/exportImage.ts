import type Konva from "konva";
import type { Box } from "../annotation-editor/geometry";
import type { Annotation } from "../annotation-editor/model";
import { layoutLegend, legendItems } from "./legend";

export type ExportFormat = "png" | "jpeg";

export interface ExportOptions {
  format: ExportFormat;
  includeLegend: boolean;
  jpegQuality?: number;
}

/**
 * Render the image + annotations at the ORIGINAL resolution, independent of the
 * current zoom. `region` is the output area in image pixels (whole image, or the crop). The stage transform is reset for the duration of one synchronous
 * call and restored before the browser paints, so the user sees no flicker.
 */
export function renderAnnotated(stage: Konva.Stage, region: Box): HTMLCanvasElement {
  const saved = { scale: stage.scale(), pos: stage.position() };
  const helpers = stage.find(".ui-helper");
  const visibility = helpers.map((n) => n.visible());
  helpers.forEach((n) => n.visible(false));
  // Export always includes the annotations, even while "original view" hides them on screen.
  const layers = stage.find(".annotation-layer");
  const layerVisibility = layers.map((n) => n.visible());
  layers.forEach((n) => n.visible(true));
  try {
    stage.scale({ x: 1, y: 1 });
    stage.position({ x: 0, y: 0 });
    // scale 1 · position 0 이므로 stage 좌표 = 원본 픽셀 좌표
    return stage.toCanvas({ x: region.x, y: region.y, width: region.width, height: region.height, pixelRatio: 1 });
  } finally {
    stage.scale(saved.scale);
    stage.position(saved.pos);
    helpers.forEach((n, i) => n.visible(visibility[i]));
    layers.forEach((n, i) => n.visible(layerVisibility[i]));
    stage.batchDraw();
  }
}

export function composeWithLegend(base: HTMLCanvasElement, annotations: Annotation[], format: ExportFormat): HTMLCanvasElement {
  const items = legendItems(annotations);
  const probe = document.createElement("canvas").getContext("2d")!;
  const font = (size: number) => `${size}px "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
  const measure = (t: string, size: number) => {
    probe.font = font(size);
    return probe.measureText(t).width;
  };
  const layout = layoutLegend(items, base.width, measure);
  const out = document.createElement("canvas");
  out.width = base.width;
  out.height = base.height + layout.height;
  const ctx = out.getContext("2d")!;
  if (format === "jpeg" || layout.height > 0) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);
  }
  ctx.drawImage(base, 0, 0);
  if (layout.height > 0) {
    ctx.fillStyle = "#e5e7eb";
    ctx.fillRect(0, base.height, out.width, Math.max(1, Math.round(layout.fontSize / 10)));
    ctx.textBaseline = "top";
    for (const line of layout.lines) {
      ctx.font = (line.isMarker ? "bold " : "") + font(layout.fontSize);
      ctx.fillStyle = line.isMarker ? line.color : "#111827";
      ctx.fillText(line.text, line.x, base.height + line.y);
    }
  }
  return out;
}

export function exportCanvas(
  stage: Konva.Stage,
  region: Box,
  /** 설명 영역에 넣을 표시 — 자른 경우 영역 안의 것만 넘길 것 */
  annotations: Annotation[],
  opts: ExportOptions,
): HTMLCanvasElement {
  const base = renderAnnotated(stage, region);
  if (!opts.includeLegend && opts.format === "png") return base;
  return composeWithLegend(base, opts.includeLegend ? annotations : [], opts.format);
}

export function canvasToBlob(canvas: HTMLCanvasElement, format: ExportFormat, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("이미지를 생성하지 못했습니다."))),
      format === "png" ? "image/png" : "image/jpeg",
      quality,
    );
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Copies the image itself (not a file path) so it can be pasted straight into Jira/Slack. */
export async function copyImageToClipboard(canvas: HTMLCanvasElement): Promise<void> {
  if (!navigator.clipboard || typeof ClipboardItem === "undefined") {
    throw new Error("이 브라우저는 이미지 클립보드 복사를 지원하지 않습니다.");
  }
  // Passing a Promise keeps the user-gesture window open in Chromium/Safari.
  const blob = canvasToBlob(canvas, "png");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

export async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}
