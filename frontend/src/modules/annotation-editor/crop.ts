/**
 * 비파괴 자르기. 원본 이미지와 표시 좌표(원본 픽셀)는 그대로 두고, 이미지마다 "출력할 영역"만 기억한다.
 * 저장·복사·로컬 보관·AI 전송이 이 영역만 내보낸다.
 */
import { clipBox, type Box } from "./geometry";
import type { Annotation } from "./model";

/** 원본 픽셀 기준 최소 크기. 더 작으면 실수 드래그로 본다. */
export const MIN_CROP_PX = 16;

/** 드래그한 박스 → 정수 자르기 영역(바깥 반올림, 경계 자르기). 너무 작거나 전체와 같으면 null(=자르기 없음). */
export function normalizeCrop(box: Box, imgW: number, imgH: number): Box | null {
  const x0 = Math.floor(box.x);
  const y0 = Math.floor(box.y);
  const out = { x: x0, y: y0, width: Math.ceil(box.x + box.width) - x0, height: Math.ceil(box.y + box.height) - y0 };
  const c = clipBox(out, imgW, imgH);
  if (!c || c.width < MIN_CROP_PX || c.height < MIN_CROP_PX) return null;
  if (c.x === 0 && c.y === 0 && c.width === imgW && c.height === imgH) return null;
  return c;
}

export function outputRegion(doc: { width: number; height: number }, crop: Box | null): Box {
  return crop ?? { x: 0, y: 0, width: doc.width, height: doc.height };
}

function bounds(a: Annotation): Box {
  // 화살표는 width/height가 음수일 수 있다(끝점 - 시작점)
  const x = Math.min(a.x, a.x + a.width);
  const y = Math.min(a.y, a.y + a.height);
  return { x, y, width: Math.abs(a.width), height: Math.abs(a.height) };
}

/** 자른 영역과 실제로 겹치는 표시만. 잘려 나간 표시의 설명이 결과물에 남지 않게 한다. */
export function annotationsInCrop(annotations: Annotation[], crop: Box | null): Annotation[] {
  if (!crop) return annotations;
  return annotations.filter((a) => {
    const b = bounds(a);
    return b.x < crop.x + crop.width && crop.x < b.x + Math.max(b.width, 1) && b.y < crop.y + crop.height && crop.y < b.y + Math.max(b.height, 1);
  });
}
