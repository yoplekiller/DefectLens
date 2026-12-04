import { describe, expect, it } from "vitest";
import {
  MAX_SCALE,
  MIN_SCALE,
  boxFromPoints,
  clampPoint,
  clipBox,
  fitViewport,
  fromNormalized,
  imageToScreen,
  screenToImage,
  toNormalized,
  zoomAt,
} from "./geometry";

describe("boxFromPoints", () => {
  it("normalizes drag in any direction", () => {
    expect(boxFromPoints({ x: 50, y: 80 }, { x: 10, y: 20 })).toEqual({ x: 10, y: 20, width: 40, height: 60 });
    expect(boxFromPoints({ x: 10, y: 20 }, { x: 50, y: 80 })).toEqual({ x: 10, y: 20, width: 40, height: 60 });
  });
  it("zero-size when points coincide", () => {
    expect(boxFromPoints({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5, width: 0, height: 0 });
  });
});

describe("clampPoint", () => {
  it("pulls points outside the image back onto its edge", () => {
    expect(clampPoint({ x: -40, y: 500 }, 540, 1170)).toEqual({ x: 0, y: 500 });
    expect(clampPoint({ x: 600, y: 1300 }, 540, 1170)).toEqual({ x: 540, y: 1170 });
    expect(clampPoint({ x: 10, y: 20 }, 540, 1170)).toEqual({ x: 10, y: 20 });
  });
});

describe("clipBox", () => {
  it("clips to image bounds", () => {
    expect(clipBox({ x: -10, y: -10, width: 50, height: 50 }, 100, 100)).toEqual({ x: 0, y: 0, width: 40, height: 40 });
    expect(clipBox({ x: 90, y: 90, width: 50, height: 50 }, 100, 100)).toEqual({ x: 90, y: 90, width: 10, height: 10 });
  });
  it("returns null when fully outside", () => {
    expect(clipBox({ x: 120, y: 0, width: 10, height: 10 }, 100, 100)).toBeNull();
  });
});

describe("screen <-> image coordinates", () => {
  const cases = [
    { scale: 1, x: 0, y: 0 },
    { scale: 0.25, x: 100, y: 37 },
    { scale: 3.7, x: -820, y: -1500 },
  ];
  it.each(cases)("round-trips at scale $scale", (v) => {
    const p = { x: 123.5, y: 987.25 };
    const back = screenToImage(imageToScreen(p, v), v);
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
  });
});

describe("fitViewport", () => {
  it("fits a tall phone screenshot and centers it", () => {
    const v = fitViewport(1440, 3120, 1000, 800, 20);
    expect(v.scale).toBeCloseTo(760 / 3120, 6);
    expect(1440 * v.scale + 2 * v.x).toBeCloseTo(1000, 6);
    expect(3120 * v.scale + 2 * v.y).toBeCloseTo(800, 6);
  });
  it("fits a landscape image by width", () => {
    const v = fitViewport(3840, 1080, 1000, 800, 0);
    expect(v.scale).toBeCloseTo(1000 / 3840, 6);
  });
  it("never upscales small images beyond 100%", () => {
    expect(fitViewport(200, 100, 1000, 800).scale).toBe(1);
  });
});

describe("zoomAt", () => {
  it("keeps the image point under the cursor fixed", () => {
    const v = { scale: 0.5, x: 40, y: 60 };
    const anchor = { x: 300, y: 200 };
    const before = screenToImage(anchor, v);
    const z = zoomAt(v, anchor, 2);
    const after = screenToImage(anchor, z);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });
  it("clamps scale", () => {
    expect(zoomAt({ scale: 1, x: 0, y: 0 }, { x: 0, y: 0 }, 1000).scale).toBe(MAX_SCALE);
    expect(zoomAt({ scale: 1, x: 0, y: 0 }, { x: 0, y: 0 }, 0).scale).toBe(MIN_SCALE);
  });
  it("an annotation drawn at any zoom lands on the same image pixel", () => {
    // user drags over screen pixel (400,300) at two zoom levels; the image coordinate must be consistent
    const base = { scale: 0.3, x: 50, y: 20 };
    const imgPt = screenToImage({ x: 400, y: 300 }, base);
    const zoomed = zoomAt(base, { x: 10, y: 10 }, 2.4);
    const screenAtZoom = imageToScreen(imgPt, zoomed);
    const again = screenToImage(screenAtZoom, zoomed);
    expect(again.x).toBeCloseTo(imgPt.x, 9);
    expect(again.y).toBeCloseTo(imgPt.y, 9);
  });
});

describe("normalized coordinates (AI exchange format)", () => {
  it("is resolution independent", () => {
    const n = { x: 0.32, y: 0.45, width: 0.28, height: 0.12 };
    const px = fromNormalized(n, 1080, 2340);
    expect(px.x).toBeCloseTo(345.6);
    expect(px.height).toBeCloseTo(280.8);
    const back = toNormalized(px, 1080, 2340);
    expect(back.x).toBeCloseTo(n.x, 12);
    expect(back.width).toBeCloseTo(n.width, 12);
  });
});
