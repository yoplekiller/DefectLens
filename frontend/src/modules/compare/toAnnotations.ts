import type { Box } from "../annotation-editor/geometry";
import { newId, type Annotation, type DrawStyle } from "../annotation-editor/model";

export const DIFF_COLOR = "#a855f7";

/** 비교로 찾은 변경 영역 → 편집 가능한 박스 표시(source="diff"). 결함이라고 단정하지 않는 문구를 넣는다. */
export function regionsToAnnotations(regions: Box[], style: DrawStyle, pad = 0, bounds?: { width: number; height: number }): Annotation[] {
  return regions.map((r, i) => {
    let x0 = r.x - pad;
    let y0 = r.y - pad;
    let x1 = r.x + r.width + pad;
    let y1 = r.y + r.height + pad;
    if (bounds) {
      // 왼쪽·위를 잘라낼 때 오른쪽·아래 끝은 그대로 둔다(폭만 줄어듦)
      x0 = Math.max(0, x0);
      y0 = Math.max(0, y0);
      x1 = Math.min(bounds.width, x1);
      y1 = Math.min(bounds.height, y1);
    }
    const x = x0;
    const y = y0;
    const width = x1 - x0;
    const height = y1 - y0;
    return {
      id: newId("diff"),
      kind: "rect",
      x,
      y,
      width,
      height,
      color: DIFF_COLOR,
      strokeWidth: style.strokeWidth,
      fontSize: style.fontSize,
      text: `[비교] 정상 화면과 다른 영역 ${i + 1} — 결함인지 확인 필요`,
      source: "diff",
    };
  });
}
