import type { Box } from "./geometry";
import { historyReducer, initialHistory, type History, type HistoryAction } from "./history";

/** Minimal doc shape the reducer needs; the full ImageDoc carries more. */
export interface WorkspaceDoc {
  id: string;
}

export interface WorkspaceState<D extends WorkspaceDoc = WorkspaceDoc> {
  docs: D[];
  activeId: string | null;
  histories: Record<string, History>;
  /** 이미지별 자르기 영역(원본 픽셀). 없으면 전체. 원본·표시 좌표는 바뀌지 않는다. */
  crops: Record<string, Box>;
}

export type WorkspaceAction<D extends WorkspaceDoc = WorkspaceDoc> =
  | { type: "open"; doc: D }
  | { type: "close"; id: string }
  | { type: "activate"; id: string }
  | { type: "edit"; id: string; action: HistoryAction }
  | { type: "crop"; id: string; crop: Box | null };

export function emptyWorkspace<D extends WorkspaceDoc>(): WorkspaceState<D> {
  return { docs: [], activeId: null, histories: {}, crops: {} };
}

export function workspaceReducer<D extends WorkspaceDoc>(s: WorkspaceState<D>, a: WorkspaceAction<D>): WorkspaceState<D> {
  switch (a.type) {
    case "open":
      return {
        docs: [...s.docs, a.doc],
        activeId: a.doc.id,
        histories: { ...s.histories, [a.doc.id]: initialHistory() },
        crops: s.crops,
      };
    case "close": {
      const idx = s.docs.findIndex((d) => d.id === a.id);
      if (idx < 0) return s;
      const docs = s.docs.filter((d) => d.id !== a.id);
      const { [a.id]: _removed, ...histories } = s.histories;
      const { [a.id]: _crop, ...crops } = s.crops;
      void _removed;
      void _crop;
      const activeId =
        s.activeId === a.id ? (docs[Math.min(idx, docs.length - 1)]?.id ?? null) : s.activeId;
      return { docs, activeId, histories, crops };
    }
    case "activate":
      return s.docs.some((d) => d.id === a.id) ? { ...s, activeId: a.id } : s;
    case "edit": {
      const h = s.histories[a.id];
      if (!h) return s;
      const next = historyReducer(h, a.action);
      return next === h ? s : { ...s, histories: { ...s.histories, [a.id]: next } };
    }
    case "crop": {
      if (!s.docs.some((d) => d.id === a.id)) return s;
      const { [a.id]: _old, ...rest } = s.crops;
      void _old;
      return { ...s, crops: a.crop ? { ...rest, [a.id]: a.crop } : rest };
    }
  }
}
