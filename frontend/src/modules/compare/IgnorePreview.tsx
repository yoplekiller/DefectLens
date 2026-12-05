import { useRef, useState, type PointerEvent } from "react";
import type { Box, Point } from "../annotation-editor/geometry";
import type { ImageDoc } from "../image-input/loadImage";
import { dragToIgnoreBox } from "./ignore";
import { DIFF_COLOR } from "./toAnnotations";

const MAX_W = 320;
const MAX_H = 520;

/**
 * 결함 화면 미리보기. 드래그로 무시 영역(광고·시간·데이터처럼 원래 바뀌는 곳)을 추가한다.
 * 좌표는 원본 픽셀로 저장한다. 원본 이미지는 표시만 하고 건드리지 않는다.
 */
export function IgnorePreview({
  doc,
  statusBar,
  ignores,
  found,
  onAdd,
  onRemove,
}: {
  doc: ImageDoc;
  statusBar: Box | null;
  ignores: Box[];
  found: Box[];
  onAdd: (b: Box) => void;
  onRemove: (index: number) => void;
}) {
  const scale = Math.min(MAX_W / doc.width, MAX_H / doc.height, 1);
  const w = Math.round(doc.width * scale);
  const h = Math.round(doc.height * scale);
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ a: Point; b: Point } | null>(null);

  const local = (e: PointerEvent): Point => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const style = (b: Box) => ({ left: b.x * scale, top: b.y * scale, width: b.width * scale, height: b.height * scale });

  return (
    <div className="space-y-2">
      <div
        ref={ref}
        data-testid="compare-preview"
        className="relative cursor-crosshair touch-none select-none border border-slate-300 dark:border-slate-700"
        style={{ width: w, height: h }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = local(e);
          setDrag({ a: p, b: p });
        }}
        onPointerMove={(e) => drag && setDrag({ ...drag, b: local(e) })}
        onPointerUp={() => {
          if (drag) {
            const box = dragToIgnoreBox(drag.a, drag.b, scale, doc.width, doc.height);
            if (box) onAdd(box);
          }
          setDrag(null);
        }}
      >
        <img src={doc.url} alt="결함 화면 미리보기" width={w} height={h} draggable={false} className="pointer-events-none block" />
        {statusBar && <div className="pointer-events-none absolute bg-slate-500/40" style={style(statusBar)} title="상태바(무시)" />}
        {ignores.map((b, i) => (
          <div key={i} data-testid="compare-ignore-region" className="absolute border border-dashed border-slate-700 bg-slate-500/40" style={style(b)}>
            <button
              type="button"
              aria-label={`무시 영역 ${i + 1} 삭제`}
              data-testid="compare-ignore-remove"
              className="absolute -right-2 -top-2 h-5 w-5 rounded-full bg-slate-800 text-xs leading-5 text-white"
              onClick={() => onRemove(i)}
            >
              ×
            </button>
          </div>
        ))}
        {found.map((b, i) => (
          <div key={`f${i}`} data-testid="compare-found-region" className="pointer-events-none absolute border-2" style={{ ...style(b), borderColor: DIFF_COLOR }} />
        ))}
        {drag && (
          <div
            className="pointer-events-none absolute border border-dashed border-slate-900 bg-slate-400/30"
            style={{
              left: Math.min(drag.a.x, drag.b.x),
              top: Math.min(drag.a.y, drag.b.y),
              width: Math.abs(drag.b.x - drag.a.x),
              height: Math.abs(drag.b.y - drag.a.y),
            }}
          />
        )}
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        미리보기에서 드래그하면 그 영역을 비교에서 뺍니다(광고·시간·데이터처럼 원래 바뀌는 곳). 회색 = 무시, 보라 = 찾은 차이.
      </p>
    </div>
  );
}
