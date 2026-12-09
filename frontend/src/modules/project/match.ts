/**
 * 프로젝트 분석의 "어느 화면·어느 기획서 부분과 비교할지" 추천. AI·네트워크 없음, 순수 함수.
 * 추천은 미리 골라 두는 것일 뿐이고, 사용자가 화면에서 바꿀 수 있다(틀린 추천을 숨기지 않게 점수도 보여줌).
 */

// ---------------------------------------------------------------- 기획서 → 부분(제목 단위)

export interface SpecSection {
  title: string;
  level: number;
  /** 제목 줄 + 하위 제목까지 포함한 본문 */
  text: string;
}

const HEADING = /^(#{1,6})\s+(.+?)\s*$/;

/** Confluence 변환 텍스트(제목 = "# ", "## " …)를 제목 단위로 나눈다. 각 부분은 다음 같은·상위 제목 전까지(하위 제목 포함). */
export function splitSections(text: string): SpecSection[] {
  const lines = text.split(/\r?\n/);
  const heads: { i: number; level: number; title: string }[] = [];
  lines.forEach((l, i) => {
    const m = HEADING.exec(l);
    if (m) heads.push({ i, level: m[1].length, title: m[2] });
  });
  return heads.map((h, k) => {
    const end = heads.slice(k + 1).find((n) => n.level <= h.level)?.i ?? lines.length;
    return { title: h.title, level: h.level, text: lines.slice(h.i, end).join("\n").trim() };
  });
}

export interface SpecPage {
  title: string;
  text: string;
}

/**
 * 기획서 여러 페이지를 하나로 합친다(12-09: 프로젝트에 기획서 링크 여러 개).
 * - 1페이지면 예전과 똑같다(본문 그대로, 부분 = 그 페이지의 제목들).
 * - 여러 페이지면 페이지마다 "페이지 전체" 부분(level 1)을 두고 그 아래 제목들을 한 단계씩 내린다.
 *   하위 부분만 보내도 어느 기획서인지 알도록 본문 앞에 "# 페이지 제목"을 붙인다.
 */
export function mergeSpecPages(pages: SpecPage[]): { title: string; text: string; sections: SpecSection[] } {
  if (pages.length === 1) return { title: pages[0].title, text: pages[0].text, sections: splitSections(pages[0].text) };
  const sections: SpecSection[] = [];
  const texts: string[] = [];
  for (const p of pages) {
    const whole = `# ${p.title}\n${p.text}`.trim();
    texts.push(whole);
    sections.push({ title: p.title, level: 1, text: whole });
    for (const s of splitSections(p.text)) sections.push({ title: s.title, level: s.level + 1, text: `# ${p.title}\n${s.text}` });
  }
  return { title: pages.map((p) => p.title).join(", "), text: texts.join("\n\n"), sections };
}

/** 비교용 이름: 번호(①, 4.1, 1.)·괄호·기호·공백을 뺀다 */
export function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[①-⑳⓫-⓴]/g, "") // ① ~ ⑳
    .replace(/^\s*\d+(\.\d+)*\.?\s*/, "")
    .replace(/[()[\]{}<>「」『』"'`·.,:;!?~\-_/\|#*+=]/g, "")
    .replace(/\s+/g, "");
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** 2-gram Dice 유사도 0~1. 한 글자 이름은 같을 때만 1 */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return 0;
  if (x.length < 2 || y.length < 2) return x === y ? 1 : 0;
  const bx = bigrams(x);
  const by = bigrams(y);
  let common = 0;
  for (const [g, n] of bx) common += Math.min(n, by.get(g) ?? 0);
  return (2 * common) / (x.length - 1 + (y.length - 1));
}

export const SECTION_MIN_SCORE = 0.3;

/**
 * 화면 이름과 가장 비슷한 기획서 부분. 점수가 SECTION_MIN_SCORE 미만이면 null(추측하지 않음).
 * 같은 점수면 더 깊은(구체적인) 제목, 그다음 먼저 나온 것.
 */
export function recommendSection(screenName: string, sections: SpecSection[]): { index: number; score: number } | null {
  let best: { index: number; score: number } | null = null;
  sections.forEach((s, index) => {
    const score = nameSimilarity(screenName, s.title);
    if (score < SECTION_MIN_SCORE) return;
    if (!best || score > best.score || (score === best.score && s.level > sections[best.index].level)) best = { index, score };
  });
  return best;
}

// ---------------------------------------------------------------- 캡쳐 → 피그마 화면(모양 비교)

export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

export const GRID_W = 16;
export const GRID_H = 32;

/**
 * 이미지의 위쪽 일부(가로세로 비율 aspect = 높이/폭)를 GRID_W×GRID_H 회색 격자로 줄인다(칸 평균).
 * 화면 길이가 달라도(스크롤 긴 시안 vs 한 화면 캡쳐) 위에서부터 같은 비율만 비교하기 위해.
 */
export function grayGrid(img: Rgba, aspect: number): Float32Array {
  const h = Math.min(img.height, Math.max(1, Math.round(img.width * aspect)));
  const out = new Float32Array(GRID_W * GRID_H);
  const cnt = new Float32Array(GRID_W * GRID_H);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(GRID_H - 1, Math.floor((y * GRID_H) / h));
    for (let x = 0; x < img.width; x++) {
      const gx = Math.min(GRID_W - 1, Math.floor((x * GRID_W) / img.width));
      const o = (y * img.width + x) * 4;
      out[gy * GRID_W + gx] += 0.299 * img.data[o] + 0.587 * img.data[o + 1] + 0.114 * img.data[o + 2];
      cnt[gy * GRID_W + gx] += 1;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = cnt[i] ? out[i] / cnt[i] : 0;
  return out;
}

/** 피어슨 상관계수(-1~1). 밝기·대비가 달라도 배치가 같으면 높다. 한쪽이 단색이면 0 */
export function correlation(a: Float32Array, b: Float32Array): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma;
    const db = b[i] - mb;
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  return va && vb ? cov / Math.sqrt(va * vb) : 0;
}

export interface ScreenScore {
  id: string;
  score: number;
  /** 사진과 가로세로 모양이 너무 달라 비교하지 않음(맨 뒤로) */
  shapeMismatch?: boolean;
}

/**
 * 시안이 사진보다 이만큼 이상 '납작'하면(높이/폭 비율이 사진의 0.6배 미만) 비교하지 않는다.
 * 2026-12-09 실제 파일: 가로로 긴 메모 상자(0.30)가 세로 휴대폰 사진(2.24)의 위 30%만 비교돼 98%로 1위가 됨 → 추가.
 * 스크롤이 긴 시안(사진보다 길쭉)은 위쪽만 비교하면 되므로 허용.
 */
export const MIN_ASPECT_RATIO = 0.6;

/** 두 화면이 비교하는 높이 비율: 짧은 쪽(높이/폭)에 맞춘다 */
export function commonAspect(a: Rgba, b: Rgba): number {
  return Math.min(a.height / a.width, b.height / b.width);
}

/** 테두리 색과 이만큼(채널 최대 차이, 0~255) 넘게 다르면 내용으로 본다 */
export const BORDER_TOL = 12;

/**
 * 사진 바깥의 단색 여백(왼쪽 위 모서리 색과 거의 같은 테두리)을 뺀 내용 범위. 잘라낼 게 없으면 null.
 * 2026-12-09: 피그마에서 내보낸 화면처럼 흰 여백·그림자가 붙은 사진은 시안(투명 여백을 잘라 비교)과 위치가 어긋나
 * 결함 없는 ⑥ 원본이 ⑤로 추천됨. 단 실제 기기 캡쳐는 앱 바탕색이 테두리라 앱 안쪽 여백까지 잘려 점수가 떨어짐
 * (실측 33%→11%) → 자른 것만 쓰지 않고 rankScreens가 원본·자른 것 중 높은 점수를 쓴다.
 */
export function borderBox(img: Rgba, tol = BORDER_TOL): { x: number; y: number; w: number; h: number } | null {
  const { width: w, height: h, data } = img;
  const r = data[0], g = data[1], b = data[2];
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (Math.max(Math.abs(data[o] - r), Math.abs(data[o + 1] - g), Math.abs(data[o + 2] - b)) > tol) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  if (x1 < 0) return null; // 단색
  const box = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  return box.w === w && box.h === h ? null : box;
}

function scoreAgainst(capture: Rgba, img: Rgba): number | null {
  if (img.height / img.width < (capture.height / capture.width) * MIN_ASPECT_RATIO) return null;
  const aspect = commonAspect(capture, img);
  return correlation(grayGrid(capture, aspect), grayGrid(img, aspect));
}

/**
 * 캡쳐와 모양이 비슷한 순서로 화면을 정렬한다.
 * trimmed(바깥 단색 여백을 뺀 캡쳐)를 주면 화면마다 원본·trimmed 중 높은 점수를 쓴다.
 */
export function rankScreens(capture: Rgba, screens: { id: string; img: Rgba }[], trimmed?: Rgba | null): ScreenScore[] {
  return screens
    .map(({ id, img }): ScreenScore => {
      const scores = [scoreAgainst(capture, img), trimmed ? scoreAgainst(trimmed, img) : null].filter((s): s is number => s !== null);
      return scores.length ? { id, score: Math.max(...scores) } : { id, score: -1, shapeMismatch: true };
    })
    .sort((x, y) => Number(!!x.shapeMismatch) - Number(!!y.shapeMismatch) || y.score - x.score);
}

/** 1위와 2위 점수 차가 이보다 작으면 "추천이 확실하지 않음"으로 보여준다 */
export const CLOSE_MARGIN = 0.05;
