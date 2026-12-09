import { describe, expect, it } from "vitest";
import { borderBox, CLOSE_MARGIN, correlation, grayGrid, mergeSpecPages, nameSimilarity, normalizeName, rankScreens, recommendSection, splitSections, type Rgba } from "./match";

const SPEC = [
  "# 오늘뭐입지 기획서",
  "개요",
  "## 4.1 메인 화면",
  "- 현재 기온 표시",
  "### 4.1.1 날씨 카드",
  "- 체감온도",
  "## 4.2 추천 결과 화면",
  "- 코디 3개",
  "# 부록",
].join("\n");

describe("splitSections", () => {
  it("제목 단위로 나누고 하위 제목은 상위 부분에 포함한다", () => {
    const s = splitSections(SPEC);
    expect(s.map((x) => [x.level, x.title])).toEqual([
      [1, "오늘뭐입지 기획서"],
      [2, "4.1 메인 화면"],
      [3, "4.1.1 날씨 카드"],
      [2, "4.2 추천 결과 화면"],
      [1, "부록"],
    ]);
    expect(s[1].text).toContain("체감온도"); // 4.1 아래 4.1.1까지
    expect(s[1].text).not.toContain("코디");
    expect(s[0].text).toContain("코디"); // 최상위는 다음 # 전까지 전부
  });
  it("제목이 없으면 빈 목록", () => {
    expect(splitSections("그냥 본문\n둘째 줄")).toEqual([]);
  });
});

describe("mergeSpecPages (기획서 여러 개)", () => {
  it("1페이지면 예전과 같다", () => {
    const m = mergeSpecPages([{ title: "A", text: SPEC }]);
    expect(m).toEqual({ title: "A", text: SPEC, sections: splitSections(SPEC) });
  });
  it("여러 페이지면 페이지 전체 부분을 두고 그 아래 제목을 한 단계 내리며, 하위 부분에도 페이지 제목을 붙인다", () => {
    const m = mergeSpecPages([
      { title: "SPEC-01 입력", text: "## 1. 개요\n입력 화면" },
      { title: "SPEC-02 옷차림", text: "## 1. 개요\n옷\n## 4. 규칙\n- 영하면 패딩" },
    ]);
    expect(m.title).toBe("SPEC-01 입력, SPEC-02 옷차림");
    expect(m.sections.map((s) => [s.level, s.title])).toEqual([
      [1, "SPEC-01 입력"],
      [3, "1. 개요"],
      [1, "SPEC-02 옷차림"],
      [3, "1. 개요"],
      [3, "4. 규칙"],
    ]);
    expect(m.sections[4].text).toBe("# SPEC-02 옷차림\n## 4. 규칙\n- 영하면 패딩");
    expect(m.text).toContain("# SPEC-01 입력\n## 1. 개요");
    expect(m.text).toContain("- 영하면 패딩");
    expect(m.sections[2].text).toBe("# SPEC-02 옷차림\n## 1. 개요\n옷\n## 4. 규칙\n- 영하면 패딩");
  });
});

describe("이름 비교", () => {
  it("번호·기호·공백을 뺀다", () => {
    expect(normalizeName("① 메인 화면")).toBe("메인화면");
    expect(normalizeName("4.1. 메인-화면")).toBe("메인화면");
  });
  it("같은 이름은 1, 무관한 이름은 낮다", () => {
    expect(nameSimilarity("① 메인 화면", "4.1 메인 화면")).toBe(1);
    expect(nameSimilarity("메인", "추천 결과")).toBeLessThan(0.3);
  });
  it("화면 이름과 가장 비슷한 기획서 부분을 고르고, 애매하면 고르지 않는다", () => {
    const s = splitSections(SPEC);
    expect(recommendSection("② 추천 결과", s)?.index).toBe(3);
    expect(recommendSection("메인", s)?.index).toBe(1);
    expect(recommendSection("설정", s)).toBeNull();
  });
});

/** 위쪽 rows 비율 만큼 어두운 띠가 있는 합성 화면 */
function screen(w: number, h: number, bands: [number, number][]): Rgba {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (const [a, b] of bands)
    for (let y = Math.floor(a * h); y < Math.floor(b * h); y++)
      for (let x = 0; x < w; x++) data.fill(30, (y * w + x) * 4, (y * w + x) * 4 + 3);
  return { width: w, height: h, data };
}

describe("화면 모양 비교", () => {
  it("단색 이미지는 상관 0 (나누기 0 없음)", () => {
    const flat = screen(20, 40, []);
    expect(correlation(grayGrid(flat, 2), grayGrid(flat, 2))).toBe(0);
  });
  it("크기가 달라도 배치가 같은 화면을 1위로 추천한다", () => {
    const capture = screen(90, 180, [[0, 0.1], [0.5, 0.6]]);
    const ranked = rankScreens(capture, [
      { id: "other", img: screen(36, 72, [[0.3, 0.4], [0.8, 0.95]]) },
      { id: "same", img: screen(36, 72, [[0, 0.1], [0.5, 0.6]]) },
    ]);
    expect(ranked[0].id).toBe("same");
    expect(ranked[0].score - ranked[1].score).toBeGreaterThan(CLOSE_MARGIN);
  });
  it("스크롤이 긴 시안은 캡쳐 비율만큼 위쪽만 비교한다", () => {
    const capture = screen(40, 80, [[0, 0.2]]);
    const longDesign = screen(40, 240, [[0, 0.2 / 3], [0.7, 0.9]]); // 위 1/3 구간이 캡쳐와 같음
    const [top] = rankScreens(capture, [{ id: "long", img: longDesign }]);
    expect(top.score).toBeGreaterThan(0.9);
  });
  it("가로로 납작한 시안(메모 상자 등)은 세로 사진과 비교하지 않고 맨 뒤로 보낸다 (12-09 실제 파일)", () => {
    const capture = screen(36, 80, [[0, 0.1]]);
    const memo = screen(290, 86, [[0, 1]]); // 위 30%만 비교하면 우연히 닮을 수 있는 가로 상자
    const phone = screen(36, 80, [[0.6, 0.7]]);
    const ranked = rankScreens(capture, [{ id: "memo", img: memo }, { id: "phone", img: phone }]);
    expect(ranked.map((r) => r.id)).toEqual(["phone", "memo"]);
    expect(ranked[1].shapeMismatch).toBe(true);
  });
});

/** 사방에 m픽셀 흰 여백을 붙인다(피그마 내보내기처럼 여백 붙은 사진) */
function pad(img: Rgba, m: number): Rgba {
  const w = img.width + 2 * m, h = img.height + 2 * m;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < img.height; y++)
    data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y + m) * w + m) * 4);
  return { width: w, height: h, data };
}

function crop(img: Rgba, b: { x: number; y: number; w: number; h: number }): Rgba {
  const data = new Uint8ClampedArray(b.w * b.h * 4);
  for (let y = 0; y < b.h; y++) data.set(img.data.subarray(((b.y + y) * img.width + b.x) * 4, ((b.y + y) * img.width + b.x + b.w) * 4), y * b.w * 4);
  return { width: b.w, height: b.h, data };
}

/** 회색 바탕(앱 배경) + 어두운 띠 */
function grayScreen(w: number, h: number, bands: [number, number][]): Rgba {
  const img = screen(w, h, bands);
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i] === 255) img.data.fill(235, i, i + 3);
  return img;
}

describe("사진 바깥 단색 여백 (12-09: 여백 붙은 ⑥ 원본이 ⑤로 추천됨)", () => {
  it("borderBox는 흰 여백 안쪽 범위를 돌려주고, 단색이면 null", () => {
    expect(borderBox(pad(grayScreen(40, 80, [[0.2, 0.3]]), 6))).toEqual({ x: 6, y: 6, w: 40, h: 80 });
    expect(borderBox(screen(20, 40, []))).toBeNull();
  });
  it("여백 붙은 사진은 여백을 뺀 쪽 점수로 같은 화면을 1위로 올린다", () => {
    const design = grayScreen(40, 80, [[0.05, 0.1], [0.4, 0.5], [0.8, 0.85]]);
    const decoy = grayScreen(40, 80, [[0.1, 0.15], [0.45, 0.55], [0.9, 0.95]]);
    const capture = pad(design, 12);
    const screens = [{ id: "decoy", img: decoy }, { id: "same", img: design }];
    const plain = rankScreens(capture, screens);
    const box = borderBox(capture)!;
    const both = rankScreens(capture, screens, crop(capture, box));
    expect(both[0].id).toBe("same");
    expect(both[0].score).toBeGreaterThan(0.99);
    expect(both.find((r) => r.id === "same")!.score).toBeGreaterThanOrEqual(plain.find((r) => r.id === "same")!.score);
  });
  it("여백 뺀 쪽이 더 낮으면 원본 점수를 그대로 쓴다 (실제 기기 캡쳐: 앱 안쪽 여백까지 잘리는 경우)", () => {
    const design = grayScreen(40, 80, [[0.05, 0.1], [0.4, 0.5]]);
    const badTrim = grayScreen(30, 40, [[0.6, 0.9]]);
    const a = rankScreens(design, [{ id: "d", img: design }]);
    const b = rankScreens(design, [{ id: "d", img: design }], badTrim);
    expect(b[0].score).toBe(a[0].score);
  });
});
