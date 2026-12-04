import { describe, expect, it } from "vitest";
import { HISTORY_LIMIT, historyReducer, initialHistory, type History } from "./history";
import { createAnnotation, defaultStyleFor, type Annotation } from "./model";

const style = defaultStyleFor(1080);
const rect = (x = 10): Annotation => createAnnotation("rect", { x, y: 10, width: 50, height: 40 }, style, []);

function run(h: History, ...actions: Parameters<typeof historyReducer>[1][]): History {
  return actions.reduce(historyReducer, h);
}

describe("history reducer", () => {
  it("add -> undo -> redo", () => {
    const a = rect();
    const h1 = run(initialHistory(), { type: "add", annotation: a });
    expect(h1.present).toEqual([a]);
    const h2 = run(h1, { type: "undo" });
    expect(h2.present).toEqual([]);
    const h3 = run(h2, { type: "redo" });
    expect(h3.present).toEqual([a]);
  });

  it("a new edit after undo discards the redo stack", () => {
    const h = run(initialHistory(), { type: "add", annotation: rect(1) }, { type: "undo" }, { type: "add", annotation: rect(2) });
    expect(h.future).toHaveLength(0);
    expect(run(h, { type: "redo" })).toBe(h);
  });

  it("update patches only the target and cannot change the id", () => {
    const a = rect();
    const b = rect(99);
    const h = run(initialHistory(), { type: "add", annotation: a }, { type: "add", annotation: b }, {
      type: "update",
      id: a.id,
      patch: { text: "가격 정렬 오류", id: "hijack" } as Partial<Annotation>,
    });
    expect(h.present[0]).toMatchObject({ id: a.id, text: "가격 정렬 오류" });
    expect(h.present[1]).toBe(b);
  });

  it("no-op updates do not create undo steps", () => {
    const a = rect();
    const h1 = run(initialHistory(), { type: "add", annotation: a });
    const h2 = run(h1, { type: "update", id: a.id, patch: { x: a.x } });
    expect(h2).toBe(h1);
    expect(run(h1, { type: "update", id: "missing", patch: { x: 1 } })).toBe(h1);
  });

  it("typing in one field merges into a single undo step", () => {
    const a = rect();
    let h = run(initialHistory(), { type: "add", annotation: a });
    for (const text of ["가", "가격", "가격 오류"]) h = run(h, { type: "update", id: a.id, patch: { text }, mergeKey: "text" });
    expect(h.present[0].text).toBe("가격 오류");
    expect(h.past).toHaveLength(2); // [] and [a]
    expect(run(h, { type: "undo" }).present[0].text).toBe("");
  });

  it("merging stops after undo/redo or a different key", () => {
    const a = rect();
    let h = run(initialHistory(), { type: "add", annotation: a }, { type: "update", id: a.id, patch: { text: "x" }, mergeKey: "text" });
    h = run(h, { type: "update", id: a.id, patch: { x: 1 }, mergeKey: "geom-x" });
    expect(h.past).toHaveLength(3);
  });

  it("remove, clear and reorder are undoable", () => {
    const a = rect(1);
    const b = rect(2);
    const base = run(initialHistory(), { type: "add", annotation: a }, { type: "add", annotation: b });
    expect(run(base, { type: "remove", ids: [a.id] }).present).toEqual([b]);
    expect(run(base, { type: "remove", ids: [a.id] }, { type: "undo" }).present).toEqual([a, b]);
    expect(run(base, { type: "clear" }).present).toEqual([]);
    expect(run(base, { type: "clear" }, { type: "undo" }).present).toEqual([a, b]);
    expect(run(base, { type: "reorder", id: a.id, direction: "front" }).present).toEqual([b, a]);
    expect(run(base, { type: "reorder", id: b.id, direction: "back" }).present).toEqual([b, a]);
  });

  it("clear on empty and undo on empty are no-ops", () => {
    const h = initialHistory();
    expect(run(h, { type: "clear" })).toBe(h);
    expect(run(h, { type: "undo" })).toBe(h);
    expect(run(h, { type: "redo" })).toBe(h);
  });

  it("caps history length", () => {
    let h = initialHistory();
    for (let i = 0; i < HISTORY_LIMIT + 30; i++) h = run(h, { type: "add", annotation: rect(i) });
    expect(h.past.length).toBe(HISTORY_LIMIT);
    expect(h.present).toHaveLength(HISTORY_LIMIT + 30);
  });
});
