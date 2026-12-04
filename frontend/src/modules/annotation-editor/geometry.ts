export interface Point {
  x: number;
  y: number;
}
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Viewport {
  scale: number;
  x: number;
  y: number;
}

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 8;

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** Keep a point inside the image so marks can never be placed where export would cut them off. */
export function clampPoint(p: Point, imgW: number, imgH: number): Point {
  return { x: clamp(p.x, 0, imgW), y: clamp(p.y, 0, imgH) };
}

/** Rectangle from two drag points, always with non-negative width/height. */
export function boxFromPoints(a: Point, b: Point): Box {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

/** Clip a box to the image bounds. Returns null if nothing is left. */
export function clipBox(box: Box, imgW: number, imgH: number): Box | null {
  const x1 = clamp(box.x, 0, imgW);
  const y1 = clamp(box.y, 0, imgH);
  const x2 = clamp(box.x + box.width, 0, imgW);
  const y2 = clamp(box.y + box.height, 0, imgH);
  if (x2 - x1 <= 0 || y2 - y1 <= 0) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export function screenToImage(p: Point, v: Viewport): Point {
  return { x: (p.x - v.x) / v.scale, y: (p.y - v.y) / v.scale };
}

export function imageToScreen(p: Point, v: Viewport): Point {
  return { x: p.x * v.scale + v.x, y: p.y * v.scale + v.y };
}

/** Fit the whole image into the container with a margin, centered. */
export function fitViewport(imgW: number, imgH: number, cw: number, ch: number, margin = 24): Viewport {
  const availW = Math.max(1, cw - margin * 2);
  const availH = Math.max(1, ch - margin * 2);
  const scale = clamp(Math.min(availW / imgW, availH / imgH, 1), MIN_SCALE, MAX_SCALE);
  return { scale, x: (cw - imgW * scale) / 2, y: (ch - imgH * scale) / 2 };
}

/** Zoom keeping the image point under `anchor` (screen coords) fixed. */
export function zoomAt(v: Viewport, anchor: Point, nextScale: number): Viewport {
  const scale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
  const img = screenToImage(anchor, v);
  return { scale, x: anchor.x - img.x * scale, y: anchor.y - img.y * scale };
}

/** Pixel box -> 0..1 normalized box (resolution independent; used for AI exchange). */
export function toNormalized(box: Box, imgW: number, imgH: number): Box {
  return { x: box.x / imgW, y: box.y / imgH, width: box.width / imgW, height: box.height / imgH };
}

export function fromNormalized(box: Box, imgW: number, imgH: number): Box {
  return { x: box.x * imgW, y: box.y * imgH, width: box.width * imgW, height: box.height * imgH };
}
