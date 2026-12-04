import { describe, expect, it } from "vitest";
import { contrastText } from "./color";
import { createAnnotation, defaultStyleFor, nextNumber, numberBadgeSize } from "./model";
import { emptyWorkspace, workspaceReducer } from "./workspace";

const style = defaultStyleFor(1080);

describe("annotation factory", () => {
  it("numbers badges sequentially, continuing after the highest", () => {
    const a1 = createAnnotation("number", { x: 100, y: 100 }, style, []);
    const a2 = createAnnotation("number", { x: 200, y: 200 }, style, [a1]);
    expect([a1.number, a2.number]).toEqual([1, 2]);
    expect(nextNumber([{ ...a1, number: 7 }, a2])).toBe(8);
  });

  it("centers a number badge on the click point", () => {
    const a = createAnnotation("number", { x: 100, y: 100 }, style, []);
    const s = numberBadgeSize(style.fontSize);
    expect(a.width).toBe(s);
    expect(a.x + a.width / 2).toBe(100);
    expect(a.y + a.height / 2).toBe(100);
  });

  it("gives every annotation a unique id and manual source", () => {
    const ids = new Set(Array.from({ length: 50 }, () => createAnnotation("rect", { x: 0, y: 0 }, style, []).id));
    expect(ids.size).toBe(50);
    expect(createAnnotation("arrow", { x: 0, y: 0 }, style, []).source).toBe("manual");
  });

  it("mask defaults to opaque black", () => {
    expect(createAnnotation("mask", { x: 0, y: 0 }, style, []).color).toBe("#000000");
  });

  it("scales default stroke/font to image width", () => {
    expect(defaultStyleFor(400).strokeWidth).toBe(3);
    expect(defaultStyleFor(1440).strokeWidth).toBe(6);
    expect(defaultStyleFor(1440).fontSize).toBe(48);
  });
});

describe("contrastText", () => {
  it("picks dark text on light colors and white on dark", () => {
    expect(contrastText("#ffffff")).toBe("#111827");
    expect(contrastText("#facc15")).toBe("#111827");
    expect(contrastText("#ef4444")).toBe("#ffffff");
    expect(contrastText("#111827")).toBe("#ffffff");
    expect(contrastText("not-a-color")).toBe("#ffffff");
  });
});

describe("workspace reducer", () => {
  it("keeps separate undo history per image", () => {
    let s = emptyWorkspace<{ id: string }>();
    s = workspaceReducer(s, { type: "open", doc: { id: "a" } });
    s = workspaceReducer(s, { type: "open", doc: { id: "b" } });
    expect(s.activeId).toBe("b");
    const ann = createAnnotation("rect", { x: 1, y: 1, width: 5, height: 5 }, style, []);
    s = workspaceReducer(s, { type: "edit", id: "a", action: { type: "add", annotation: ann } });
    expect(s.histories.a.present).toHaveLength(1);
    expect(s.histories.b.present).toHaveLength(0);
  });

  it("closing the active image activates a neighbour", () => {
    let s = emptyWorkspace<{ id: string }>();
    for (const id of ["a", "b", "c"]) s = workspaceReducer(s, { type: "open", doc: { id } });
    s = workspaceReducer(s, { type: "activate", id: "b" });
    s = workspaceReducer(s, { type: "close", id: "b" });
    expect(s.docs.map((d) => d.id)).toEqual(["a", "c"]);
    expect(s.activeId).toBe("c");
    expect(s.histories.b).toBeUndefined();
    s = workspaceReducer(s, { type: "close", id: "c" });
    s = workspaceReducer(s, { type: "close", id: "a" });
    expect(s.activeId).toBeNull();
  });

  it("ignores unknown ids", () => {
    const s = workspaceReducer(emptyWorkspace<{ id: string }>(), { type: "open", doc: { id: "a" } });
    expect(workspaceReducer(s, { type: "activate", id: "zzz" })).toBe(s);
    expect(workspaceReducer(s, { type: "close", id: "zzz" })).toBe(s);
    expect(workspaceReducer(s, { type: "edit", id: "zzz", action: { type: "undo" } })).toBe(s);
  });
});
