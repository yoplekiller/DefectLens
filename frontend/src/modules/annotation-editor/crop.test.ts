import { describe, expect, it } from "vitest";
import { MIN_CROP_PX, annotationsInCrop, normalizeCrop, outputRegion } from "./crop";
import type { Annotation } from "./model";

const ann = (p: Partial<Annotation>): Annotation => ({
  id: p.id ?? "a",
  kind: "rect",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  color: "#f00",
  strokeWidth: 2,
  fontSize: 16,
  text: "",
  source: "manual",
  ...p,
});

describe("normalizeCrop", () => {
  it("정수로 바깥 반올림하고 이미지 경계로 자른다", () => {
    expect(normalizeCrop({ x: 10.4, y: 20.6, width: 100.2, height: 50 }, 1000, 1000)).toEqual({ x: 10, y: 20, width: 101, height: 51 });
    expect(normalizeCrop({ x: -30, y: 900, width: 200, height: 300 }, 1000, 1000)).toEqual({ x: 0, y: 900, width: 170, height: 100 });
  });

  it("너무 작으면(실수 클릭) null", () => {
    expect(normalizeCrop({ x: 10, y: 10, width: MIN_CROP_PX - 1, height: 100 }, 1000, 1000)).toBeNull();
    expect(normalizeCrop({ x: 10, y: 10, width: MIN_CROP_PX, height: MIN_CROP_PX }, 1000, 1000)).not.toBeNull();
  });

  it("이미지 전체와 같으면 자르기 없음(null)", () => {
    expect(normalizeCrop({ x: -5, y: -5, width: 2000, height: 2000 }, 1000, 1000)).toBeNull();
  });
});

describe("outputRegion", () => {
  it("자르기가 없으면 원본 전체", () => {
    expect(outputRegion({ width: 540, height: 1170 }, null)).toEqual({ x: 0, y: 0, width: 540, height: 1170 });
    expect(outputRegion({ width: 540, height: 1170 }, { x: 1, y: 2, width: 3, height: 4 })).toEqual({ x: 1, y: 2, width: 3, height: 4 });
  });
});

describe("annotationsInCrop", () => {
  const crop = { x: 100, y: 100, width: 200, height: 200 };
  it("자른 영역과 겹치는 표시만 (설명 영역·텍스트 복사에 쓰임)", () => {
    const list = [
      ann({ id: "in", x: 150, y: 150 }),
      ann({ id: "edge", x: 95, y: 150, width: 10 }), // 걸쳐 있음
      ann({ id: "out", x: 0, y: 0 }),
      ann({ id: "touch", x: 90, y: 150, width: 10 }), // 경계에 닿기만
    ];
    expect(annotationsInCrop(list, crop).map((a) => a.id)).toEqual(["in", "edge"]);
  });

  it("화살표는 음수 폭·높이도 처리", () => {
    const arrow = ann({ id: "arr", kind: "arrow", x: 350, y: 350, width: -100, height: -100 }); // (250,250)~(350,350)
    expect(annotationsInCrop([arrow], crop).map((a) => a.id)).toEqual(["arr"]);
    const away = ann({ id: "away", kind: "arrow", x: 400, y: 400, width: -50, height: -50 });
    expect(annotationsInCrop([away], crop)).toEqual([]);
  });

  it("자르기가 없으면 그대로", () => {
    const list = [ann({ id: "x", x: 9999 })];
    expect(annotationsInCrop(list, null)).toBe(list);
  });
});
