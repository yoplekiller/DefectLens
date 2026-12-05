/**
 * Annotation objects are stored separately from the image pixels.
 * Coordinates are in ORIGINAL image pixels (zoom independent).
 * For AI (Phase 2) the normalized 0..1 form is produced by geometry.toNormalized.
 *
 * Box-like kinds use x/y/width/height (width/height always >= 0).
 * `arrow` uses x/y as the tail and x+width / y+height as the head (may be negative).
 */
export type AnnotationKind =
  | "rect"
  | "ellipse"
  | "arrow"
  | "text"
  | "number"
  | "highlight"
  | "mask"
  | "mosaic";

/** crop은 표시를 만들지 않고 출력 영역만 정한다 */
export type Tool = "select" | "crop" | AnnotationKind;

export interface Annotation {
  id: string;
  kind: AnnotationKind;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  strokeWidth: number;
  fontSize: number;
  /** Text on the image for `text`; defect description for every other kind. */
  text: string;
  /** Badge number for `number` kind. */
  number?: number;
  /** manual=사람, ai=AI 결과, diff=정상 화면 비교로 찾은 변경 영역 */
  source: "manual" | "ai" | "diff";
}

export interface DrawStyle {
  color: string;
  strokeWidth: number;
  fontSize: number;
}

export const PALETTE = ["#ef4444", "#f59e0b", "#facc15", "#22c55e", "#3b82f6", "#a855f7", "#111827", "#ffffff"];

export const BOX_KINDS: AnnotationKind[] = ["rect", "ellipse", "highlight", "mask", "mosaic"];

/** Style defaults proportional to the image so marks stay visible on 1440px+ phone shots. */
export function defaultStyleFor(imageWidth: number): DrawStyle {
  return {
    color: PALETTE[0],
    strokeWidth: Math.max(3, Math.round(imageWidth / 250)),
    fontSize: Math.max(18, Math.round(imageWidth / 30)),
  };
}

let seq = 0;
export function newId(prefix = "ann"): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

export function nextNumber(annotations: Annotation[]): number {
  return annotations.reduce((max, a) => (a.kind === "number" && a.number ? Math.max(max, a.number) : max), 0) + 1;
}

export function numberBadgeSize(fontSize: number): number {
  return Math.round(fontSize * 1.7);
}

export function createAnnotation(
  kind: AnnotationKind,
  at: { x: number; y: number; width?: number; height?: number },
  style: DrawStyle,
  existing: Annotation[],
): Annotation {
  const base: Annotation = {
    id: newId(),
    kind,
    x: at.x,
    y: at.y,
    width: at.width ?? 0,
    height: at.height ?? 0,
    color: style.color,
    strokeWidth: style.strokeWidth,
    fontSize: style.fontSize,
    text: "",
    source: "manual",
  };
  if (kind === "number") {
    const size = numberBadgeSize(style.fontSize);
    return { ...base, x: at.x - size / 2, y: at.y - size / 2, width: size, height: size, number: nextNumber(existing) };
  }
  if (kind === "text") {
    return { ...base, text: "설명을 입력하세요" };
  }
  if (kind === "mask") return { ...base, color: "#000000" };
  if (kind === "highlight") return { ...base, color: style.color === PALETTE[0] ? "#facc15" : style.color };
  return base;
}

export const KIND_LABEL: Record<AnnotationKind, string> = {
  rect: "사각형",
  ellipse: "원형",
  arrow: "화살표",
  text: "텍스트",
  number: "번호",
  highlight: "형광펜",
  mask: "마스킹",
  mosaic: "모자이크",
};
