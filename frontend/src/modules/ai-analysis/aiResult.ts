/**
 * 백엔드가 검증한 AI 결과(정규화 좌표)를 편집기의 Annotation(원본 픽셀 좌표, source="ai")으로 바꾼다.
 * AI 표시도 수동 표시와 같은 모델이라 그대로 이동·크기 조절·삭제할 수 있다.
 */
import { fromNormalized } from "../annotation-editor/geometry";
import { newId, type Annotation, type DrawStyle } from "../annotation-editor/model";

export type AiStatus = "found" | "uncertain" | "not_visible";

export interface AiBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** backend/defectlens/ai/schema.py Finding 과 같은 모양 */
export interface AiFinding {
  image_id: string;
  status: AiStatus;
  label: string;
  box: AiBox | null;
  reason: string | null;
  confidence: number | null;
}

export interface AiValidationResult {
  ok: boolean;
  findings: AiFinding[];
  rejected: { index: number; reasons: string[] }[];
  warnings: string[];
  summary: string | null;
  error: string | null;
}

export const AI_COLORS = { found: "#ef4444", uncertain: "#f59e0b" } as const;

export const STATUS_TEXT: Record<AiStatus, string> = {
  found: "찾음",
  uncertain: "불확실",
  not_visible: "화면에 안 보임",
};

function describe(f: AiFinding): string {
  const base = f.reason ? `${f.label} — ${f.reason}` : f.label;
  return f.status === "uncertain" ? `[불확실] ${base}` : base;
}

/**
 * imageId에 해당하는 결과만 변환한다.
 * - found / uncertain(+box) → 사각형
 * - not_visible, box 없는 uncertain → 그리지 않고 listOnly로 (억지로 영역을 만들지 않음)
 * `region`은 AI에 보낸 이미지의 영역(원본 픽셀). 자른 이미지를 보냈으면 x/y만큼 되돌려 원본 위치에 놓는다.
 */
export function findingsToAnnotations(
  findings: AiFinding[],
  imageId: string,
  region: { width: number; height: number; x?: number; y?: number },
  style: DrawStyle,
): { annotations: Annotation[]; listOnly: AiFinding[] } {
  const annotations: Annotation[] = [];
  const listOnly: AiFinding[] = [];
  for (const f of findings) {
    if (f.image_id !== imageId) continue;
    if (f.status === "not_visible" || !f.box) {
      listOnly.push(f);
      continue;
    }
    const px = fromNormalized(f.box, region.width, region.height);
    const lx = Math.min(Math.max(0, Math.round(px.x)), region.width - 1);
    const ly = Math.min(Math.max(0, Math.round(px.y)), region.height - 1);
    const width = Math.max(1, Math.min(Math.round(px.width), region.width - lx));
    const height = Math.max(1, Math.min(Math.round(px.height), region.height - ly));
    const x = lx + (region.x ?? 0);
    const y = ly + (region.y ?? 0);
    annotations.push({
      id: newId("ai"),
      kind: "rect",
      x,
      y,
      width,
      height,
      color: AI_COLORS[f.status],
      strokeWidth: style.strokeWidth,
      fontSize: style.fontSize,
      text: describe(f),
      source: "ai",
    });
  }
  return { annotations, listOnly };
}

/** 외부로 보내기 전에 이미지에 입혀야 하는 가림 영역(마스킹·모자이크). */
export function privacyRegions(annotations: Annotation[]): Annotation[] {
  return annotations.filter((a) => (a.kind === "mask" || a.kind === "mosaic") && a.width > 0 && a.height > 0);
}
