import type { Box } from "../annotation-editor/geometry";
import type { Annotation } from "../annotation-editor/model";
import { pixelatedCanvas } from "../annotation-editor/mosaic";
import type { ImageDoc } from "../image-input/loadImage";
import { privacyRegions } from "./aiResult";

/**
 * AI에 보낼 이미지를 만든다: 원본 해상도 + 마스킹·모자이크만 적용.
 * 박스·화살표 같은 다른 표시는 넣지 않는다(AI가 사람의 표시를 결함으로 착각하지 않게).
 * `region`(자르기 영역, 원본 픽셀)만 내보낸다 — 잘라낸 부분은 외부로 나가지 않는다.
 * 원본 doc.blob은 건드리지 않는다.
 */
export async function renderForAI(doc: ImageDoc, annotations: Annotation[], region: Box): Promise<{ blob: Blob; applied: number }> {
  const regions = privacyRegions(annotations);
  const canvas = document.createElement("canvas");
  canvas.width = region.width;
  canvas.height = region.height;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(-region.x, -region.y); // 이후 그리기는 원본 좌표 그대로
  ctx.drawImage(doc.element, 0, 0, doc.width, doc.height);
  const mosaic = regions.some((r) => r.kind === "mosaic") ? pixelatedCanvas(doc.element) : null;
  for (const r of regions) {
    if (r.kind === "mask") {
      ctx.fillStyle = r.color;
      ctx.fillRect(r.x, r.y, r.width, r.height);
    } else if (mosaic) {
      ctx.drawImage(mosaic, r.x, r.y, r.width, r.height, r.x, r.y, r.width, r.height);
    }
  }
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("전송용 이미지를 만들지 못했습니다."))), "image/png"),
  );
  return { blob, applied: regions.length };
}
