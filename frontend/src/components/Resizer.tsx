import { useCallback, useState } from "react";

/** Width state persisted per panel + a vertical drag handle. */
export function usePanelWidth(key: string, initial: number, min: number, max: number) {
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(`defectlens.panel.${key}`));
    return saved >= min && saved <= max ? saved : initial;
  });
  const set = useCallback(
    (w: number) => {
      const v = Math.min(max, Math.max(min, Math.round(w)));
      setWidth(v);
      localStorage.setItem(`defectlens.panel.${key}`, String(v));
    },
    [key, min, max],
  );
  return [width, set] as const;
}

export function Resizer({ onDrag, side, label }: { onDrag: (dx: number) => void; side: "left" | "right"; label: string }) {
  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    let last = e.clientX;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - last;
      last = ev.clientX;
      onDrag(side === "left" ? dx : -dx);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      onPointerDown={onPointerDown}
      className="w-1 shrink-0 cursor-col-resize bg-slate-200 hover:bg-blue-400 dark:bg-slate-800 dark:hover:bg-blue-500"
    />
  );
}
