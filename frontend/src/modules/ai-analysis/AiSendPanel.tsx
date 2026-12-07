import { useEffect, useState } from "react";
import { Button, SectionTitle, formatBytes } from "../../components/ui";
import { AI_STATUS_EVENT, aiAnalyze, aiPrepare, fetchAiStatus, type AiAnalyzeResponse, type AiGateStatus, type AiIssue, type AiPrepareSummary } from "../../core/api";
import { outputRegion } from "../annotation-editor/crop";
import type { Box } from "../annotation-editor/geometry";
import { useWorkspace } from "../annotation-editor/WorkspaceContext";
import { loadImageFile } from "../image-input/loadImage";
import { DesignSlots } from "./DesignSlots";
import { STATUS_TEXT, findingsToAnnotations, type AiFinding } from "./aiResult";
import { renderForAI } from "./privacyRender";

const IMAGE_ID = "img-1";
const REFERENCE_ID = "ref-1";

type Mode = "ticket" | "design";
/** 시안 비교일 때 함께 보낸 기준 시안(표시는 하지 않음) */
type RefSent = { previewUrl: string; applied: number; name: string };

type Phase =
  | { kind: "idle" }
  | { kind: "busy"; text: string }
  | { kind: "confirm"; summary: AiPrepareSummary; previewUrl: string; applied: number; docId: string; region: Box; cropped: boolean; ref: RefSent | null }
  /** region = 보낸 영역(원본 픽셀). 결과 좌표를 원본 위치로 되돌릴 때 보낼 당시 값을 쓴다(그 사이 자르기를 바꿔도) */
  | { kind: "result"; response: AiAnalyzeResponse; docId: string; region: Box; added: number | null };

/**
 * 전송 확인 → 분석 → 편집기 추가. 서버의 2단계 관문(prepare → 확인된 지문만 analyze)을 그대로 따른다.
 * AI를 쓸 수 없는 상태(제공자 none, 외부 전송 꺼짐, 백엔드 미연결)에서는 버튼 없이 이유만 보여준다.
 */
export function AiSendPanel({ issue }: { issue: AiIssue }) {
  const { state, dispatch, style } = useWorkspace();
  const [status, setStatus] = useState<AiGateStatus | null | "loading">("loading");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("ticket");
  const [refId, setRefId] = useState<string | null>(null);
  const [captureId, setCaptureId] = useState<string | null>(null);
  const active = state.docs.find((d) => d.id === state.activeId) ?? null;
  // 티켓 기준 = 편집기에서 선택된 이미지. 시안 비교 = 캡쳐 칸에서 고른 이미지(안 골랐으면 선택된 이미지, 그게 시안 칸이면 다른 이미지)
  const captureDoc =
    mode === "ticket"
      ? active
      : (state.docs.find((d) => d.id === captureId) ?? (active && active.id !== refId ? active : state.docs.find((d) => d.id !== refId)) ?? null);
  const refDoc = state.docs.find((d) => d.id === refId && d.id !== captureDoc?.id) ?? state.docs.find((d) => d.id !== captureDoc?.id) ?? null;
  const doc = captureDoc;
  const annotations = doc ? (state.histories[doc.id]?.present ?? []) : [];
  const crop = doc ? (state.crops[doc.id] ?? null) : null;

  const pickSlot = (slot: "ref" | "capture", id: string) => {
    // 다른 칸의 현재 값을 고정해 둔다(그래야 한 칸을 바꿀 때 다른 칸이 따라 바뀌지 않음)
    if (slot === "ref") {
      setRefId(id);
      setCaptureId(captureDoc?.id ?? null);
    } else {
      setCaptureId(id);
      setRefId(refDoc?.id ?? null);
    }
  };

  const openIntoSlot = async (slot: "ref" | "capture", file: File) => {
    setError(null);
    try {
      const d = await loadImageFile(file, file.name);
      dispatch({ type: "open", doc: d });
      pickSlot(slot, d.id);
    } catch (e) {
      setError(`${file.name}: ${(e as Error).message}`);
    }
  };

  useEffect(() => {
    let alive = true;
    const refresh = () => void fetchAiStatus().then((s) => alive && setStatus(s));
    refresh();
    // 왼쪽 아래에서 외부 전송을 켜고 끄면 이 패널도 바로 반영
    window.addEventListener(AI_STATUS_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener(AI_STATUS_EVENT, refresh);
    };
  }, []);

  useEffect(() => {
    if (phase.kind !== "confirm") return;
    const urls = [phase.previewUrl, ...(phase.ref ? [phase.ref.previewUrl] : [])];
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [phase]);

  // 상태를 받는 동안에도 자리를 잡아 둔다(null이면 응답 뒤 아래 비교 패널이 통째로 밀려 드래그 위치가 어긋남)
  if (status === "loading") {
    return (
      <section className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-400" data-testid="ai-status-loading">
        <strong className="text-slate-800 dark:text-slate-200">AI 분석: 상태 확인 중…</strong>
      </section>
    );
  }
  if (!status || !status.available) {
    return (
      <section className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-400" data-testid="ai-unavailable">
        <strong className="text-slate-800 dark:text-slate-200">AI 분석: 사용할 수 없음</strong> — {status ? status.reason : "로컬 백엔드에 연결되지 않았습니다"}.
        AI 제공자는 백엔드 설정(DEFECTLENS_AI_PROVIDER)으로 고릅니다. 외부 전송은 기본 꺼짐이며 보낼 때마다 확인을 받습니다.
      </section>
    );
  }

  const prepare = async () => {
    if (!doc) return;
    if (mode === "design" && !refDoc) return;
    setError(null);
    setPhase({ kind: "busy", text: "전송할 이미지를 만드는 중…" });
    try {
      const images: { id: string; blob: Blob }[] = [];
      let ref: RefSent | null = null;
      if (mode === "design" && refDoc) {
        // 시안도 같은 규칙: 자른 영역만, 마스킹·모자이크 적용본만 보낸다
        const refAnnotations = state.histories[refDoc.id]?.present ?? [];
        const r = await renderForAI(refDoc, refAnnotations, outputRegion(refDoc, state.crops[refDoc.id] ?? null));
        images.push({ id: REFERENCE_ID, blob: r.blob });
        ref = { previewUrl: URL.createObjectURL(r.blob), applied: r.applied, name: refDoc.name || "붙여넣은 이미지" };
      }
      const region = outputRegion(doc, crop);
      const { blob, applied } = await renderForAI(doc, annotations, region);
      images.push({ id: IMAGE_ID, blob });
      const summary = await aiPrepare(images, issue, ref ? { mode: "design", referenceId: REFERENCE_ID } : { mode: "ticket" });
      setPhase({ kind: "confirm", summary, previewUrl: URL.createObjectURL(blob), applied, docId: doc.id, region, cropped: crop !== null, ref });
    } catch (e) {
      setError((e as Error).message);
      setPhase({ kind: "idle" });
    }
  };

  const send = async (summary: AiPrepareSummary, docId: string, region: Box) => {
    setError(null);
    setPhase({ kind: "busy", text: `${summary.provider}에 보내는 중…` });
    try {
      const response = await aiAnalyze(summary.request_hash);
      setPhase({ kind: "result", response, docId, region, added: null });
    } catch (e) {
      setError((e as Error).message);
      setPhase({ kind: "idle" });
    }
  };

  const addToEditor = (p: Extract<Phase, { kind: "result" }>) => {
    const target = state.docs.find((d) => d.id === p.docId);
    if (!target) {
      setError("분석한 이미지가 닫혀 있어 추가할 수 없습니다.");
      return;
    }
    const { annotations: created } = findingsToAnnotations(p.response.result.findings, IMAGE_ID, p.region, style);
    for (const a of created) dispatch({ type: "edit", id: target.id, action: { type: "add", annotation: a } });
    // "이미지 편집"으로 가면 바로 결과가 보이도록 캡쳐를 선택 상태로
    dispatch({ type: "activate", id: target.id });
    setPhase({ ...p, added: created.length });
  };

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800" data-testid="ai-send-panel">
      <SectionTitle>AI 분석 ({status.provider})</SectionTitle>
      {phase.kind === "idle" && (
          <div className="space-y-3">
            <fieldset className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700 dark:text-slate-300">
              <legend className="sr-only">분석 방식</legend>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="ai-mode" data-testid="ai-mode-ticket" checked={mode === "ticket"} onChange={() => setMode("ticket")} />
                티켓 기준 <span className="text-xs text-slate-500">(실제 결과에 적은 결함 위치 표시)</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="ai-mode" data-testid="ai-mode-design" checked={mode === "design"} onChange={() => setMode("design")} />
                시안과 비교 <span className="text-xs text-slate-500">(피그마 시안과 다른 곳 표시)</span>
              </label>
            </fieldset>
            {mode === "design" && <DesignSlots docs={state.docs} refDoc={refDoc} captureDoc={captureDoc} onPick={pickSlot} onOpenFile={openIntoSlot} />}
            {mode === "ticket" && !doc && (
              <p className="text-sm text-slate-600 dark:text-slate-400">"이미지 편집"에서 분석할 스크린샷을 먼저 여세요. 현재 선택된 이미지 1장을 보냅니다.</p>
            )}
            <div className="flex items-center gap-3">
              <Button variant="primary" data-testid="ai-prepare" disabled={!doc || (mode === "design" && !refDoc)} onClick={prepare}>
                전송 내용 확인
              </Button>
              <span className="text-xs text-slate-500">
                {mode === "ticket" && doc ? `대상: ${doc.name || "붙여넣은 이미지"} · ` : ""}아직 아무것도 보내지 않습니다
              </span>
            </div>
          </div>
      )}

      {phase.kind === "busy" && <p className="text-sm text-slate-600 dark:text-slate-300">{phase.text}</p>}

      {phase.kind === "confirm" && (
        <div className="space-y-3" data-testid="ai-confirm">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-100">아래 내용을 {phase.summary.external ? "외부 AI" : "AI"}({phase.summary.provider})로 보냅니다.</p>
          <div className="flex gap-4">
            {phase.ref && (
              <figure className="shrink-0 space-y-1">
                <img src={phase.ref.previewUrl} alt="전송될 기준 시안" className="h-48 rounded border border-slate-300 object-contain dark:border-slate-700" data-testid="ai-preview-ref" />
                <figcaption className="text-xs text-slate-500">기준 시안 (표시 안 함)</figcaption>
              </figure>
            )}
            <figure className="shrink-0 space-y-1">
              <img src={phase.previewUrl} alt="전송될 이미지" className="h-48 rounded border border-slate-300 object-contain dark:border-slate-700" data-testid="ai-preview" />
              {phase.ref && <figcaption className="text-xs text-slate-500">확인할 캡쳐 (여기에 표시)</figcaption>}
            </figure>
            <dl className="grid grid-cols-[auto_1fr] content-start gap-x-3 gap-y-1 text-sm text-slate-700 dark:text-slate-300">
              <dt className="text-slate-500">방식</dt>
              <dd data-testid="ai-mode">{phase.summary.mode === "design" ? `시안과 비교 — 기준 시안: ${phase.ref?.name ?? ""}` : "티켓 기준"}</dd>
              {phase.summary.images.map((img) => (
                <div key={img.image_id} className="contents">
                  <dt className="text-slate-500">{img.image_id === REFERENCE_ID ? "기준 시안" : phase.ref ? "캡쳐" : "이미지"}</dt>
                  <dd>
                    {img.width}×{img.height}px · {formatBytes(img.bytes)} · <span className="font-mono text-xs">{img.sha256.slice(0, 12)}…</span>
                  </dd>
                </div>
              ))}
              <dt className="text-slate-500">자르기</dt>
              <dd data-testid="ai-crop">
                {phase.cropped ? `자른 영역만 전송 (${phase.region.width}×${phase.region.height}px, 나머지는 보내지 않음)` : "없음 — 원본 전체 전송"}
              </dd>
              <dt className="text-slate-500">가림 처리</dt>
              <dd data-testid="ai-applied">
                {phase.applied > 0 ? `마스킹·모자이크 ${phase.applied}개 적용됨` : "없음 — 민감정보가 있으면 취소하고 먼저 가리세요"}
                {phase.ref && ` (캡쳐 기준, 시안 ${phase.ref.applied}개)`}
              </dd>
              <dt className="text-slate-500">다른 표시</dt>
              <dd>박스·화살표 등은 보내지 않음</dd>
              <dt className="text-slate-500">티켓 내용</dt>
              <dd>{phase.summary.prompt_chars.toLocaleString()}자 (지시문 포함)</dd>
              <dt className="text-slate-500">예상 비용</dt>
              <dd data-testid="ai-estimate">{phase.summary.estimate == null ? "제공자가 비용 정보를 주지 않음" : JSON.stringify(phase.summary.estimate)}</dd>
              {phase.summary.cached && (
                <>
                  <dt className="text-slate-500">캐시</dt>
                  <dd>같은 내용의 이전 결과가 있어 다시 호출하지 않습니다</dd>
                </>
              )}
            </dl>
          </div>
          <div className="flex gap-2">
            <Button variant="primary" data-testid="ai-send" onClick={() => send(phase.summary, phase.docId, phase.region)}>
              보내기
            </Button>
            <Button variant="ghost" data-testid="ai-cancel" onClick={() => setPhase({ kind: "idle" })}>
              취소
            </Button>
          </div>
        </div>
      )}

      {phase.kind === "result" && <ResultView phase={phase} onAdd={() => addToEditor(phase)} onReset={() => setPhase({ kind: "idle" })} />}

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/60 dark:text-red-200" data-testid="ai-error">
          {error}
        </p>
      )}
    </section>
  );
}

function ResultView({ phase, onAdd, onReset }: { phase: Extract<Phase, { kind: "result" }>; onAdd: () => void; onReset: () => void }) {
  const r = phase.response.result;
  if (!r.ok) {
    return (
      <div className="space-y-2" data-testid="ai-result">
        <p className="text-sm text-red-700 dark:text-red-300">AI 응답을 쓸 수 없습니다: {r.error}</p>
        <Button onClick={onReset}>닫기</Button>
      </div>
    );
  }
  const drawable = r.findings.filter((f) => f.status !== "not_visible" && f.box && f.image_id === IMAGE_ID).length;
  return (
    <div className="space-y-2" data-testid="ai-result">
      {r.summary && <p className="text-sm text-slate-700 dark:text-slate-300">{r.summary}</p>}
      <ul className="space-y-1 text-sm" data-testid="ai-findings">
        {r.findings.map((f: AiFinding, i) => (
          <li key={i} className="flex gap-2">
            <span className="shrink-0 rounded bg-slate-100 px-1.5 text-xs leading-5 dark:bg-slate-800">{STATUS_TEXT[f.status]}</span>
            <span>
              {f.label}
              {f.reason && <span className="text-slate-500"> — {f.reason}</span>}
              {f.status !== "not_visible" && !f.box && <span className="text-slate-500"> (영역 없음)</span>}
            </span>
          </li>
        ))}
        {r.findings.length === 0 && <li className="text-slate-500">표시할 항목이 없습니다.</li>}
      </ul>
      {(r.rejected.length > 0 || r.warnings.length > 0) && (
        <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="ai-rejected">
          검증에서 버린 항목 {r.rejected.length}개{r.warnings.length > 0 ? ` · 경고 ${r.warnings.length}개` : ""} (좌표 오류 등은 보정하지 않고 버립니다)
        </p>
      )}
      <div className="flex items-center gap-2">
        {phase.added == null ? (
          <Button variant="primary" data-testid="ai-add" disabled={drawable === 0} onClick={onAdd}>
            편집기에 표시 추가 ({drawable}개)
          </Button>
        ) : (
          <span className="text-sm text-green-700 dark:text-green-400" data-testid="ai-added">
            {phase.added}개를 편집기에 추가했습니다. "이미지 편집"에서 수정·삭제할 수 있습니다.
          </span>
        )}
        <Button variant="ghost" onClick={onReset}>
          새로 분석
        </Button>
        {phase.response.cached && <span className="text-xs text-slate-500">이전 결과 재사용(호출 안 함)</span>}
      </div>
    </div>
  );
}
