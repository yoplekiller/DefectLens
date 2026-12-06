import { useRef } from "react";
import { Button } from "../../components/ui";
import type { ImageDoc } from "../image-input/loadImage";

type SlotKind = "ref" | "capture";

const SLOT_TEXT: Record<SlotKind, { title: string; hint: string; empty: string }> = {
  ref: { title: "① 기준 시안", hint: "피그마에서 내보낸 PNG 등 · 결과는 여기에 표시하지 않음", empty: "기준 시안을 여세요" },
  capture: { title: "② 확인할 캡쳐", hint: "실제 앱 화면 · 결과 박스가 여기에 표시됨", empty: "확인할 캡쳐를 여세요" },
};

/**
 * 시안 비교용 두 칸. 칸마다 파일을 바로 열거나(편집기의 열린 이미지 목록에도 추가됨), 이미 열린 이미지 중에서 고른다.
 * 한 이미지를 두 칸에 동시에 넣을 수 없도록 각 칸의 목록에서 다른 칸의 이미지는 뺀다.
 */
export function DesignSlots({
  docs,
  refDoc,
  captureDoc,
  onPick,
  onOpenFile,
}: {
  docs: ImageDoc[];
  refDoc: ImageDoc | null;
  captureDoc: ImageDoc | null;
  onPick: (slot: SlotKind, id: string) => void;
  onOpenFile: (slot: SlotKind, file: File) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-testid="ai-design-slots">
      <Slot kind="ref" doc={refDoc} other={captureDoc} docs={docs} onPick={onPick} onOpenFile={onOpenFile} />
      <Slot kind="capture" doc={captureDoc} other={refDoc} docs={docs} onPick={onPick} onOpenFile={onOpenFile} />
    </div>
  );
}

function Slot({
  kind,
  doc,
  other,
  docs,
  onPick,
  onOpenFile,
}: {
  kind: SlotKind;
  doc: ImageDoc | null;
  other: ImageDoc | null;
  docs: ImageDoc[];
  onPick: (slot: SlotKind, id: string) => void;
  onOpenFile: (slot: SlotKind, file: File) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const text = SLOT_TEXT[kind];
  const options = docs.filter((d) => d.id !== other?.id);
  const selectId = kind === "ref" ? "ai-design-ref" : "ai-design-capture";
  return (
    <div className="space-y-2 rounded-md border border-slate-200 p-3 dark:border-slate-700" data-testid={`ai-slot-${kind}`}>
      <div>
        <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{text.title}</p>
        <p className="text-xs text-slate-500">{text.hint}</p>
      </div>
      {doc ? (
        <img src={doc.url} alt={text.title} className="h-40 w-full rounded border border-slate-200 bg-slate-50 object-contain dark:border-slate-700 dark:bg-slate-900" data-testid={`ai-slot-${kind}-preview`} />
      ) : (
        <div
          className="flex h-40 items-center justify-center rounded border border-dashed border-slate-300 text-sm text-slate-500 dark:border-slate-700"
          data-testid={kind === "ref" ? "ai-design-need-ref" : "ai-design-need-capture"}
        >
          {text.empty}
        </div>
      )}
      <div className="flex gap-2">
        {options.length > 0 && (
          <select
            data-testid={selectId}
            aria-label={`${text.title} 선택`}
            className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
            value={doc?.id ?? ""}
            onChange={(e) => onPick(kind, e.target.value)}
          >
            {!doc && <option value="">선택 안 함</option>}
            {options.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name || "붙여넣은 이미지"} ({d.width}×{d.height})
              </option>
            ))}
          </select>
        )}
        <Button data-testid={`ai-slot-${kind}-open`} onClick={() => fileRef.current?.click()}>
          파일 열기
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          data-testid={`ai-slot-${kind}-file`}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onOpenFile(kind, f);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
