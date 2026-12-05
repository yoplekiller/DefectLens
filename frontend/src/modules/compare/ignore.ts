import { boxFromPoints, clipBox, type Box, type Point } from "../annotation-editor/geometry";

/** 원본 픽셀 기준 최소 크기. 이보다 작으면 실수 클릭으로 보고 만들지 않는다. */
export const MIN_IGNORE_PX = 8;

/**
 * 축소된 미리보기 위 드래그(표시 좌표) → 원본 픽셀 좌표의 무시 영역.
 * 바깥쪽으로 반올림해 사용자가 덮은 범위보다 작아지지 않게 하고, 이미지 경계로 자른다.
 */
export function dragToIgnoreBox(a: Point, b: Point, scale: number, imgW: number, imgH: number): Box | null {
  const raw = boxFromPoints({ x: a.x / scale, y: a.y / scale }, { x: b.x / scale, y: b.y / scale });
  const x0 = Math.floor(raw.x);
  const y0 = Math.floor(raw.y);
  const out = { x: x0, y: y0, width: Math.ceil(raw.x + raw.width) - x0, height: Math.ceil(raw.y + raw.height) - y0 };
  const clipped = clipBox(out, imgW, imgH);
  if (!clipped || clipped.width < MIN_IGNORE_PX || clipped.height < MIN_IGNORE_PX) return null;
  return clipped;
}
