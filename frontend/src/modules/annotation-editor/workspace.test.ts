import { describe, expect, it } from "vitest";
import { emptyWorkspace, workspaceReducer, type WorkspaceAction, type WorkspaceState } from "./workspace";

const run = (...actions: WorkspaceAction[]) => actions.reduce<WorkspaceState>((s, a) => workspaceReducer(s, a), emptyWorkspace());
const C = { x: 10, y: 20, width: 100, height: 50 };

describe("workspace crop", () => {
  it("이미지별로 따로 보관하고 null이면 해제", () => {
    const s = run({ type: "open", doc: { id: "a" } }, { type: "open", doc: { id: "b" } }, { type: "crop", id: "a", crop: C });
    expect(s.crops).toEqual({ a: C });
    expect(workspaceReducer(s, { type: "crop", id: "a", crop: null }).crops).toEqual({});
  });

  it("닫으면 그 이미지의 자르기도 사라진다", () => {
    const s = run({ type: "open", doc: { id: "a" } }, { type: "crop", id: "a", crop: C }, { type: "close", id: "a" });
    expect(s.crops).toEqual({});
  });

  it("없는 이미지에는 적용하지 않는다", () => {
    expect(run({ type: "crop", id: "zz", crop: C }).crops).toEqual({});
  });

  it("자르기는 표시 기록(Undo)과 별개 — 표시 목록을 바꾸지 않는다", () => {
    const s = run({ type: "open", doc: { id: "a" } }, { type: "crop", id: "a", crop: C });
    expect(s.histories.a.past).toEqual([]);
  });
});
