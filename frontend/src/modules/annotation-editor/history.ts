import type { Annotation } from "./model";

/** Undo/redo over the annotation list. The image itself is never part of history (it never changes). */
export interface History {
  past: Annotation[][];
  present: Annotation[];
  future: Annotation[][];
  /** Consecutive updates with the same key (e.g. typing in one text field) merge into one undo step. */
  lastKey: string | null;
}

export const HISTORY_LIMIT = 100;

export type HistoryAction =
  | { type: "add"; annotation: Annotation }
  | { type: "update"; id: string; patch: Partial<Annotation>; mergeKey?: string }
  | { type: "remove"; ids: string[] }
  | { type: "clear" }
  | { type: "reorder"; id: string; direction: "front" | "back" }
  | { type: "undo" }
  | { type: "redo" };

export function initialHistory(present: Annotation[] = []): History {
  return { past: [], present, future: [], lastKey: null };
}

function commit(h: History, next: Annotation[], key: string | null = null): History {
  if (next === h.present) return h;
  if (key !== null && key === h.lastKey) {
    // merge into the current step: keep past as-is
    return { ...h, present: next, future: [], lastKey: key };
  }
  const past = [...h.past, h.present];
  if (past.length > HISTORY_LIMIT) past.shift();
  return { past, present: next, future: [], lastKey: key };
}

export function historyReducer(h: History, action: HistoryAction): History {
  switch (action.type) {
    case "add":
      return commit(h, [...h.present, action.annotation]);
    case "update": {
      let changed = false;
      const next = h.present.map((a) => {
        if (a.id !== action.id) return a;
        const merged = { ...a, ...action.patch, id: a.id };
        changed = (Object.keys(action.patch) as (keyof Annotation)[]).some((k) => a[k] !== merged[k]);
        return merged;
      });
      if (!changed) return h;
      return commit(h, next, action.mergeKey ? `${action.id}:${action.mergeKey}` : null);
    }
    case "remove": {
      const ids = new Set(action.ids);
      const next = h.present.filter((a) => !ids.has(a.id));
      return next.length === h.present.length ? h : commit(h, next);
    }
    case "clear":
      return h.present.length === 0 ? h : commit(h, []);
    case "reorder": {
      const item = h.present.find((a) => a.id === action.id);
      if (!item) return h;
      const rest = h.present.filter((a) => a.id !== action.id);
      return commit(h, action.direction === "front" ? [...rest, item] : [item, ...rest]);
    }
    case "undo": {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      return { past: h.past.slice(0, -1), present: previous, future: [h.present, ...h.future], lastKey: null };
    }
    case "redo": {
      if (h.future.length === 0) return h;
      const [next, ...future] = h.future;
      return { past: [...h.past, h.present], present: next, future, lastKey: null };
    }
  }
}
