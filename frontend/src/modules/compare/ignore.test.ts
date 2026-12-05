import { describe, expect, it } from "vitest";
import { dragToIgnoreBox, MIN_IGNORE_PX } from "./ignore";

describe("dragToIgnoreBox", () => {
  it("미리보기 좌표(축소 표시) → 원본 픽셀 좌표", () => {
    // 1080px 원본을 360px로 표시(scale 1/3): 미리보기 (30,60)-(90,120) → 원본 (90,180)-(270,360)
    expect(dragToIgnoreBox({ x: 30, y: 60 }, { x: 90, y: 120 }, 1 / 3, 1080, 2340)).toEqual({ x: 90, y: 180, width: 180, height: 180 });
  });

  it("거꾸로 드래그해도 같은 박스", () => {
    const a = dragToIgnoreBox({ x: 90, y: 120 }, { x: 30, y: 60 }, 1 / 3, 1080, 2340);
    expect(a).toEqual({ x: 90, y: 180, width: 180, height: 180 });
  });

  it("소수 좌표는 바깥쪽으로 반올림(무시 영역이 줄어들지 않게)", () => {
    expect(dragToIgnoreBox({ x: 10.2, y: 10.7 }, { x: 20.1, y: 30.3 }, 1, 100, 100)).toEqual({ x: 10, y: 10, width: 11, height: 21 });
  });

  it("이미지 밖으로 끌면 경계에서 자른다", () => {
    expect(dragToIgnoreBox({ x: -50, y: -50 }, { x: 50, y: 50 }, 0.5, 80, 80)).toEqual({ x: 0, y: 0, width: 80, height: 80 });
  });

  it("클릭 수준의 작은 드래그는 무시 영역을 만들지 않는다", () => {
    expect(dragToIgnoreBox({ x: 10, y: 10 }, { x: 11, y: 40 }, 1, 100, 100)).toBeNull();
    expect(dragToIgnoreBox({ x: 10, y: 10 }, { x: 10 + MIN_IGNORE_PX, y: 10 + MIN_IGNORE_PX }, 1, 100, 100)).not.toBeNull();
  });

  it("완전히 이미지 밖이면 null", () => {
    expect(dragToIgnoreBox({ x: 200, y: 200 }, { x: 300, y: 300 }, 1, 100, 100)).toBeNull();
  });
});
