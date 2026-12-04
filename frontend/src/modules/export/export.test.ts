import { describe, expect, it } from "vitest";
import { createAnnotation, defaultStyleFor } from "../annotation-editor/model";
import { buildEvidenceFilename, sanitizePart, timestamp } from "./filename";
import { layoutLegend, legendItems, wrapText, type Measure } from "./legend";

const date = new Date(2026, 11, 5, 15, 30, 0);

describe("evidence filename", () => {
  it("matches the documented pattern", () => {
    expect(buildEvidenceFilename({ os: "AOS", device: "Galaxy S24", ticket: "PROJ-123", date })).toBe(
      "AOS_GalaxyS24_PROJ-123_20261205_153000.png",
    );
  });
  it("omits unknown parts instead of guessing", () => {
    expect(buildEvidenceFilename({ ticket: "PROJ-9", date, ext: "jpg" })).toBe("PROJ-9_20261205_153000.jpg");
    expect(buildEvidenceFilename({ date })).toBe("DefectLens_20261205_153000.png");
    expect(buildEvidenceFilename({ ticket: "   ", date })).toBe("DefectLens_20261205_153000.png");
  });
  it("strips path and reserved characters", () => {
    expect(sanitizePart("../../evil")).toBe("evil");
    expect(sanitizePart('a<b>c:d"e|f?g*h')).toBe("abcdefgh");
    expect(sanitizePart("결함 화면")).toBe("결함화면");
    expect(buildEvidenceFilename({ ticket: "..\\..\\x", date })).toBe("x_20261205_153000.png");
  });
  it("zero-pads timestamps", () => {
    expect(timestamp(new Date(2027, 0, 2, 3, 4, 5))).toBe("20270102_030405");
  });
});

// Fake measure: every character is `fontSize * 0.5` wide.
const measure: Measure = (t, size) => t.length * size * 0.5;

describe("legend", () => {
  const style = defaultStyleFor(1080);

  it("only lists annotations that have a description, numbers first-class", () => {
    const n1 = { ...createAnnotation("number", { x: 1, y: 1 }, style, []), text: "가격 정렬 오류" };
    const r = { ...createAnnotation("rect", { x: 1, y: 1, width: 5, height: 5 }, style, []), text: "  " };
    const txt = { ...createAnnotation("text", { x: 1, y: 1 }, style, []), text: "on-image text" };
    const r2 = { ...createAnnotation("rect", { x: 1, y: 1, width: 5, height: 5 }, style, []), text: "버튼 미노출" };
    expect(legendItems([n1, r, txt, r2])).toEqual([
      { marker: "1.", text: "가격 정렬 오류", color: n1.color },
      { marker: "•", text: "버튼 미노출", color: r2.color },
    ]);
  });

  it("wraps long words character by character (Korean without spaces)", () => {
    const lines = wrapText("가".repeat(25), 100, 10, measure); // 5px per char -> 20 per line
    expect(lines.map((l) => l.length)).toEqual([20, 5]);
  });

  it("wraps on spaces and keeps explicit newlines", () => {
    // boundary: "aaaa bbbb" is exactly 45px -> still fits on one line
    expect(wrapText("aaaa bbbb cccc", 45, 10, measure)).toEqual(["aaaa bbbb", "cccc"]);
    expect(wrapText("aaaa bbbb cccc", 40, 10, measure)).toEqual(["aaaa", "bbbb", "cccc"]);
    expect(wrapText("a\nb", 1000, 10, measure)).toEqual(["a", "b"]);
  });

  it("has zero height without items", () => {
    expect(layoutLegend([], 1080, measure).height).toBe(0);
  });

  it("grows with the number of lines and stays inside the image width", () => {
    const one = layoutLegend([{ marker: "1.", text: "짧은 설명", color: "#f00" }], 1080, measure);
    const many = layoutLegend(
      [
        { marker: "1.", text: "가".repeat(200), color: "#f00" },
        { marker: "2.", text: "두 번째", color: "#f00" },
      ],
      1080,
      measure,
    );
    expect(many.height).toBeGreaterThan(one.height);
    for (const l of many.lines) expect(l.x + measure(l.text, many.fontSize)).toBeLessThanOrEqual(1080 - many.padding + 0.001);
  });
});
