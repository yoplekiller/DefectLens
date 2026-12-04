import { createContext, useContext, useReducer, useState, type ReactNode } from "react";
import type { ImageDoc } from "../image-input/loadImage";
import { defaultStyleFor, type DrawStyle } from "./model";
import { emptyWorkspace, workspaceReducer, type WorkspaceAction, type WorkspaceState } from "./workspace";

interface Ctx {
  state: WorkspaceState<ImageDoc>;
  dispatch: (a: WorkspaceAction<ImageDoc>) => void;
  style: DrawStyle;
  setStyle: (s: DrawStyle) => void;
  ticket: string;
  setTicket: (t: string) => void;
  includeLegend: boolean;
  setIncludeLegend: (v: boolean) => void;
}

const WorkspaceCtx = createContext<Ctx | null>(null);

/** Lives above the router so opened images survive switching sidebar pages. */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(workspaceReducer<ImageDoc>, undefined, emptyWorkspace<ImageDoc>);
  const [style, setStyle] = useState<DrawStyle>(defaultStyleFor(1080));
  const [ticket, setTicket] = useState("");
  const [includeLegend, setIncludeLegend] = useState(true);
  return (
    <WorkspaceCtx.Provider value={{ state, dispatch, style, setStyle, ticket, setTicket, includeLegend, setIncludeLegend }}>
      {children}
    </WorkspaceCtx.Provider>
  );
}

export function useWorkspace(): Ctx {
  const ctx = useContext(WorkspaceCtx);
  if (!ctx) throw new Error("WorkspaceProvider missing");
  return ctx;
}
