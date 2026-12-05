/**
 * 정상 화면(a)과 결함 화면(b)의 달라진 영역을 찾는다. AI·네트워크 없음, 순수 함수.
 *
 * 1. 픽셀마다 RGB 최대 차이 > threshold 이면 '변경' (alpha 무시, ignore 영역 제외)
 * 2. cell×cell 격자로 묶어, 변경 픽셀이 minCellRatio 이상인 칸만 활성 (압축 노이즈·흩어진 점 제거)
 * 3. 가까운 활성 칸(mergeGap칸 이내)을 한 덩어리로 묶고, 덩어리 안의 실제 변경 픽셀 범위로 박스를 만든다
 * 크기가 다르면 늘리거나 줄여서 추측하지 않고 오류를 낸다.
 */
import type { Box } from "../annotation-editor/geometry";

export interface PixelImage {
  width: number;
  height: number;
  /** RGBA */
  data: Uint8ClampedArray | Uint8Array;
}

export interface DiffOptions {
  /** 0~255, 기본 40 */
  threshold?: number;
  ignore?: Box[];
  /** 격자 칸 크기(px). 기본: 짧은 변/100, 최소 4 */
  cell?: number;
  /** 칸 안의 변경 픽셀 비율 하한. 기본 0.1 */
  minCellRatio?: number;
  /** 이 칸 수 이내로 떨어진 변화는 하나로 묶음. 기본 1 */
  mergeGap?: number;
  /** 이보다 작은 박스는 버림(px²). 기본 cell²×2 */
  minAreaPx?: number;
  /** 기본 20 */
  maxRegions?: number;
}

export interface DiffResult {
  regions: Box[];
  totalRegions: number;
  truncated: boolean;
  /** 비교한 픽셀 중 변경 비율 */
  changedRatio: number;
}

export class SizeMismatchError extends Error {}

/** 상단 상태바(시간·배터리·알림) 띠: 높이의 4%. */
export function statusBarRegion(width: number, height: number): Box {
  return { x: 0, y: 0, width, height: Math.round(height * 0.04) };
}

export function findDiffRegions(a: PixelImage, b: PixelImage, opts: DiffOptions = {}): DiffResult {
  if (a.width !== b.width || a.height !== b.height) {
    throw new SizeMismatchError(`이미지 크기가 다릅니다 (${a.width}×${a.height} vs ${b.width}×${b.height}). 같은 기기·같은 해상도로 찍은 화면끼리 비교하세요.`);
  }
  const { width: w, height: h } = a;
  const threshold = opts.threshold ?? 40;
  const cell = Math.max(1, Math.round(opts.cell ?? Math.max(4, Math.round(Math.min(w, h) / 100))));
  const minCellRatio = opts.minCellRatio ?? 0.1;
  const gap = Math.max(0, Math.round(opts.mergeGap ?? 1));
  const minArea = opts.minAreaPx ?? cell * cell * 2;
  const maxRegions = opts.maxRegions ?? 20;
  const ignore = opts.ignore ?? [];

  const gw = Math.ceil(w / cell);
  const gh = Math.ceil(h / cell);
  const count = new Uint32Array(gw * gh);
  const total = new Uint32Array(gw * gh);
  const minX = new Int32Array(gw * gh).fill(w);
  const minY = new Int32Array(gw * gh).fill(h);
  const maxX = new Int32Array(gw * gh).fill(-1);
  const maxY = new Int32Array(gw * gh).fill(-1);

  const ignoredRow = (y: number) => ignore.filter((r) => y >= r.y && y < r.y + r.height);
  let changed = 0;
  let considered = 0;
  const A = a.data;
  const B = b.data;
  for (let y = 0; y < h; y++) {
    const rowIgnore = ignore.length ? ignoredRow(y) : [];
    const gy = (y / cell) | 0;
    for (let x = 0; x < w; x++) {
      if (rowIgnore.length && rowIgnore.some((r) => x >= r.x && x < r.x + r.width)) continue;
      const g = gy * gw + ((x / cell) | 0);
      total[g]++;
      considered++;
      const i = (y * w + x) * 4;
      const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2]));
      if (d <= threshold) continue;
      changed++;
      count[g]++;
      if (x < minX[g]) minX[g] = x;
      if (x > maxX[g]) maxX[g] = x;
      if (y < minY[g]) minY[g] = y;
      if (y > maxY[g]) maxY[g] = y;
    }
  }

  const active = new Uint8Array(gw * gh);
  for (let g = 0; g < active.length; g++) active[g] = total[g] > 0 && count[g] >= Math.max(1, minCellRatio * total[g]) ? 1 : 0;

  // 가까운 활성 칸 묶기 (반경 gap+1 칸 이내를 이웃으로)
  const seen = new Uint8Array(gw * gh);
  const radius = gap + 1;
  const boxes: Box[] = [];
  const stack: number[] = [];
  for (let start = 0; start < active.length; start++) {
    if (!active[start] || seen[start]) continue;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const g = stack.pop()!;
      x0 = Math.min(x0, minX[g]);
      y0 = Math.min(y0, minY[g]);
      x1 = Math.max(x1, maxX[g]);
      y1 = Math.max(y1, maxY[g]);
      const cx = g % gw;
      const cy = (g / gw) | 0;
      for (let ny = Math.max(0, cy - radius); ny <= Math.min(gh - 1, cy + radius); ny++) {
        for (let nx = Math.max(0, cx - radius); nx <= Math.min(gw - 1, cx + radius); nx++) {
          const n = ny * gw + nx;
          if (active[n] && !seen[n]) {
            seen[n] = 1;
            stack.push(n);
          }
        }
      }
    }
    const box = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
    if (box.width * box.height >= minArea) boxes.push(box);
  }

  boxes.sort((p, q) => q.width * q.height - p.width * p.height);
  return {
    regions: boxes.slice(0, maxRegions),
    totalRegions: boxes.length,
    truncated: boxes.length > maxRegions,
    changedRatio: considered ? changed / considered : 0,
  };
}
