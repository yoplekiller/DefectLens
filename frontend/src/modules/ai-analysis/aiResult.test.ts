import { describe, expect, it } from "vitest";
import { createAnnotation, defaultStyleFor, type Annotation } from "../annotation-editor/model";
import { AI_COLORS, findingsToAnnotations, privacyRegions, type AiFinding } from "./aiResult";

const doc = { width: 540, height: 1170 };
const style = defaultStyleFor(540);

const found = (over: Partial<AiFinding> = {}): AiFinding => ({
  image_id: "img-1",
  status: "found",
  label: "흰 화면",
  box: { x: 0.1, y: 0.2, width: 0.5, height: 0.1 },
  reason: null,
  confidence: null,
  ...over,
});

describe("findingsToAnnotations", () => {
  it("자른 이미지를 보냈으면 결과 좌표를 원본 위치로 되돌린다(offset)", () => {
    // 원본 1000×2000 중 (100,300)부터 400×800을 잘라 보냄 → AI 좌표는 잘린 이미지 기준
    const region = { x: 100, y: 300, width: 400, height: 800 };
    const f = found({ box: { x: 0.5, y: 0.25, width: 0.25, height: 0.1 } });
    const { annotations } = findingsToAnnotations([f], "img-1", region, style);
    expect(annotations[0]).toMatchObject({ x: 300, y: 500, width: 100, height: 80 });
  });

  it("offset이 있어도 자른 영역 밖으로 나가지 않는다", () => {
    const region = { x: 100, y: 300, width: 400, height: 800 };
    const { annotations } = findingsToAnnotations([found({ box: { x: 0.999, y: 0.999, width: 0.001, height: 0.001 } })], "img-1", region, style);
    const a = annotations[0];
    expect(a.x + a.width).toBeLessThanOrEqual(500);
    expect(a.y + a.height).toBeLessThanOrEqual(1100);
    expect(a.x).toBeGreaterThanOrEqual(100);
  });

  it("found → 원본 픽셀 좌표의 빨간 사각형(source=ai)", () => {
    const { annotations, listOnly } = findingsToAnnotations([found()], "img-1", doc, style);
    expect(listOnly).toEqual([]);
    expect(annotations).toHaveLength(1);
    const a = annotations[0];
    expect(a).toMatchObject({ kind: "rect", source: "ai", color: AI_COLORS.found, x: 54, y: 234, width: 270, height: 117, text: "흰 화면" });
    expect(a.strokeWidth).toBe(style.strokeWidth);
  });

  it("uncertain + box → 주황 사각형, 설명에 [불확실] 표시", () => {
    const { annotations } = findingsToAnnotations([found({ status: "uncertain", reason: "버튼이 흐림" })], "img-1", doc, style);
    expect(annotations[0].color).toBe(AI_COLORS.uncertain);
    expect(annotations[0].text).toBe("[불확실] 흰 화면 — 버튼이 흐림");
  });

  it("not_visible과 box 없는 uncertain은 그리지 않고 목록으로만 돌려준다(억지 표시 금지)", () => {
    const nv = found({ status: "not_visible", box: null, label: "에러 토스트" });
    const un = found({ status: "uncertain", box: null });
    const { annotations, listOnly } = findingsToAnnotations([nv, un], "img-1", doc, style);
    expect(annotations).toEqual([]);
    expect(listOnly).toEqual([nv, un]);
  });

  it("다른 이미지의 결과는 이 이미지에 그리지 않는다", () => {
    const { annotations, listOnly } = findingsToAnnotations([found({ image_id: "img-2" })], "img-1", doc, style);
    expect(annotations).toEqual([]);
    expect(listOnly).toEqual([]);
  });

  it("반올림 후에도 이미지 밖으로 나가지 않는다", () => {
    const { annotations } = findingsToAnnotations([found({ box: { x: 0.999, y: 0.999, width: 0.001, height: 0.001 } })], "img-1", doc, style);
    const a = annotations[0];
    expect(a.x + a.width).toBeLessThanOrEqual(540);
    expect(a.y + a.height).toBeLessThanOrEqual(1170);
    expect(a.width).toBeGreaterThanOrEqual(1);
  });

  it("id가 서로 다르고 기존 수동 표시와 같은 편집 모델을 쓴다", () => {
    const { annotations } = findingsToAnnotations([found(), found({ label: "두 번째" })], "img-1", doc, style);
    expect(new Set(annotations.map((a) => a.id)).size).toBe(2);
    const manual = createAnnotation("rect", { x: 0, y: 0, width: 10, height: 10 }, style, []);
    expect(Object.keys(annotations[0]).sort()).toEqual(Object.keys(manual).sort());
  });
});

describe("privacyRegions", () => {
  const mk = (kind: Annotation["kind"], w = 10): Annotation => ({
    ...createAnnotation(kind, { x: 1, y: 2, width: w, height: 5 }, style, []),
  });

  it("마스킹·모자이크만 골라낸다", () => {
    const list = [mk("rect"), mk("mask"), mk("mosaic"), mk("arrow"), mk("text"), mk("highlight")];
    expect(privacyRegions(list).map((a) => a.kind)).toEqual(["mask", "mosaic"]);
  });

  it("크기 0인 영역은 제외한다", () => {
    expect(privacyRegions([mk("mask", 0)])).toEqual([]);
  });
});
