import { describe, expect, it } from "vitest";
import { DIFF_COLOR, regionsToAnnotations } from "./toAnnotations";

const style = { color: "#ef4444", strokeWidth: 4, fontSize: 20 };

describe("regionsToAnnotations", () => {
  it("영역마다 diff 출처 박스, 확인 필요 문구", () => {
    const out = regionsToAnnotations([{ x: 10, y: 20, width: 30, height: 40 }, { x: 0, y: 0, width: 5, height: 5 }], style);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ kind: "rect", x: 10, y: 20, width: 30, height: 40, source: "diff", color: DIFF_COLOR });
    expect(out[0].text).toContain("확인 필요");
    expect(out[1].text).toContain("영역 2");
    expect(new Set(out.map((a) => a.id)).size).toBe(2);
  });

  it("여백(pad)을 주되 이미지 밖으로 나가지 않는다", () => {
    const [a] = regionsToAnnotations([{ x: 2, y: 95, width: 10, height: 5 }], style, 4, { width: 100, height: 100 });
    expect(a).toMatchObject({ x: 0, y: 91, width: 16, height: 9 });
  });
});
