/**
 * 간단 분석: 입력 3칸(시안·기획서·캡쳐) 조합 → 어떤 방식으로 보낼지 결정. 순수 함수.
 * - 시안 있음 → design (기획서가 있으면 함께)
 * - 시안 없음 + 기획서 있음 → spec
 * - 캡쳐 없음 / 비교 기준(시안·기획서) 없음 / 기획서 너무 김 → 보내지 않음(이유를 그대로 보여줌)
 */
export type QuickPlan =
  | { ok: true; mode: "design" | "spec"; spec: string; label: string }
  | { ok: false; reason: string };

/**
 * designLink/specLink = 아직 안 가져온 링크가 있음(분석하기를 누르면 가져옴). 링크만 있어도 '있음'으로 본다.
 * 길이 검사는 실제 본문이 있을 때만(링크 본문은 가져온 뒤 다시 검사).
 */
export function planQuick(input: {
  hasDesign: boolean;
  hasCapture: boolean;
  specText: string;
  maxSpecChars: number;
  designLink?: boolean;
  specLink?: boolean;
}): QuickPlan {
  const spec = input.specText.trim();
  const hasDesign = input.hasDesign || !!input.designLink;
  const hasSpec = !!spec || !!input.specLink;
  if (!input.hasCapture) return { ok: false, reason: "③ 캡쳐(사진 또는 영상 장면)를 넣으세요" };
  if (!hasDesign && !hasSpec) return { ok: false, reason: "비교할 기준이 없습니다: ① 시안이나 ② 기획서 중 하나 이상 넣으세요" };
  if (spec.length > input.maxSpecChars)
    return {
      ok: false,
      reason: `기획서가 너무 깁니다 (${spec.length.toLocaleString()}자 / 최대 ${input.maxSpecChars.toLocaleString()}자). 이 화면에 해당하는 부분만 남기세요`,
    };
  if (hasDesign) return { ok: true, mode: "design", spec, label: hasSpec ? "시안 + 기획서와 비교" : "시안과 비교" };
  return { ok: true, mode: "spec", spec, label: "기획서와 비교" };
}

/** 영상 파일인지(이미지가 아니면 영상 칸으로) */
export function isVideoFile(f: { type: string; name: string }): boolean {
  return f.type.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/i.test(f.name);
}

/** 영상 장면 이름: 원본 이름 + 초(소수 1자리) */
export function frameName(videoName: string, seconds: number): string {
  const base = videoName.replace(/\.[^.]+$/, "") || "video";
  return `${base}-${seconds.toFixed(1)}s.png`;
}
