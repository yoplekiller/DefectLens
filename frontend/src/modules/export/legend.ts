import type { Annotation } from "../annotation-editor/model";

/**
 * Description strip added BELOW the image on export, so that long defect
 * descriptions never cover important UI in the screenshot.
 */
export interface LegendItem {
  marker: string;
  text: string;
  color: string;
}

export interface LegendLayout {
  fontSize: number;
  padding: number;
  lineHeight: number;
  height: number;
  lines: { text: string; color: string; x: number; y: number; isMarker: boolean }[];
}

export type Measure = (text: string, fontSize: number) => number;

export function legendItems(annotations: Annotation[]): LegendItem[] {
  return annotations
    .filter((a) => a.kind !== "text" && a.text.trim() !== "")
    .map((a) => ({
      marker: a.kind === "number" && a.number ? `${a.number}.` : "•",
      text: a.text.trim(),
      color: a.color,
    }));
}

/** Greedy word wrap; breaks long words (e.g. Korean without spaces) by character. */
export function wrapText(text: string, maxWidth: number, fontSize: number, measure: Measure): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const ch of paragraph.split(/(\s+)/).flatMap((w) => (measure(w, fontSize) > maxWidth ? [...w] : [w]))) {
      const candidate = line + ch;
      if (line !== "" && measure(candidate, fontSize) > maxWidth) {
        out.push(line.trimEnd());
        line = ch.trimStart();
      } else {
        line = candidate;
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

export function layoutLegend(items: LegendItem[], imageWidth: number, measure: Measure): LegendLayout {
  const fontSize = Math.max(14, Math.round(imageWidth / 45));
  const padding = Math.round(fontSize * 0.9);
  const lineHeight = Math.round(fontSize * 1.45);
  const markerWidth = Math.max(...items.map((i) => measure(i.marker, fontSize)), 0) + fontSize * 0.5;
  const textWidth = Math.max(fontSize * 4, imageWidth - padding * 2 - markerWidth);
  const lines: LegendLayout["lines"] = [];
  let y = padding;
  for (const item of items) {
    lines.push({ text: item.marker, color: item.color, x: padding, y, isMarker: true });
    for (const l of wrapText(item.text, textWidth, fontSize, measure)) {
      lines.push({ text: l, color: "#111827", x: padding + markerWidth, y, isMarker: false });
      y += lineHeight;
    }
  }
  return { fontSize, padding, lineHeight, height: items.length ? y + padding - (lineHeight - fontSize) : 0, lines };
}
