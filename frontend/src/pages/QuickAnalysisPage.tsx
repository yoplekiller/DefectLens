import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../components/ui";
import {
  aiAnalyze,
  aiPrepare,
  AI_STATUS_EVENT,
  fetchAiStatus,
  fetchConfluencePage,
  fetchFigmaFrame,
  fetchSourcesStatus,
  type AiAnalyzeResponse,
  type AiGateStatus,
  type AiPrepareSummary,
  type SourcesStatus,
} from "../core/api";
import type { ModuleInfo } from "../core/modules";
import { AI_COLORS, STATUS_TEXT, findingsToAnnotations } from "../modules/ai-analysis/aiResult";
import { renderForAI } from "../modules/ai-analysis/privacyRender";
import { useWorkspace } from "../modules/annotation-editor/WorkspaceContext";
import { loadImageFile, type ImageDoc } from "../modules/image-input/loadImage";
import { frameName, isVideoFile, planQuick } from "../modules/quick/plan";

export const CAPTURE_ID = "img-1";
export const REFERENCE_ID = "ref-1";
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";
const DEFAULT_MAX_SPEC = 20000;

export type Phase =
  | { kind: "idle" }
  | { kind: "busy"; text: string }
  | { kind: "confirm"; summary: AiPrepareSummary; label: string; specChars: number }
  | { kind: "result"; response: AiAnalyzeResponse; capture: ImageDoc };

export const inputCls =
  "w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100";

/**
 * 간단 분석: ① 시안(피그마 링크/PNG) ② 기획서(Confluence 링크/붙여넣기) ③ 캡쳐(사진/영상 장면) → 분석하기 한 번.
 * 링크는 '분석하기'를 누를 때 가져오고(피그마·Confluence), AI 전송은 확인 화면의 '보내기' 뒤에만 한다. 결과는 '편집기에서 열기'로 기존 편집기에 넘긴다.
 */
export function QuickAnalysisPage({ onNavigate }: { onNavigate: (id: ModuleInfo["id"]) => void }) {
  const { state, dispatch, style } = useWorkspace();
  const [ai, setAi] = useState<AiGateStatus | null | "loading">("loading");
  const [sources, setSources] = useState<SourcesStatus | null>(null);
  const [design, setDesign] = useState<ImageDoc | null>(null);
  const [figmaUrl, setFigmaUrl] = useState("");
  const [specUrl, setSpecUrl] = useState("");
  const [specTitle, setSpecTitle] = useState<string | null>(null);
  const [specText, setSpecText] = useState("");
  const [capture, setCapture] = useState<ImageDoc | null>(null);
  const [video, setVideo] = useState<{ url: string; name: string } | null>(null);
  const [busySlot, setBusySlot] = useState<"figma" | "frame" | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // '다시 분석' 뒤 다음 전송은 이전 결과를 쓰지 않고 새로 부른다(12-09)
  const [refreshNext, setRefreshNext] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 지금 칸에 들어 있는 시안·기획서가 어느 링크에서 왔는지. 링크가 바뀌었거나 칸이 비었으면 분석하기 때 다시 가져온다.
  const [figmaFrom, setFigmaFrom] = useState<string | null>(null);
  const [specFrom, setSpecFrom] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void fetchAiStatus().then((s) => alive && setAi(s));
      void fetchSourcesStatus().then((s) => alive && setSources(s));
    };
    refresh();
    // 서버를 다시 켜거나 토큰을 설정한 뒤 이 탭으로 돌아오면 새 상태를 반영
    window.addEventListener("focus", refresh);
    window.addEventListener(AI_STATUS_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener(AI_STATUS_EVENT, refresh);
    };
  }, []);

  useEffect(() => () => void (video && URL.revokeObjectURL(video.url)), [video]);

  const maxSpec = sources?.max_spec_chars ?? DEFAULT_MAX_SPEC;
  const figmaLink = !!sources?.figma && !!figmaUrl.trim();
  const specLink = !!sources?.confluence && !!specUrl.trim();
  const needFigma = figmaLink && (figmaUrl.trim() !== figmaFrom || !design);
  const needSpec = specLink && (specUrl.trim() !== specFrom || !specText.trim());
  const plan = planQuick({
    hasDesign: !!design,
    hasCapture: !!capture,
    specText,
    maxSpecChars: maxSpec,
    designLink: needFigma,
    specLink: needSpec,
  });
  const aiReady = ai !== "loading" && ai?.available;

  const run = async (slot: "figma" | "frame", fn: () => Promise<void>) => {
    setError(null);
    setBusySlot(slot);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusySlot(null);
    }
  };

  const openDesignFile = (f: File) =>
    run("figma", async () => {
      setDesign(await loadImageFile(f, f.name));
      setFigmaUrl("");
      setFigmaFrom(null);
    });

  const openCaptureFile = (f: File) => {
    if (isVideoFile(f)) {
      setCapture(null);
      setVideo({ url: URL.createObjectURL(f), name: f.name });
      return;
    }
    setVideo(null);
    void run("frame", async () => setCapture(await loadImageFile(f, f.name)));
  };

  const takeFrame = (el: HTMLVideoElement) =>
    run("frame", async () => {
      if (!video || !el.videoWidth) throw new Error("영상 장면을 읽을 수 없습니다. 재생 위치를 옮긴 뒤 다시 누르세요");
      const canvas = document.createElement("canvas");
      canvas.width = el.videoWidth;
      canvas.height = el.videoHeight;
      canvas.getContext("2d")!.drawImage(el, 0, 0);
      const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("장면 저장 실패"))), "image/png"));
      setCapture(await loadImageFile(blob, frameName(video.name, el.currentTime)));
    });

  /** 분석하기: 아직 안 가져온 링크를 먼저 가져오고(피그마·Confluence만, AI 아님) → 보낼 내용 확인 화면. AI 전송은 확인 뒤. */
  const prepare = async () => {
    if (!plan.ok || !capture) return;
    setError(null);
    try {
      let d = design;
      let text = specText;
      if (needFigma) {
        setPhase({ kind: "busy", text: "피그마에서 시안을 가져오는 중…" });
        const url = figmaUrl.trim();
        const { blob, name } = await fetchFigmaFrame(url);
        d = await loadImageFile(blob, name);
        setDesign(d);
        setFigmaFrom(url);
      }
      if (needSpec) {
        setPhase({ kind: "busy", text: "Confluence에서 기획서를 가져오는 중…" });
        const url = specUrl.trim();
        const page = await fetchConfluencePage(url);
        text = page.text;
        setSpecText(page.text);
        setSpecTitle(page.title);
        setSpecFrom(url);
      }
      // 가져온 실제 내용으로 다시 판단(예: 가져온 기획서가 너무 김)
      const final = planQuick({ hasDesign: !!d, hasCapture: true, specText: text, maxSpecChars: maxSpec });
      if (!final.ok) throw new Error(final.reason);
      setPhase({ kind: "busy", text: "보낼 내용을 만드는 중…" });
      const full = (x: ImageDoc) => ({ x: 0, y: 0, width: x.width, height: x.height });
      const images: { id: string; blob: Blob }[] = [];
      if (final.mode === "design" && d) images.push({ id: REFERENCE_ID, blob: (await renderForAI(d, [], full(d))).blob });
      images.push({ id: CAPTURE_ID, blob: (await renderForAI(capture, [], full(capture))).blob });
      const empty = { title: "", steps: [], expected: "", actual: "" };
      const summary = await aiPrepare(
        images,
        empty,
        final.mode === "design" ? { mode: "design", referenceId: REFERENCE_ID } : { mode: "spec" },
        final.spec,
      );
      setPhase({ kind: "confirm", summary, label: final.label, specChars: final.spec.length });
    } catch (e) {
      setError((e as Error).message);
      setPhase({ kind: "idle" });
    }
  };

  const send = async (summary: AiPrepareSummary) => {
    if (!capture) return;
    setError(null);
    setPhase({ kind: "busy", text: `${summary.provider}에 보내는 중…` });
    try {
      const response = await aiAnalyze(summary.request_hash, refreshNext);
      setRefreshNext(false);
      setPhase({ kind: "result", response, capture });
    } catch (e) {
      setError((e as Error).message);
      setPhase({ kind: "idle" });
    }
  };

  const openInEditor = (p: Extract<Phase, { kind: "result" }>) => {
    const doc = p.capture;
    if (!state.docs.some((d) => d.id === doc.id)) dispatch({ type: "open", doc });
    const region = { x: 0, y: 0, width: doc.width, height: doc.height };
    const { annotations } = findingsToAnnotations(p.response.result.findings, CAPTURE_ID, region, style);
    for (const a of annotations) dispatch({ type: "edit", id: doc.id, action: { type: "add", annotation: a } });
    dispatch({ type: "activate", id: doc.id });
    onNavigate("image-editor");
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-8" data-testid="quick-page">
      <header>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50">간단 분석</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          시안·기획서 중 있는 것과 내 캡쳐를 넣고 <strong>분석하기</strong>를 누르세요. 캡쳐에서 시안·기획서와 다른 곳을 표시합니다.
        </p>
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card n="①" title="시안 (피그마)" hint="선택 · 프레임 링크 또는 PNG" testId="quick-design">
          <LinkRow
            value={figmaUrl}
            onChange={setFigmaUrl}
            placeholder="https://www.figma.com/design/…?node-id=…"
            enabled={!!sources?.figma}
            offHint="피그마 토큰(DEFECTLENS_FIGMA_TOKEN)이 설정되지 않아 링크는 아직 쓸 수 없습니다. PNG 파일로 넣을 수 있습니다."
            pending={needFigma}
            testId="quick-figma"
          />
          <Preview doc={design} empty="시안 없음" testId="quick-design-preview" onClear={() => setDesign(null)} />
          <FileButton accept={IMAGE_ACCEPT} label="PNG 파일 열기" testId="quick-design-file" onFile={openDesignFile} />
        </Card>

        <Card n="②" title="기획서 (Confluence)" hint="선택 · 페이지 링크 또는 붙여넣기" testId="quick-spec">
          <LinkRow
            value={specUrl}
            onChange={setSpecUrl}
            placeholder={sources?.confluence_site ? `https://${sources.confluence_site}/wiki/…/pages/…` : "https://….atlassian.net/wiki/…/pages/…"}
            enabled={!!sources?.confluence}
            offHint="Confluence 설정(DEFECTLENS_CONFLUENCE_SITE·EMAIL·TOKEN)이 없어 링크는 아직 쓸 수 없습니다. 본문을 아래에 붙여넣을 수 있습니다."
            pending={needSpec}
            testId="quick-confluence"
          />
          {specTitle && (
            <p className="text-xs text-slate-600 dark:text-slate-400" data-testid="quick-spec-title">
              가져온 페이지: <strong>{specTitle}</strong>
            </p>
          )}
          <textarea
            data-testid="quick-spec-text"
            aria-label="기획서 본문"
            className={`${inputCls} h-40 font-mono text-xs`}
            placeholder="기획서 본문 (이 화면에 해당하는 부분만 남기면 더 정확합니다)"
            value={specText}
            onChange={(e) => {
              setSpecText(e.target.value);
              if (!e.target.value) setSpecTitle(null);
            }}
          />
          <p className={`text-xs ${specText.trim().length > maxSpec ? "text-red-700 dark:text-red-300" : "text-slate-500"}`} data-testid="quick-spec-count">
            {specText.trim().length.toLocaleString()} / {maxSpec.toLocaleString()}자
          </p>
        </Card>

        <Card n="③" title="내 캡쳐" hint="필수 · 사진 또는 영상" testId="quick-capture">
          {video && (
            <VideoPicker
              url={video.url}
              busy={busySlot === "frame"}
              onUse={(el) => void takeFrame(el)}
              onClose={() => setVideo(null)}
            />
          )}
          <Preview doc={capture} empty={video ? "위에서 장면을 고르세요" : "캡쳐 없음"} testId="quick-capture-preview" onClear={() => setCapture(null)} />
          <FileButton accept={`${IMAGE_ACCEPT},video/*`} label="사진·영상 열기" testId="quick-capture-file" onFile={openCaptureFile} />
        </Card>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/60 dark:text-red-200" data-testid="quick-error">
          {error}
        </p>
      )}

      <section className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800" data-testid="quick-action">
        {ai === "loading" ? (
          <p className="text-sm text-slate-500">AI 상태 확인 중…</p>
        ) : !aiReady ? (
          <p className="text-sm text-slate-600 dark:text-slate-400" data-testid="quick-ai-off">
            <strong>AI 분석: 사용할 수 없음</strong> — {ai ? ai.reason : "로컬 백엔드에 연결되지 않았습니다"}
          </p>
        ) : null}

        {phase.kind === "idle" && (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" data-testid="quick-analyze" disabled={!plan.ok || !aiReady} onClick={() => void prepare()}>
              분석하기
            </Button>
            <span className="text-sm text-slate-600 dark:text-slate-400" data-testid="quick-plan">
              {plan.ok ? `${plan.label} · 누르면 보낼 내용을 먼저 보여줍니다` : plan.reason}
            </span>
          </div>
        )}

        {phase.kind === "busy" && <p className="text-sm text-slate-600 dark:text-slate-300">{phase.text}</p>}

        {phase.kind === "confirm" && (
          <div className="space-y-2" data-testid="quick-confirm">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
              {phase.summary.external ? "외부 AI" : "AI"}({phase.summary.provider})로 보냅니다 — {phase.label}
            </p>
            <ul className="list-disc pl-5 text-sm text-slate-700 dark:text-slate-300">
              {phase.summary.images.map((img) => (
                <li key={img.image_id}>
                  {img.image_id === REFERENCE_ID ? "시안" : "캡쳐"} {img.width}×{img.height}px
                </li>
              ))}
              {phase.specChars > 0 && <li>기획서 {phase.specChars.toLocaleString()}자</li>}
              <li>가림 처리 없음 — 캡쳐에 개인정보가 있으면 취소하고 "이미지 편집"에서 가린 뒤 보내세요</li>
              {phase.summary.cached &&
                (refreshNext ? (
                  <li data-testid="quick-refresh-note">같은 내용의 이전 결과가 있지만 '다시 분석'이라 새로 부릅니다 (비용 발생)</li>
                ) : (
                  <li>같은 내용의 이전 결과가 있어 다시 호출하지 않습니다</li>
                ))}
            </ul>
            <div className="flex gap-2">
              <Button variant="primary" data-testid="quick-send" onClick={() => void send(phase.summary)}>
                보내기
              </Button>
              <Button variant="ghost" data-testid="quick-cancel" onClick={() => setPhase({ kind: "idle" })}>
                취소
              </Button>
            </div>
          </div>
        )}

        {phase.kind === "result" && (
          <QuickResult
            phase={phase}
            onOpenEditor={() => openInEditor(phase)}
            onReset={() => {
              setRefreshNext(true);
              setPhase({ kind: "idle" });
            }}
          />
        )}
      </section>
    </div>
  );
}

export function Card({ n, title, hint, testId, children }: { n: string; title: string; hint: string; testId: string; children: ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" data-testid={testId}>
      <div>
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {n} {title}
        </h2>
        <p className="text-xs text-slate-500">{hint}</p>
      </div>
      {children}
    </section>
  );
}

function LinkRow(props: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  enabled: boolean;
  offHint: string;
  pending: boolean;
  testId: string;
}) {
  return (
    <div className="space-y-1">
      <input
        data-testid={`${props.testId}-url`}
        aria-label="링크"
        className={inputCls}
        placeholder={props.placeholder}
        value={props.value}
        disabled={!props.enabled}
        onChange={(e) => props.onChange(e.target.value)}
      />
      {!props.enabled ? (
        <p className="text-xs text-slate-500" data-testid={`${props.testId}-off`}>
          {props.offHint}
        </p>
      ) : props.pending ? (
        <p className="text-xs text-blue-700 dark:text-blue-300" data-testid={`${props.testId}-pending`}>
          분석하기를 누르면 이 링크에서 가져옵니다
        </p>
      ) : null}
    </div>
  );
}

export function Preview({ doc, empty, testId, onClear }: { doc: ImageDoc | null; empty: string; testId: string; onClear: () => void }) {
  if (!doc)
    return (
      <div className="flex h-44 items-center justify-center rounded border border-dashed border-slate-300 text-sm text-slate-500 dark:border-slate-700" data-testid={`${testId}-empty`}>
        {empty}
      </div>
    );
  return (
    <figure className="space-y-1">
      <img src={doc.url} alt={doc.name} className="h-44 w-full rounded border border-slate-200 bg-slate-50 object-contain dark:border-slate-700 dark:bg-slate-950" data-testid={testId} />
      <figcaption className="flex items-center justify-between text-xs text-slate-500">
        <span className="truncate">
          {doc.name || "이미지"} · {doc.width}×{doc.height}
        </span>
        <button type="button" className="underline" onClick={onClear}>
          빼기
        </button>
      </figcaption>
    </figure>
  );
}

export function FileButton({ accept, label, testId, onFile }: { accept: string; label: string; testId: string; onFile: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button onClick={() => ref.current?.click()}>{label}</Button>
      <input
        ref={ref}
        type="file"
        accept={accept}
        hidden
        data-testid={testId}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
    </>
  );
}

function VideoPicker({ url, busy, onUse, onClose }: { url: string; busy: boolean; onUse: (el: HTMLVideoElement) => void; onClose: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  return (
    <div className="space-y-1" data-testid="quick-video">
      <video ref={ref} src={url} controls muted preload="auto" className="max-h-64 w-full rounded bg-black" data-testid="quick-video-el" />
      <p className="text-xs text-slate-500">결함이 보이는 순간에서 멈추고 아래 버튼을 누르세요. 영상은 보내지 않고 고른 장면 1장만 보냅니다.</p>
      <div className="flex gap-2">
        <Button variant="primary" data-testid="quick-video-use" disabled={busy} onClick={() => ref.current && onUse(ref.current)}>
          이 장면 사용
        </Button>
        <Button variant="ghost" onClick={onClose}>
          영상 닫기
        </Button>
      </div>
    </div>
  );
}

export function QuickResult({ phase, onOpenEditor, onReset }: { phase: Extract<Phase, { kind: "result" }>; onOpenEditor: () => void; onReset: () => void }) {
  const r = phase.response.result;
  if (!r.ok)
    return (
      <div className="space-y-2" data-testid="quick-result">
        <p className="text-sm text-red-700 dark:text-red-300">AI 응답을 쓸 수 없습니다: {r.error}</p>
        <Button onClick={onReset}>닫기</Button>
      </div>
    );
  const mine = r.findings.filter((f) => f.image_id === CAPTURE_ID);
  const boxed = mine.filter((f) => f.box && f.status !== "not_visible");
  return (
    <div className="space-y-3" data-testid="quick-result">
      {r.summary && <p className="text-sm text-slate-700 dark:text-slate-300">{r.summary}</p>}
      <div className="flex flex-col gap-4 md:flex-row">
        <div className="relative w-full max-w-sm shrink-0 self-start">
          <img src={phase.capture.url} alt="분석한 캡쳐" className="w-full rounded border border-slate-200 dark:border-slate-700" />
          {boxed.map((f, i) => (
            <div
              key={i}
              data-testid="quick-box"
              className="absolute border-2"
              style={{
                left: `${f.box!.x * 100}%`,
                top: `${f.box!.y * 100}%`,
                width: `${f.box!.width * 100}%`,
                height: `${f.box!.height * 100}%`,
                borderColor: f.status === "found" ? AI_COLORS.found : AI_COLORS.uncertain,
              }}
            >
              <span className="absolute -top-5 left-0 rounded px-1 text-[11px] text-white" style={{ background: f.status === "found" ? AI_COLORS.found : AI_COLORS.uncertain }}>
                {i + 1}
              </span>
            </div>
          ))}
        </div>
        <ol className="flex-1 space-y-1.5 text-sm" data-testid="quick-findings">
          {mine.map((f, i) => (
            <li key={i} className="flex gap-2">
              <span className="shrink-0 rounded bg-slate-100 px-1.5 text-xs leading-5 dark:bg-slate-800">
                {f.box && f.status !== "not_visible" ? `${boxed.indexOf(f) + 1} · ` : ""}
                {STATUS_TEXT[f.status]}
              </span>
              <span>
                {f.label}
                {f.reason && <span className="text-slate-500"> — {f.reason}</span>}
              </span>
            </li>
          ))}
          {mine.length === 0 && <li className="text-slate-500">다른 곳을 찾지 못했습니다.</li>}
        </ol>
      </div>
      {(r.rejected.length > 0 || r.warnings.length > 0) && (
        <p className="text-xs text-amber-700 dark:text-amber-300">검증에서 버린 항목 {r.rejected.length}개 (좌표 오류 등은 보정하지 않고 버립니다)</p>
      )}
      <div className="flex gap-2">
        <Button variant="primary" data-testid="quick-open-editor" disabled={boxed.length === 0} onClick={onOpenEditor}>
          편집기에서 열기 ({boxed.length}개 표시)
        </Button>
        <Button variant="ghost" onClick={onReset}>
          다시 분석
        </Button>
        {phase.response.cached && <span className="text-xs text-slate-500">이전 결과 재사용(호출 안 함)</span>}
      </div>
    </div>
  );
}
