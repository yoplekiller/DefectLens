import { describe, expect, it } from "vitest";
import { frameName, isVideoFile, planQuick } from "./plan";

const base = { hasDesign: false, hasCapture: true, specText: "", maxSpecChars: 100 };

describe("planQuick", () => {
  it("캡쳐가 없으면 보내지 않는다", () => {
    const p = planQuick({ ...base, hasCapture: false, hasDesign: true });
    expect(p).toEqual({ ok: false, reason: expect.stringContaining("③ 캡쳐") });
  });

  it("시안도 기획서도 없으면 보내지 않는다 (공백만 있는 기획서도 없음으로 본다)", () => {
    expect(planQuick({ ...base, specText: "  \n " }).ok).toBe(false);
  });

  it("시안만 → design", () => {
    expect(planQuick({ ...base, hasDesign: true })).toEqual({ ok: true, mode: "design", spec: "", label: "시안과 비교" });
  });

  it("시안 + 기획서 → design에 기획서 함께 (앞뒤 공백 제거)", () => {
    expect(planQuick({ ...base, hasDesign: true, specText: "  버튼: 추천 받기 \n" })).toEqual({
      ok: true,
      mode: "design",
      spec: "버튼: 추천 받기",
      label: "시안 + 기획서와 비교",
    });
  });

  it("기획서만 → spec", () => {
    expect(planQuick({ ...base, specText: "제목: 오늘 언제 나가세요?" })).toMatchObject({ ok: true, mode: "spec" });
  });

  it("아직 안 가져온 링크만 있어도 기준으로 본다", () => {
    expect(planQuick({ ...base, specLink: true })).toMatchObject({ ok: true, mode: "spec", label: "기획서와 비교" });
    expect(planQuick({ ...base, designLink: true, specLink: true })).toMatchObject({ ok: true, mode: "design", label: "시안 + 기획서와 비교" });
    expect(planQuick({ ...base, hasCapture: false, designLink: true }).ok).toBe(false);
  });

  it("기획서 길이: 최대와 같으면 통과, 1자 넘으면 거부", () => {
    expect(planQuick({ ...base, specText: "가".repeat(100) }).ok).toBe(true);
    const p = planQuick({ ...base, specText: "가".repeat(101) });
    expect(p).toEqual({ ok: false, reason: expect.stringContaining("101자 / 최대 100자") });
  });
});

describe("isVideoFile / frameName", () => {
  it("MIME 또는 확장자로 영상 판별", () => {
    expect(isVideoFile({ type: "video/mp4", name: "a" })).toBe(true);
    expect(isVideoFile({ type: "", name: "rec.MOV" })).toBe(true);
    expect(isVideoFile({ type: "image/png", name: "a.png" })).toBe(false);
  });
  it("장면 이름", () => {
    expect(frameName("screen-rec.mp4", 3.25)).toBe("screen-rec-3.3s.png");
    expect(frameName(".mp4", 0)).toBe("video-0.0s.png");
  });
});
