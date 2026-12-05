import { useCallback, useEffect, useRef, useState } from "react";
import type Konva from "konva";
import { t } from "../i18n";
import type { Health } from "../core/api";
import { saveExport } from "../core/api";
import { Button, Kbd, formatBytes } from "../components/ui";
import { Resizer, usePanelWidth } from "../components/Resizer";
import { EditorCanvas } from "../modules/annotation-editor/EditorCanvas";
import { fitViewport, zoomAt, type Viewport } from "../modules/annotation-editor/geometry";
import type { HistoryAction } from "../modules/annotation-editor/history";
import { PALETTE, defaultStyleFor, type Annotation, type Tool } from "../modules/annotation-editor/model";
import { annotationsInCrop, outputRegion } from "../modules/annotation-editor/crop";
import { AnnotationList, ImageInfoPanel, PropertiesPanel } from "../modules/annotation-editor/SidePanels";
import { useWorkspace } from "../modules/annotation-editor/WorkspaceContext";
import { buildEvidenceFilename } from "../modules/export/filename";
import {
  canvasToBlob,
  copyImageToClipboard,
  copyText,
  downloadBlob,
  exportCanvas,
  type ExportFormat,
} from "../modules/export/exportImage";
import { legendItems } from "../modules/export/legend";
import { imageFilesFrom, loadImageFile } from "../modules/image-input/loadImage";

type Status = { kind: "info" | "success" | "error"; text: string } | null;

const TOOLS: { tool: Tool; key: string; icon: string }[] = [
  { tool: "select", key: "V", icon: "↖" },
  { tool: "rect", key: "R", icon: "▭" },
  { tool: "ellipse", key: "E", icon: "◯" },
  { tool: "arrow", key: "A", icon: "➜" },
  { tool: "text", key: "T", icon: "T" },
  { tool: "number", key: "N", icon: "①" },
  { tool: "highlight", key: "H", icon: "▬" },
  { tool: "mask", key: "K", icon: "■" },
  { tool: "mosaic", key: "M", icon: "▦" },
  { tool: "crop", key: "C", icon: "✂" },
];
const KEY_TO_TOOL = Object.fromEntries(TOOLS.map((x) => [x.key.toLowerCase(), x.tool])) as Record<string, Tool>;

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

export function ImageEditorPage({ health }: { health: Health | null }) {
  const { state, dispatch, style, setStyle, ticket, setTicket, includeLegend, setIncludeLegend } = useWorkspace();
  const doc = state.docs.find((d) => d.id === state.activeId) ?? null;
  const history = doc ? state.histories[doc.id] : null;
  const annotations = history?.present ?? [];
  const crop = doc ? (state.crops[doc.id] ?? null) : null;
  /** 결과물(저장·복사·설명)에 실제로 보이는 표시 */
  const visibleAnnotations = annotationsInCrop(annotations, crop);

  const [tool, setTool] = useState<Tool>("rect");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const [viewports, setViewports] = useState<Record<string, Viewport>>({});
  const [container, setContainer] = useState({ width: 0, height: 0 });
  const [status, setStatusState] = useState<Status>(null);
  const [format, setFormat] = useState<ExportFormat>("png");
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const stageRef = useRef<Konva.Stage | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const statusTimer = useRef<number | undefined>(undefined);

  const [leftW, setLeftW] = usePanelWidth("left", 240, 180, 420);
  const [rightW, setRightW] = usePanelWidth("right", 300, 240, 520);

  const setStatus = useCallback((s: Status) => {
    window.clearTimeout(statusTimer.current);
    setStatusState(s);
    if (s && s.kind !== "error") statusTimer.current = window.setTimeout(() => setStatusState(null), 6000);
  }, []);

  const selected = annotations.find((a) => a.id === selectedId) ?? null;
  const viewport: Viewport | null = doc ? (viewports[doc.id] ?? null) : null;

  // fit a newly shown image once the container size is known
  useEffect(() => {
    if (!doc || viewports[doc.id] || container.width === 0) return;
    setViewports((v) => ({ ...v, [doc.id]: fitViewport(doc.width, doc.height, container.width, container.height) }));
  }, [doc, container, viewports]);

  useEffect(() => setSelectedId(null), [state.activeId]);

  const edit = useCallback(
    (action: HistoryAction) => {
      if (doc) dispatch({ type: "edit", id: doc.id, action });
    },
    [doc, dispatch],
  );

  const setViewport = (v: Viewport) => doc && setViewports((all) => ({ ...all, [doc.id]: v }));

  const openFiles = useCallback(
    async (files: File[] | Blob[]) => {
      if (files.length === 0) return;
      let opened = 0;
      const errors: string[] = [];
      for (const f of files) {
        try {
          const d = await loadImageFile(f, f instanceof File && f.name && f.name !== "image.png" ? f.name : "");
          dispatch({ type: "open", doc: d });
          setStyle({ ...defaultStyleFor(d.width), color: style.color });
          opened++;
        } catch (e) {
          errors.push(`${f instanceof File ? f.name : "이미지"}: ${(e as Error).message}`);
        }
      }
      if (errors.length) setStatus({ kind: "error", text: errors.join(" / ") });
      else setStatus({ kind: "info", text: `이미지 ${opened}개를 열었습니다. 원본은 변경되지 않습니다.` });
    },
    [dispatch, setStatus, setStyle, style.color],
  );

  // ---- export helpers ----
  const render = (fmt: ExportFormat) => {
    const stage = stageRef.current;
    if (!stage || !doc) return null;
    setSelectedId(null);
    return exportCanvas(stage, outputRegion(doc, crop), visibleAnnotations, { format: fmt, includeLegend });
  };

  const filename = (fmt: ExportFormat) => buildEvidenceFilename({ ticket, ext: fmt === "png" ? "png" : "jpg" });

  const doCopy = async () => {
    const c = render("png");
    if (!c) return;
    try {
      await copyImageToClipboard(c);
      setStatus({ kind: "success", text: t("status.copied") });
    } catch (e) {
      setStatus({ kind: "error", text: `복사 실패: ${(e as Error).message}` });
    }
  };

  const doSave = async () => {
    const c = render(format);
    if (!c) return;
    const blob = await canvasToBlob(c, format);
    const name = filename(format);
    downloadBlob(blob, name);
    setStatus({ kind: "success", text: `${name} (${c.width}×${c.height}, ${formatBytes(blob.size)}) 저장을 시작했습니다.` });
  };

  const doSaveLocal = async () => {
    if (!doc) return;
    if (!health) return setStatus({ kind: "error", text: t("status.noBackend") });
    const c = render(format);
    if (!c) return;
    setBusy(true);
    try {
      const blob = await canvasToBlob(c, format);
      const res = await saveExport({
        original: doc.blob,
        originalName: doc.name || `pasted.${doc.kind === "jpeg" ? "jpg" : doc.kind}`,
        edited: blob,
        editedName: filename(format),
        meta: { ticket: ticket || undefined, annotations, crop },
      });
      const match = doc.sha256 === null || res.original_sha256 === doc.sha256;
      if (!res.integrity_verified || !match) {
        setStatus({ kind: "error", text: `원본 무결성 불일치! 서버 ${res.original_sha256.slice(0, 12)} / 앱 ${doc.sha256?.slice(0, 12)}` });
      } else {
        setStatus({ kind: "success", text: `로컬 보관 완료 (원본 SHA-256 일치): ${res.directory}` });
      }
    } catch (e) {
      setStatus({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const doCopyText = async () => {
    const items = legendItems(visibleAnnotations);
    if (items.length === 0) return setStatus({ kind: "info", text: "설명이 입력된 표시 객체가 없습니다." });
    await copyText(items.map((i) => `${i.marker} ${i.text}`).join("\n"));
    setStatus({ kind: "success", text: `설명 ${items.length}줄을 복사했습니다.` });
  };

  const zoomBy = (factor: number) => {
    if (!viewport) return;
    setViewport(zoomAt(viewport, { x: container.width / 2, y: container.height / 2 }, viewport.scale * factor));
  };
  const fit = () => doc && setViewport(fitViewport(doc.width, doc.height, container.width, container.height));
  const actual = () => {
    if (!viewport) return;
    setViewport(zoomAt(viewport, { x: container.width / 2, y: container.height / 2 }, 1));
  };

  const changeStyle = (patch: Partial<typeof style>) => {
    setStyle({ ...style, ...patch });
    if (selected) {
      const p: Partial<Annotation> = {};
      if (patch.color && selected.kind !== "mosaic") p.color = patch.color;
      if (patch.strokeWidth) p.strokeWidth = patch.strokeWidth;
      if (Object.keys(p).length) edit({ type: "update", id: selected.id, patch: p, mergeKey: "style" });
    }
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    edit({ type: "remove", ids: [selectedId] });
    setSelectedId(null);
  };

  // ---- global paste ----
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = imageFilesFrom(e.clipboardData).filter((f) => f.type.startsWith("image/") || f.type === "");
      if (files.length === 0) {
        if (!isTyping(e.target)) setStatus({ kind: "info", text: "클립보드에 이미지가 없습니다." });
        return;
      }
      e.preventDefault();
      void openFiles(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [openFiles, setStatus]);

  // ---- keyboard shortcuts ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      const typing = isTyping(e.target);
      if (ctrl && e.key.toLowerCase() === "o") {
        e.preventDefault();
        fileInputRef.current?.click();
        return;
      }
      if (typing) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      if (!doc) return;
      const k = e.key.toLowerCase();
      if (ctrl && k === "z" && !e.shiftKey) {
        e.preventDefault();
        edit({ type: "undo" });
      } else if (ctrl && (k === "y" || (k === "z" && e.shiftKey))) {
        e.preventDefault();
        edit({ type: "redo" });
      } else if (ctrl && k === "c") {
        if (window.getSelection()?.toString()) return;
        e.preventDefault();
        void doCopy();
      } else if (ctrl && k === "s") {
        e.preventDefault();
        void doSave();
      } else if (ctrl) {
        return;
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === "Escape") {
        setSelectedId(null);
        setTool("select");
      } else if (e.key === " ") {
        e.preventDefault();
        setSpaceDown(true);
      } else if (k === "b") {
        setShowOriginal((v) => !v);
      } else if (k === "+" || k === "=") zoomBy(1.25);
      else if (k === "-") zoomBy(1 / 1.25);
      else if (k === "0") fit();
      else if (k === "1") actual();
      else if (selected && e.key.startsWith("Arrow")) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        edit({ type: "update", id: selected.id, patch: { x: selected.x + dx, y: selected.y + dy }, mergeKey: "nudge" });
      } else if (KEY_TO_TOOL[k]) setTool(KEY_TO_TOOL[k]);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " ") setSpaceDown(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  });

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    void openFiles(imageFilesFrom(e.dataTransfer));
  };

  const effectiveTool: Tool = spaceDown ? "select" : tool;
  const canUndo = (history?.past.length ?? 0) > 0;
  const canRedo = (history?.future.length ?? 0) > 0;

  return (
    <div
      className="flex h-full min-h-0"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      {/* left: input + image list */}
      <aside style={{ width: leftW }} className="flex shrink-0 flex-col gap-3 overflow-y-auto border-r border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <Button variant="primary" onClick={() => fileInputRef.current?.click()} title="Ctrl+O">
          {t("action.open")}
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          hidden
          data-testid="file-input"
          onChange={(e) => {
            void openFiles(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        <p className="text-xs text-slate-500 dark:text-slate-400">Ctrl+V로 붙여넣거나 파일을 끌어다 놓아도 됩니다. 여러 장 가능.</p>
        <label className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
          {t("label.ticket")}
          <input
            value={ticket}
            onChange={(e) => setTicket(e.target.value)}
            placeholder="PROJ-123"
            data-testid="ticket-input"
            className="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </label>
        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">열린 이미지 ({state.docs.length})</div>
        <ul className="space-y-1.5" data-testid="image-list">
          {state.docs.map((d) => (
            <li key={d.id}>
              <div
                className={`group flex items-center gap-2 rounded-md border p-1.5 ${
                  d.id === state.activeId ? "border-blue-500 bg-blue-50 dark:bg-blue-950" : "border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800"
                }`}
              >
                <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => dispatch({ type: "activate", id: d.id })}>
                  <img src={d.url} alt="" className="h-12 w-9 shrink-0 rounded object-cover object-top" />
                  <span className="min-w-0 text-xs">
                    <span className="block truncate font-medium text-slate-800 dark:text-slate-100">{d.name || "붙여넣은 이미지"}</span>
                    <span className="text-slate-500">
                      {d.width}×{d.height} · {(state.histories[d.id]?.present.length ?? 0)}개 표시
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="작업공간에서 닫기"
                  title="작업공간에서 닫기 (파일은 삭제되지 않음)"
                  className="px-1 text-slate-400 hover:text-red-600"
                  onClick={() => {
                    dispatch({ type: "close", id: d.id });
                    URL.revokeObjectURL(d.url);
                  }}
                >
                  ✕
                </button>
              </div>
            </li>
          ))}
        </ul>
      </aside>
      <Resizer side="left" label="왼쪽 패널 크기 조절" onDrag={(dx) => setLeftW(leftW + dx)} />

      {/* center */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-white px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900" role="toolbar" aria-label="편집 도구">
          {TOOLS.map(({ tool: tl, key, icon }) => (
            <Button
              key={tl}
              variant="ghost"
              active={tool === tl}
              aria-pressed={tool === tl}
              title={`${t(`tool.${tl}`)} (${key})`}
              data-testid={`tool-${tl}`}
              onClick={() => setTool(tl)}
              className="min-w-9"
            >
              <span aria-hidden>{icon}</span>
              <span className="sr-only">{t(`tool.${tl}`)}</span>
            </Button>
          ))}
          <span className="mx-1 h-6 w-px bg-slate-200 dark:bg-slate-700" />
          {PALETTE.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`색상 ${c}`}
              title={`색상 ${c}`}
              onClick={() => changeStyle({ color: c })}
              className={`h-5 w-5 rounded-sm border ${style.color === c ? "ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-slate-900" : "border-slate-400"}`}
              style={{ background: c }}
            />
          ))}
          <span className="mx-1 h-6 w-px bg-slate-200 dark:bg-slate-700" />
          <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
            {t("label.stroke")}
            <input
              type="number"
              min={1}
              max={40}
              value={style.strokeWidth}
              onChange={(e) => changeStyle({ strokeWidth: Math.max(1, Number(e.target.value) || 1) })}
              className="w-14 rounded border border-slate-300 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
            {t("label.font")}
            <input
              type="number"
              min={8}
              max={160}
              value={style.fontSize}
              onChange={(e) => setStyle({ ...style, fontSize: Math.max(8, Number(e.target.value) || 8) })}
              className="w-14 rounded border border-slate-300 bg-white px-1 py-0.5 dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          {crop && doc && (
            <Button
              variant="ghost"
              data-testid="crop-reset"
              title="자르기 해제 (원본 전체로)"
              onClick={() => {
                dispatch({ type: "crop", id: doc.id, crop: null });
                setStatus({ kind: "info", text: "자르기를 해제했습니다. 원본 전체를 내보냅니다." });
              }}
            >
              자르기 해제
            </Button>
          )}
          <span className="flex-1" />
          <Button variant="ghost" onClick={() => zoomBy(1 / 1.25)} disabled={!doc} title={`${t("action.zoomOut")} (-)`}>
            −
          </Button>
          <span className="w-12 text-center text-xs tabular-nums text-slate-600 dark:text-slate-300" data-testid="zoom-level">
            {viewport ? `${Math.round(viewport.scale * 100)}%` : "–"}
          </span>
          <Button variant="ghost" onClick={() => zoomBy(1.25)} disabled={!doc} title={`${t("action.zoomIn")} (+)`}>
            +
          </Button>
          <Button variant="ghost" onClick={fit} disabled={!doc} title={`${t("action.fit")} (0)`}>
            {t("action.fit")}
          </Button>
        </div>

        <div className="relative min-h-0 flex-1">
          {doc && viewport ? (
            <EditorCanvas
              key={doc.id}
              doc={doc}
              annotations={annotations}
              selectedId={selectedId}
              tool={effectiveTool}
              style={style}
              viewport={viewport}
              showOriginal={showOriginal}
              stageRef={stageRef}
              onViewportChange={setViewport}
              onContainerSize={setContainer}
              onSelect={setSelectedId}
              onAdd={(a) => {
                edit({ type: "add", annotation: a });
                if (a.kind === "text") setTimeout(() => textRef.current?.select(), 0);
              }}
              onChange={(id, patch) => edit({ type: "update", id, patch })}
              crop={crop}
              onCrop={(box) => {
                dispatch({ type: "crop", id: doc.id, crop: box });
                setTool("select");
                setStatus({
                  kind: "info",
                  text: `자르기 적용: ${box.width}×${box.height}px. 저장·복사·로컬 보관·AI 전송에 이 영역만 나갑니다. 원본은 그대로입니다.`,
                });
              }}
            />
          ) : doc ? (
            <SizeProbe onSize={setContainer} />
          ) : (
            <div className="canvas-bg flex h-full items-center justify-center p-6">
              <div className="max-w-md rounded-xl border-2 border-dashed border-slate-300 bg-white/80 p-8 text-center dark:border-slate-700 dark:bg-slate-900/80">
                <div className="text-lg font-semibold text-slate-800 dark:text-slate-100">{t("empty.title")}</div>
                <div className="mt-2 text-sm text-slate-500 dark:text-slate-400">{t("empty.hint")}</div>
                <Button variant="primary" className="mt-4" onClick={() => fileInputRef.current?.click()}>
                  {t("action.open")}
                </Button>
              </div>
            </div>
          )}
          {dragOver && (
            <div className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-xl border-4 border-dashed border-blue-500 bg-blue-500/10 text-lg font-semibold text-blue-700">
              여기에 놓으면 이미지를 엽니다
            </div>
          )}
          {showOriginal && doc && (
            <div className="pointer-events-none absolute left-3 top-3 rounded bg-slate-900/80 px-2 py-1 text-xs font-semibold text-white">
              원본 보기 중 (B)
            </div>
          )}
        </div>

        {/* bottom bar */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-200 bg-white px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900">
          <Button active={showOriginal} aria-pressed={showOriginal} onClick={() => setShowOriginal((v) => !v)} disabled={!doc} title="원본/편집 결과 전환 (B)" data-testid="toggle-original">
            {showOriginal ? "편집 결과 보기" : t("action.original")}
          </Button>
          <Button onClick={() => edit({ type: "undo" })} disabled={!canUndo} title="Ctrl+Z" data-testid="undo">
            ↶ {t("action.undo")}
          </Button>
          <Button onClick={() => edit({ type: "redo" })} disabled={!canRedo} title="Ctrl+Y" data-testid="redo">
            ↷ {t("action.redo")}
          </Button>
          <Button variant="danger" onClick={() => edit({ type: "clear" })} disabled={annotations.length === 0} title="실행 취소로 되돌릴 수 있습니다">
            {t("action.clear")}
          </Button>
          <span className="mx-1 h-6 w-px bg-slate-200 dark:bg-slate-700" />
          <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300" title="설명이 이미지를 가리지 않도록 이미지 아래에 번호별 설명을 붙입니다">
            <input type="checkbox" checked={includeLegend} onChange={(e) => setIncludeLegend(e.target.checked)} data-testid="legend-toggle" />
            {t("label.legend")}
          </label>
          <span className="flex-1" />
          <Button onClick={doCopyText} disabled={!doc} data-testid="copy-text">
            {t("action.copyText")}
          </Button>
          <Button onClick={doCopy} disabled={!doc} title="Ctrl+C" data-testid="copy-image">
            {t("action.copyImage")}
          </Button>
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as ExportFormat)}
            aria-label="저장 형식"
            className="rounded border border-slate-300 bg-white px-1 py-1 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="png">PNG</option>
            <option value="jpeg">JPEG</option>
          </select>
          <Button variant="primary" onClick={doSave} disabled={!doc} title="Ctrl+S" data-testid="save-image">
            {t("action.save")}
          </Button>
          <Button
            onClick={doSaveLocal}
            disabled={!doc || !health || busy}
            title={health ? `원본+편집본+메타데이터를 ${health.data_dir} 에 보관` : t("status.noBackend")}
            data-testid="save-local"
          >
            {busy ? "보관 중…" : t("action.saveLocal")}
          </Button>
        </div>
        <div
          role={status?.kind === "error" ? "alert" : "status"}
          data-testid="status"
          className={`min-h-7 truncate px-3 py-1 text-xs ${
            status?.kind === "error"
              ? "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200"
              : status?.kind === "success"
                ? "bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-200"
                : "text-slate-600 dark:text-slate-400"
          }`}
          title={status?.text}
        >
          {status?.text ?? (
            <span>
              <Kbd>Space</Kbd> 드래그 이동 · 휠 확대/축소 · <Kbd>Del</Kbd> 삭제 · <Kbd>Ctrl+Z</Kbd> 취소 · <Kbd>B</Kbd> 원본 비교
            </span>
          )}
        </div>
      </section>

      <Resizer side="right" label="오른쪽 패널 크기 조절" onDrag={(dx) => setRightW(rightW + dx)} />
      {/* right */}
      <aside style={{ width: rightW }} className="flex shrink-0 flex-col gap-5 overflow-y-auto border-l border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        {doc ? (
          <>
            <AnnotationList
              annotations={annotations}
              selectedId={selectedId}
              onSelect={(id) => {
                setSelectedId(id);
                setTool("select");
              }}
              onDelete={(id) => {
                edit({ type: "remove", ids: [id] });
                if (id === selectedId) setSelectedId(null);
              }}
            />
            <PropertiesPanel
              annotation={selected}
              textRef={textRef}
              onChange={(patch, mergeKey) => selected && edit({ type: "update", id: selected.id, patch, mergeKey })}
              onDelete={deleteSelected}
              onReorder={(direction) => selected && edit({ type: "reorder", id: selected.id, direction })}
            />
            <ImageInfoPanel doc={doc} annotationCount={annotations.length} crop={crop} hiddenByCrop={annotations.length - visibleAnnotations.length} />
          </>
        ) : (
          <p className="text-sm text-slate-500 dark:text-slate-400">이미지를 열면 표시 객체 목록과 속성이 여기에 나타납니다.</p>
        )}
      </aside>
    </div>
  );
}

/** Measures the canvas area before the first image is fitted. */
function SizeProbe({ onSize }: { onSize: (s: { width: number; height: number }) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => onSize({ width: Math.floor(e.contentRect.width), height: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [onSize]);
  return <div ref={ref} className="canvas-bg h-full w-full" />;
}
