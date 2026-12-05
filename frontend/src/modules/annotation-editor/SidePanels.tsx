import { t } from "../../i18n";
import { Button, SectionTitle, formatBytes } from "../../components/ui";
import type { ImageDoc } from "../image-input/loadImage";
import type { Box } from "./geometry";
import { KIND_LABEL, PALETTE, type Annotation } from "./model";

export function AnnotationList({
  annotations,
  selectedId,
  onSelect,
  onDelete,
}: {
  annotations: Annotation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <section>
      <SectionTitle>
        {t("label.annotations")} ({annotations.length})
      </SectionTitle>
      {annotations.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">도구를 골라 이미지 위에 드래그하세요.</p>
      ) : (
        <ul className="space-y-1" data-testid="annotation-list">
          {annotations.map((a) => (
            <li key={a.id}>
              <div
                className={`flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm ${
                  a.id === selectedId
                    ? "border-blue-500 bg-blue-50 dark:bg-blue-950"
                    : "border-transparent hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => onSelect(a.id)}
                  data-testid="annotation-item"
                  data-kind={a.kind}
                >
                  <span className="h-3 w-3 shrink-0 rounded-sm border border-slate-400" style={{ background: a.color }} />
                  <span className="shrink-0 font-medium">
                    {KIND_LABEL[a.kind]}
                    {a.kind === "number" ? ` ${a.number}` : ""}
                  </span>
                  <span className="truncate text-slate-500 dark:text-slate-400">{a.text}</span>
                </button>
                <button
                  type="button"
                  aria-label={`${KIND_LABEL[a.kind]} 삭제`}
                  className="rounded px-1 text-slate-400 hover:text-red-600"
                  onClick={() => onDelete(a.id)}
                >
                  ✕
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NumField({ label, value, onChange, testId }: { label: string; value: number; onChange: (v: number) => void; testId: string }) {
  return (
    <label className="flex flex-col gap-0.5 text-xs text-slate-500 dark:text-slate-400">
      {label}
      <input
        type="number"
        value={Math.round(value)}
        data-testid={testId}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
        className="w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      />
    </label>
  );
}

export function PropertiesPanel({
  annotation,
  onChange,
  onDelete,
  onReorder,
  textRef,
}: {
  annotation: Annotation | null;
  onChange: (patch: Partial<Annotation>, mergeKey?: string) => void;
  onDelete: () => void;
  onReorder: (dir: "front" | "back") => void;
  textRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  if (!annotation) {
    return (
      <section>
        <SectionTitle>{t("label.properties")}</SectionTitle>
        <p className="text-sm text-slate-500 dark:text-slate-400">표시 객체를 선택하면 설명과 위치를 수정할 수 있습니다.</p>
      </section>
    );
  }
  const a = annotation;
  const isText = a.kind === "text";
  const showStroke = a.kind === "rect" || a.kind === "ellipse" || a.kind === "arrow";
  const showFont = a.kind === "text" || a.kind === "number";
  return (
    <section className="space-y-3" data-testid="properties-panel">
      <SectionTitle>
        {t("label.properties")} · {KIND_LABEL[a.kind]}
        {a.source === "ai" ? " (AI)" : a.source === "diff" ? " (비교)" : ""}
      </SectionTitle>
      <label className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
        {isText ? "이미지에 표시할 텍스트" : "결함 설명 (하단 설명 영역·텍스트 복사에 사용)"}
        <textarea
          ref={textRef}
          rows={3}
          value={a.text}
          data-testid="annotation-text"
          placeholder={isText ? "" : "예: 150,000원 상품 뒤에 130,000원 상품이 노출됨"}
          onChange={(e) => onChange({ text: e.target.value }, "text")}
          className="w-full resize-y rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </label>
      {a.kind === "number" && (
        <NumField label="번호" value={a.number ?? 1} testId="prop-number" onChange={(v) => onChange({ number: Math.max(1, v) }, "number")} />
      )}
      {!isText && (
        <div className="grid grid-cols-4 gap-1.5">
          <NumField label="X" value={a.x} testId="prop-x" onChange={(v) => onChange({ x: v }, "geom-x")} />
          <NumField label="Y" value={a.y} testId="prop-y" onChange={(v) => onChange({ y: v }, "geom-y")} />
          <NumField label={a.kind === "arrow" ? "ΔX" : "W"} value={a.width} testId="prop-w" onChange={(v) => onChange({ width: a.kind === "arrow" ? v : Math.max(1, v) }, "geom-w")} />
          <NumField label={a.kind === "arrow" ? "ΔY" : "H"} value={a.height} testId="prop-h" onChange={(v) => onChange({ height: a.kind === "arrow" ? v : Math.max(1, v) }, "geom-h")} />
        </div>
      )}
      {a.kind !== "mosaic" && (
        <div>
          <div className="mb-1 text-xs text-slate-500 dark:text-slate-400">{t("label.color")}</div>
          <div className="flex flex-wrap gap-1">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`색상 ${c}`}
                onClick={() => onChange({ color: c })}
                className={`h-6 w-6 rounded border ${a.color === c ? "ring-2 ring-blue-500 ring-offset-1" : "border-slate-400"}`}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>
      )}
      {showStroke && (
        <label className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
          {t("label.stroke")}: {a.strokeWidth}px
          <input type="range" min={1} max={40} value={a.strokeWidth} onChange={(e) => onChange({ strokeWidth: Number(e.target.value) }, "stroke")} />
        </label>
      )}
      {showFont && (
        <label className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
          {t("label.font")}: {a.fontSize}px
          <input
            type="range"
            min={8}
            max={160}
            value={a.fontSize}
            onChange={(e) => {
              const fontSize = Number(e.target.value);
              if (a.kind === "number") {
                const s = Math.round(fontSize * 1.7);
                const cx = a.x + a.width / 2;
                const cy = a.y + a.height / 2;
                onChange({ fontSize, width: s, height: s, x: Math.round(cx - s / 2), y: Math.round(cy - s / 2) }, "font");
              } else onChange({ fontSize }, "font");
            }}
          />
        </label>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button onClick={() => onReorder("front")}>맨 앞으로</Button>
        <Button onClick={() => onReorder("back")}>맨 뒤로</Button>
        <Button variant="danger" onClick={onDelete} data-testid="delete-selected">
          {t("action.delete")} (Del)
        </Button>
      </div>
    </section>
  );
}

export function ImageInfoPanel({
  doc,
  annotationCount,
  crop = null,
  hiddenByCrop = 0,
}: {
  doc: ImageDoc;
  annotationCount: number;
  crop?: Box | null;
  hiddenByCrop?: number;
}) {
  return (
    <section className="text-sm">
      <SectionTitle>{t("label.imageInfo")}</SectionTitle>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-slate-700 dark:text-slate-300">
        <dt className="text-slate-500">파일</dt>
        <dd className="truncate" title={doc.name}>{doc.name || "(붙여넣은 이미지)"}</dd>
        <dt className="text-slate-500">크기</dt>
        <dd data-testid="image-dimensions">
          {doc.width} × {doc.height}px · {formatBytes(doc.size)} · {doc.kind.toUpperCase()}
        </dd>
        <dt className="text-slate-500">SHA-256</dt>
        <dd className="truncate font-mono text-xs" title={doc.sha256 ?? ""} data-testid="image-sha">
          {doc.sha256 ?? "계산 불가(보안 컨텍스트 아님)"}
        </dd>
        <dt className="text-slate-500">표시</dt>
        <dd>{annotationCount}개 (원본과 분리 보관)</dd>
        <dt className="text-slate-500">자르기</dt>
        <dd data-testid="crop-info">
          {crop
            ? `${crop.width} × ${crop.height}px (위치 ${crop.x}, ${crop.y})${hiddenByCrop ? ` · 영역 밖 표시 ${hiddenByCrop}개는 결과물에서 빠짐` : ""}`
            : "없음 (원본 전체)"}
        </dd>
      </dl>
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
        원본 이미지는 수정되지 않습니다. 표시 객체는 별도 레이어이며 저장 시에만 합성됩니다.
      </p>
    </section>
  );
}
