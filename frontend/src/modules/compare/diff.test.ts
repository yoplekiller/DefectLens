import { describe, expect, it } from "vitest";
import { SizeMismatchError, findDiffRegions, statusBarRegion, type PixelImage } from "./diff";

function solid(w: number, h: number, rgb = [240, 240, 240]): PixelImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  return { width: w, height: h, data };
}

function paint(img: PixelImage, x: number, y: number, w: number, h: number, rgb: number[], alpha = 255): PixelImage {
  const data = new Uint8ClampedArray(img.data);
  for (let yy = y; yy < y + h; yy++)
    for (let xx = x; xx < x + w; xx++) data.set([rgb[0], rgb[1], rgb[2], alpha], (yy * img.width + xx) * 4);
  return { ...img, data };
}

const RED = [220, 38, 38];

describe("findDiffRegions", () => {
  it("같은 이미지면 차이 없음", () => {
    const a = solid(200, 400);
    expect(findDiffRegions(a, solid(200, 400)).regions).toEqual([]);
  });

  it("바뀐 사각형 하나를 픽셀 단위로 정확히 찾는다", () => {
    const a = solid(400, 800);
    const b = paint(a, 37, 501, 150, 61, RED);
    const r = findDiffRegions(a, b);
    expect(r.regions).toEqual([{ x: 37, y: 501, width: 150, height: 61 }]);
    expect(r.changedRatio).toBeCloseTo((150 * 61) / (400 * 800), 6);
  });

  it("멀리 떨어진 변화는 따로, 붙어 있는 변화는 하나로 묶는다", () => {
    const a = solid(400, 800);
    const far = paint(paint(a, 10, 10, 50, 50, RED), 300, 600, 60, 60, RED);
    expect(findDiffRegions(a, far).regions).toHaveLength(2);
    const near = paint(paint(a, 100, 100, 50, 50, RED), 152, 100, 50, 50, RED); // 2px 간격
    expect(findDiffRegions(a, near).regions).toEqual([{ x: 100, y: 100, width: 102, height: 50 }]);
  });

  it("큰 영역부터 정렬한다", () => {
    const a = solid(400, 800);
    const b = paint(paint(a, 10, 10, 30, 30, RED), 200, 400, 120, 100, RED);
    const r = findDiffRegions(a, b).regions;
    expect(r[0]).toEqual({ x: 200, y: 400, width: 120, height: 100 });
  });

  it("압축 노이즈 수준의 흩어진 점과 약한 밝기 변화는 무시한다", () => {
    const a = solid(400, 800);
    let b = a;
    for (let i = 0; i < 40; i++) b = paint(b, (i * 97) % 400, (i * 53) % 800, 1, 1, RED);
    expect(findDiffRegions(a, b).regions).toEqual([]);
    expect(findDiffRegions(a, solid(400, 800, [250, 250, 250])).regions).toEqual([]); // 차이 10
  });

  it("넓게 촘촘히 퍼진 노이즈(칸마다 점 1개)가 하나의 거대한 박스로 묶이지 않는다", () => {
    // JPEG 재압축처럼 화면 전체에 드문드문 생기는 차이: 칸(4px)마다 1픽셀 = 6% < 기준 10%
    const a = solid(400, 400);
    let b = a;
    for (let y = 0; y < 400; y += 4) for (let x = 0; x < 400; x += 4) b = paint(b, x + 1, y + 2, 1, 1, RED);
    expect(findDiffRegions(a, b).regions).toEqual([]);
  });

  it("민감도(threshold)를 낮추면 약한 변화도 잡는다", () => {
    const a = solid(200, 200);
    const b = paint(a, 50, 50, 40, 40, [215, 215, 215]); // 차이 25
    expect(findDiffRegions(a, b, { threshold: 40 }).regions).toEqual([]);
    expect(findDiffRegions(a, b, { threshold: 20 }).regions).toEqual([{ x: 50, y: 50, width: 40, height: 40 }]);
  });

  it("무시 영역 안의 변화는 표시하지 않는다(상태바 시간 등)", () => {
    const a = solid(1080, 2340);
    const bar = statusBarRegion(1080, 2340);
    const b = paint(paint(a, 900, 10, 120, bar.height - 20, [0, 0, 0]), 100, 1500, 300, 100, RED);
    expect(findDiffRegions(a, b).regions).toHaveLength(2);
    expect(findDiffRegions(a, b, { ignore: [bar] }).regions).toEqual([{ x: 100, y: 1500, width: 300, height: 100 }]);
  });

  it("투명도(alpha) 차이는 보지 않는다", () => {
    const a = solid(100, 100);
    expect(findDiffRegions(a, paint(a, 10, 10, 30, 30, [240, 240, 240], 0)).regions).toEqual([]);
  });

  it("크기가 다르면 추측해서 늘리지 않고 오류", () => {
    expect(() => findDiffRegions(solid(100, 200), solid(100, 201))).toThrow(SizeMismatchError);
  });

  it("영역이 너무 많으면 큰 것부터 maxRegions개만, truncated 표시", () => {
    const a = solid(800, 800);
    let b = a;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) b = paint(b, i * 130 + 10, j * 130 + 10, 30 + i, 30, RED);
    const r = findDiffRegions(a, b, { maxRegions: 5 });
    expect(r.regions).toHaveLength(5);
    expect(r.truncated).toBe(true);
    expect(r.totalRegions).toBe(36);
  });

  it("휴대폰 해상도(1080×2340)도 1초 안에 끝난다", () => {
    const a = solid(1080, 2340);
    const b = paint(a, 100, 1500, 800, 200, RED);
    const t = performance.now();
    findDiffRegions(a, b);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe("statusBarRegion", () => {
  it("세로·가로 화면 상단 띠", () => {
    expect(statusBarRegion(1080, 2340)).toEqual({ x: 0, y: 0, width: 1080, height: 94 });
    expect(statusBarRegion(1920, 1080)).toEqual({ x: 0, y: 0, width: 1920, height: 43 });
  });
});
