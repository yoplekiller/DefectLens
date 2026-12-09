import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../components/ui";
import {
  aiAnalyze,
  aiPrepare,
  AI_STATUS_EVENT,
  deleteProject,
  fetchAiStatus,
  fetchConfluencePage,
  fetchDesign,
  fetchSourcesStatus,
  figmaSync,
  listDesigns,
  listProjects,
  putDesigns,
  saveProject,
  type AiGateStatus,
  type AiPrepareSummary,
  type DesignMeta,
  type Project,
  type ProjectInput,
  type SourcesStatus,
} from "../core/api";
import type { ModuleInfo } from "../core/modules";
import { findingsToAnnotations } from "../modules/ai-analysis/aiResult";
import { renderForAI } from "../modules/ai-analysis/privacyRender";
import { useWorkspace } from "../modules/annotation-editor/WorkspaceContext";
import { imageFilesFrom, loadImageFile, type ImageDoc } from "../modules/image-input/loadImage";
import { borderBox, CLOSE_MARGIN, mergeSpecPages, rankScreens, recommendSection, type Rgba, type ScreenScore, type SpecPage, type SpecSection } from "../modules/project/match";
import { CAPTURE_ID, FileButton, IMAGE_ACCEPT, inputCls, Preview, QuickResult, REFERENCE_ID, type Phase } from "./QuickAnalysisPage";

const LAST_KEY = "defectlens.lastProject";
const DEFAULT_MAX_SPEC = 20000;
const RANK_WIDTH = 64; // 추천용으로 줄이는 폭(px). 모양 비교에는 이 정도면 충분

interface ScreenItem {
  node_id: string; // 저장된 시안 id(001…)
  name: string;
  width: number;
  height: number;
}

/** 화면 후보 = 프로젝트 폴더에 저장된 시안(피그마에서 불러왔거나 PNG로 넣은 것). 로컬 파일만 읽는다(외부 호출 없음) */
interface Pool {
  screens: ScreenItem[];
  thumbs: Record<string, { url: string; rgba: Rgba }>;
  meta: DesignMeta;
}

async function loadPool(pid: string): Promise<Pool> {
  const { designs, meta } = await listDesigns(pid);
  const pool: Pool = { screens: [], thumbs: {}, meta };
  for (const d of designs) {
    const blob = await fetchDesign(pid, d.id);
    pool.screens.push({ node_id: d.id, name: d.name, width: d.width, height: d.height });
    pool.thumbs[d.id] = { url: URL.createObjectURL(blob), rgba: await toRgba(blob) };
  }
  return pool;
}

/** 이 탭에서 불러온 기획서(Confluence는 호출 제한이 없어 저장하지 않고 필요할 때 다시 가져온다) */
interface Loaded {
  spec: { title: string; text: string; sections: SpecSection[] } | null;
  /** 불러온 기획서 페이지 수(여러 링크일 때 표시용) */
  pages?: number;
  errors: string[];
}

/** 프로젝트의 기획서 링크들(한 줄에 하나) */
export function specUrls(p: Pick<Project, "spec_url">): string[] {
  return p.spec_url
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function when(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * 추천용 작은 회색 비교 이미지. 투명 여백(피그마 그림자 영역)은 잘라내고, 남은 투명은 흰색으로 본다.
 * 2026-12-09 실제 피그마 렌더가 그림자 때문에 사방 48px 투명 여백을 포함 → 검은 테두리로 읽혀 추천이 틀어짐 → 추가.
 */
async function toRgba(blob: Blob, width = RANK_WIDTH): Promise<Rgba> {
  const bmp = await createImageBitmap(blob);
  const { x, y, w: cw, h: ch } = opaqueBox(bmp);
  const w = Math.min(width, cw);
  const h = Math.max(1, Math.round((ch * w) / cw));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, x, y, cw, ch, 0, 0, w, h);
  bmp.close();
  return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

/** 추천용 캡쳐의 '바깥 단색 여백을 뺀' 비교 이미지. 여백이 없으면 null (borderBox 설명 참고) */
async function toTrimmedRgba(blob: Blob, width = RANK_WIDTH): Promise<Rgba | null> {
  const bmp = await createImageBitmap(blob);
  const full = document.createElement("canvas");
  full.width = bmp.width;
  full.height = bmp.height;
  const fctx = full.getContext("2d")!;
  fctx.fillStyle = "#fff";
  fctx.fillRect(0, 0, bmp.width, bmp.height);
  fctx.drawImage(bmp, 0, 0);
  bmp.close();
  const box = borderBox({ width: full.width, height: full.height, data: fctx.getImageData(0, 0, full.width, full.height).data });
  if (!box) return null;
  const w = Math.min(width, box.w);
  const h = Math.max(1, Math.round((box.h * w) / box.w));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(full, box.x, box.y, box.w, box.h, 0, 0, w, h);
  return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

/** 거의 불투명한(알파 ≥ 200) 픽셀이 있는 범위. 전부 투명하면 전체 */
function opaqueBox(bmp: ImageBitmap): { x: number; y: number; w: number; h: number } {
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  let x0 = bmp.width, y0 = bmp.height, x1 = -1, y1 = -1;
  for (let y = 0; y < bmp.height; y++)
    for (let x = 0; x < bmp.width; x++)
      if (d[(y * bmp.width + x) * 4 + 3] >= 200) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? { x: 0, y: 0, w: bmp.width, h: bmp.height } : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * 프로젝트 분석: 피그마 링크·기획서 링크를 프로젝트로 한 번 저장 → '불러오기' 한 번(피그마 화면을 이 컴퓨터에 저장) → 사진만 넣고 '분석하기'.
 * 토큰이 없으면 피그마에서 내보낸 PNG를 직접 넣어도 같은 흐름.
 * 비교할 화면은 캡쳐와 모양이 비슷한 순서로 추천하고(로컬 계산, AI 아님), 기획서 부분은 화면 이름으로 추천한다. 둘 다 바꿀 수 있다.
 */
export function ProjectPage({ onNavigate }: { onNavigate: (id: ModuleInfo["id"]) => void }) {
  const { state, dispatch, style } = useWorkspace();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(() => localStorage.getItem(LAST_KEY));
  const [editing, setEditing] = useState<Project | "new" | null>(null);
  const [sources, setSources] = useState<SourcesStatus | null>(null);
  const [ai, setAi] = useState<AiGateStatus | null | "loading">("loading");
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const [pngs, setPngs] = useState<Record<string, Pool>>({});
  const [loading, setLoading] = useState(false);
  const [capture, setCapture] = useState<ImageDoc | null>(null);
  const [ranking, setRanking] = useState<ScreenScore[] | null>(null);
  const [screenId, setScreenId] = useState<string>(""); // "" = 시안 없이 기획서만
  const [sectionIdx, setSectionIdx] = useState<number>(-1); // -1 = 기획서 전체
  const [sectionTouched, setSectionTouched] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // '다시 분석'을 누른 뒤의 다음 전송은 같은 내용이어도 이전 결과를 쓰지 않고 새로 부른다(12-09: 버튼 이름과 동작이 달랐음)
  const [refreshNext, setRefreshNext] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const project = projects?.find((p) => p.id === currentId) ?? null;
  const data = project ? loaded[project.id] : undefined;
  const png = project ? pngs[project.id] : undefined;
  const hasLinks = !!project && !!(project.figma_url || project.spec_url);
  const pool: Pool = useMemo(() => png ?? { screens: [], thumbs: {}, meta: {} }, [png]);
  const figmaSaved = pool.meta.source === "figma" && pool.screens.length > 0;
  const maxSpec = sources?.max_spec_chars ?? DEFAULT_MAX_SPEC;

  useEffect(() => {
    listProjects()
      .then((ps) => {
        setProjects(ps);
        if (ps.length === 0) setEditing("new");
        // 마지막에 쓴 프로젝트가 없으면(처음·삭제됨) 첫 프로젝트를 고른다 → 열자마자 '불러오기'만 누르면 됨
        else setCurrentId((id) => (id && ps.some((p) => p.id === id) ? id : ps[0].id));
      })
      .catch((e: Error) => {
        setProjects([]);
        setError(e.message);
      });
    const refresh = () => {
      void fetchAiStatus().then(setAi);
      void fetchSourcesStatus().then(setSources);
    };
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener(AI_STATUS_EVENT, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(AI_STATUS_EVENT, refresh);
    };
  }, []);

  useEffect(() => {
    if (currentId) localStorage.setItem(LAST_KEY, currentId);
  }, [currentId]);

  // 프로젝트를 바꾸면 추천·결과는 초기화(캡쳐는 그대로 둔다: 같은 사진을 다른 프로젝트 기준으로 볼 수 있게)
  useEffect(() => {
    setRanking(null);
    setScreenId("");
    setSectionIdx(-1);
    setSectionTouched(false);
    setPhase({ kind: "idle" });
  }, [currentId]);

  const reloadPngs = useCallback(async (pid: string) => {
    try {
      const next = await loadPool(pid);
      setPngs((m) => {
        for (const t of Object.values(m[pid]?.thumbs ?? {})) URL.revokeObjectURL(t.url);
        return { ...m, [pid]: next };
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (currentId && projects?.some((p) => p.id === currentId) && !pngs[currentId]) void reloadPngs(currentId);
  }, [currentId, projects, pngs, reloadPngs]);

  /**
   * 불러오기: 피그마는 아직 저장된 게 없거나 again=true(다시 불러오기)일 때만 부른다 — 무료 요금제 호출 한도 때문.
   * 기획서(Confluence)는 매번 가져온다. 외부 호출이라 사용자가 누를 때만.
   */
  const loadSources = async (p: Project, again = false) => {
    setLoading(true);
    setError(null);
    const next: Loaded = { spec: loaded[p.id]?.spec ?? null, pages: loaded[p.id]?.pages, errors: [] };
    if (p.figma_url && (again || !figmaSaved)) {
      if (!sources?.figma) next.errors.push("피그마 토큰(DEFECTLENS_FIGMA_TOKEN)이 없어 피그마 화면을 불러오지 않았습니다");
      else
        try {
          const r = await figmaSync(p.id);
          if (r.skipped) next.errors.push(`피그마 화면 ${r.skipped}개는 이미지로 만들 수 없어 뺐습니다 (빈 프레임 등)`);
          if (r.truncated) next.errors.push("화면이 많아 앞쪽 60개만 불러왔습니다. 링크를 화면이 있는 페이지·섹션으로 좁히세요");
          await reloadPngs(p.id);
        } catch (e) {
          next.errors.push((e as Error).message);
        }
    }
    const urls = specUrls(p);
    if (urls.length && !again) {
      if (!sources?.confluence) next.errors.push("Confluence 설정이 없어 기획서를 불러오지 않았습니다");
      else {
        const pages: SpecPage[] = [];
        for (const [i, url] of urls.entries())
          try {
            const page = await fetchConfluencePage(url);
            pages.push({ title: page.title, text: page.text });
          } catch (e) {
            next.errors.push(urls.length > 1 ? `기획서 ${i + 1}번째 링크: ${(e as Error).message}` : (e as Error).message);
          }
        next.spec = pages.length ? mergeSpecPages(pages) : null;
        if (pages.length) next.pages = pages.length;
      }
    }
    setLoaded((m) => ({ ...m, [p.id]: next }));
    setLoading(false);
  };

  // 사진(또는 불러온 화면)이 바뀌면 비슷한 화면 순서로 다시 추천
  useEffect(() => {
    let alive = true;
    if (!capture || Object.keys(pool.thumbs).length === 0) {
      setRanking(null);
      return;
    }
    void (async () => {
      const blob = await (await fetch(capture.url)).blob();
      const ranked = rankScreens(
        await toRgba(blob),
        Object.entries(pool.thumbs).map(([id, t]) => ({ id, img: t.rgba })),
        await toTrimmedRgba(blob),
      );
      if (!alive) return;
      setRanking(ranked);
      setScreenId(ranked[0]?.id ?? "");
      setSectionTouched(false);
    })();
    return () => {
      alive = false;
    };
  }, [capture, pool]);

  // 화면이 바뀌면(사용자가 직접 고른 경우가 아니면) 기획서 부분도 화면 이름으로 추천
  const screen = pool.screens.find((s) => s.node_id === screenId) ?? null;
  const sectionPick = useMemo(
    () => (screen && data?.spec ? recommendSection(screen.name, data.spec.sections) : null),
    [screen, data],
  );
  useEffect(() => {
    if (!sectionTouched) setSectionIdx(sectionPick?.index ?? -1);
  }, [sectionPick, sectionTouched]);

  // Ctrl+V로 사진 붙여넣기
  const takeCapture = useCallback(async (f: Blob, name: string) => {
    setError(null);
    setPhase({ kind: "idle" });
    try {
      setCapture(await loadImageFile(f, name));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const [f] = imageFilesFrom(e.clipboardData);
      if (f) void takeCapture(f, f.name || "붙여넣은 사진.png");
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [takeCapture]);

  const specText = data?.spec ? (sectionIdx >= 0 ? data.spec.sections[sectionIdx]?.text ?? "" : data.spec.text).trim() : "";
  const aiReady = ai !== "loading" && !!ai?.available;
  const blocker = !project
    ? "프로젝트를 고르세요"
    : pool.screens.length === 0 && !data?.spec
      ? !hasLinks
        ? "프로젝트 '수정'에서 피그마 링크를 넣으세요"
        : data
          ? "비교할 피그마 화면이나 기획서가 없습니다 — 위 안내를 확인하세요"
          : "먼저 '불러오기'를 누르세요"
      : !capture
        ? "사진을 넣으세요 (파일 열기 또는 Ctrl+V)"
        : !screen && !specText
          ? "비교할 피그마 화면이나 기획서가 없습니다"
          : specText.length > maxSpec
            ? `기획서가 너무 깁니다 (${specText.length.toLocaleString()} / ${maxSpec.toLocaleString()}자) — 기획서 부분을 고르세요`
            : !aiReady
              ? "AI 분석을 쓸 수 없습니다"
              : null;

  const send = async (summary: AiPrepareSummary, cap: ImageDoc) => {
    setPhase({ kind: "busy", text: `${summary.provider}에 보내는 중…` });
    const response = await aiAnalyze(summary.request_hash, refreshNext);
    setRefreshNext(false);
    setPhase({ kind: "result", response, capture: cap });
  };

  const analyze = async () => {
    if (blocker || !project || !capture) return;
    setError(null);
    try {
      const images: { id: string; blob: Blob }[] = [];
      const full = (x: ImageDoc) => ({ x: 0, y: 0, width: x.width, height: x.height });
      if (screen) {
        setPhase({ kind: "busy", text: `"${screen.name}" 화면을 준비하는 중…` });
        const ref = await loadImageFile(await fetchDesign(project.id, screen.node_id), `${screen.name}.png`); // 저장본(피그마 호출 없음)
        images.push({ id: REFERENCE_ID, blob: (await renderForAI(ref, [], full(ref))).blob });
      }
      setPhase({ kind: "busy", text: "보낼 내용을 만드는 중…" });
      images.push({ id: CAPTURE_ID, blob: (await renderForAI(capture, [], full(capture))).blob });
      const summary = await aiPrepare(
        images,
        { title: "", steps: [], expected: "", actual: "" },
        screen ? { mode: "design", referenceId: REFERENCE_ID } : { mode: "spec" },
        specText,
      );
      const label = [screen && `피그마 "${screen.name}"`, specText && `기획서 ${sectionIdx >= 0 ? `"${data!.spec!.sections[sectionIdx].title}"` : "전체"}`]
        .filter(Boolean)
        .join(" + ");
      if (project.skip_confirm) await send(summary, capture);
      else setPhase({ kind: "confirm", summary, label, specChars: specText.length });
    } catch (e) {
      setError((e as Error).message);
      setPhase({ kind: "idle" });
    }
  };

  const openInEditor = (p: Extract<Phase, { kind: "result" }>) => {
    const doc = p.capture;
    if (!state.docs.some((d) => d.id === doc.id)) dispatch({ type: "open", doc });
    const { annotations } = findingsToAnnotations(p.response.result.findings, CAPTURE_ID, { x: 0, y: 0, width: doc.width, height: doc.height }, style);
    for (const a of annotations) dispatch({ type: "edit", id: doc.id, action: { type: "add", annotation: a } });
    dispatch({ type: "activate", id: doc.id });
    onNavigate("image-editor");
  };

  const onSaved = (p: Project, uploaded: boolean, warning?: string) => {
    if (uploaded) void reloadPngs(p.id);
    setError(warning ?? null);
    setProjects((ps) => [...(ps ?? []).filter((x) => x.id !== p.id), p]);
    setLoaded((m) => {
      const { [p.id]: _drop, ...rest } = m; // 링크가 바뀌었을 수 있으니 다시 불러오게
      return rest;
    });
    setCurrentId(p.id);
    setEditing(null);
  };

  const onDeleted = (id: string) => {
    setProjects((ps) => (ps ?? []).filter((x) => x.id !== id));
    if (currentId === id) {
      setCurrentId(null);
      localStorage.removeItem(LAST_KEY);
    }
    setEditing(null);
  };

  const close = ranking && ranking.length > 1 && ranking[0].score - ranking[1].score < CLOSE_MARGIN;
  const scoreOf = (id: string) => ranking?.find((r) => r.id === id)?.score;

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-8" data-testid="project-page">
      <header>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50">프로젝트 분석</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          프로젝트에 피그마·기획서 링크를 한 번 저장하고 '불러오기'를 해 두면, 이후에는 <strong>사진만 넣고 분석하기</strong>를 누르면 됩니다. 틀린 곳에 박스와 이유를 붙입니다.
        </p>
      </header>

      <section className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900" data-testid="project-bar">
        <label className="text-sm font-medium" htmlFor="project-select">
          프로젝트
        </label>
        <select
          id="project-select"
          data-testid="project-select"
          className={`${inputCls} w-auto min-w-48`}
          value={project?.id ?? ""}
          onChange={(e) => setCurrentId(e.target.value || null)}
        >
          <option value="">— 선택 —</option>
          {projects?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <Button data-testid="project-new" onClick={() => setEditing("new")}>
          새 프로젝트
        </Button>
        {project && (
          <>
            <Button data-testid="project-edit" onClick={() => setEditing(project)}>
              수정
            </Button>
            {hasLinks && (!data || (project.figma_url && !figmaSaved)) && (
              <Button variant="primary" data-testid="project-load" disabled={loading} onClick={() => void loadSources(project)}>
                {loading ? "불러오는 중…" : "불러오기"}
              </Button>
            )}
            {project.figma_url && figmaSaved && (
              <Button variant="ghost" data-testid="project-figma-again" disabled={loading} onClick={() => void loadSources(project, true)}>
                피그마 다시 불러오기
              </Button>
            )}
          </>
        )}
        {project && (
          <span className="text-xs text-slate-600 dark:text-slate-400" data-testid="project-loaded">
            시안 {pool.screens.length}장
            {pool.meta.updated_at && ` (${pool.meta.source === "figma" ? "피그마" : "PNG"} ${when(pool.meta.updated_at)})`}
            {data?.spec
              ? ` · 기획서${(data.pages ?? 1) > 1 ? ` ${data.pages}개` : ""} "${data.spec.title}" (부분 ${data.spec.sections.length}개)`
              : project.spec_url
                ? ` · 기획서${specUrls(project).length > 1 ? ` ${specUrls(project).length}개` : ""} 아직 안 불러옴`
                : ""}
            {project.skip_confirm && " · 확인 없이 바로 보냄"}
          </span>
        )}
      </section>

      {editing && (
        <ProjectForm
          key={editing === "new" ? "new" : editing.id}
          initial={editing === "new" ? null : editing}
          pngCount={editing === "new" ? 0 : (pngs[editing.id]?.screens.length ?? 0)}
          sources={sources}
          onSaved={onSaved}
          onDeleted={onDeleted}
          onCancel={() => setEditing(null)}
        />
      )}

      {data?.errors.map((m) => (
        <p key={m} className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200" data-testid="project-load-error">
          {m}
        </p>
      ))}

      {project && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="space-y-2 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" data-testid="project-capture">
            <h2 className="text-sm font-semibold">① 사진</h2>
            <Preview doc={capture} empty="파일 열기 또는 Ctrl+V로 붙여넣기" testId="project-capture-preview" onClear={() => setCapture(null)} />
            <FileButton accept={IMAGE_ACCEPT} label="사진 열기" testId="project-capture-file" onFile={(f) => void takeCapture(f, f.name)} />
          </section>

          <section className="space-y-2 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" data-testid="project-target">
            <h2 className="text-sm font-semibold">② 비교 기준 {ranking && <span className="text-xs font-normal text-slate-500">(사진과 비슷한 화면을 골라 두었습니다 · 틀리면 바꾸세요)</span>}</h2>
            {pool.screens.length > 0 && (
              <div className="flex gap-3">
                <div className="flex-1 space-y-1">
                  <label className="text-xs text-slate-600 dark:text-slate-400" htmlFor="project-screen">
                    피그마 화면
                  </label>
                  <select id="project-screen" data-testid="project-screen" className={inputCls} value={screenId} onChange={(e) => setScreenId(e.target.value)}>
                    <option value="">시안 없이 기획서만</option>
                    {(ranking ? ranking.map((r) => pool.screens.find((s) => s.node_id === r.id)!) : pool.screens).map((s) => (
                      <option key={s.node_id} value={s.node_id}>
                        {s.name}
                        {ranking?.find((r) => r.id === s.node_id)?.shapeMismatch
                          ? " · 모양 다름"
                          : scoreOf(s.node_id) !== undefined
                            ? ` · 닮음 ${Math.round(scoreOf(s.node_id)! * 100)}%`
                            : ""}
                      </option>
                    ))}
                  </select>
                  {close && (
                    <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="project-close">
                      비슷한 화면이 여러 개라 추천이 확실하지 않습니다. 맞는 화면인지 확인하세요.
                    </p>
                  )}
                </div>
                {screen && pool.thumbs[screen.node_id] && (
                  <img src={pool.thumbs[screen.node_id].url} alt={screen.name} className="h-28 rounded border border-slate-200 dark:border-slate-700" data-testid="project-screen-thumb" />
                )}
              </div>
            )}
            {data?.spec && (
              <div className="space-y-1">
                <label className="text-xs text-slate-600 dark:text-slate-400" htmlFor="project-section">
                  기획서 부분
                </label>
                <select
                  id="project-section"
                  data-testid="project-section"
                  className={inputCls}
                  value={sectionIdx}
                  onChange={(e) => {
                    setSectionIdx(Number(e.target.value));
                    setSectionTouched(true);
                  }}
                >
                  <option value={-1}>기획서 전체</option>
                  {data.spec.sections.map((s, i) => (
                    <option key={i} value={i}>
                      {"  ".repeat(s.level - 1)}
                      {s.title}
                    </option>
                  ))}
                </select>
                <p className={`text-xs ${specText.length > maxSpec ? "text-red-700 dark:text-red-300" : "text-slate-500"}`} data-testid="project-spec-count">
                  보낼 기획서 {specText.length.toLocaleString()} / {maxSpec.toLocaleString()}자
                </p>
              </div>
            )}
            {pool.screens.length === 0 && !data?.spec && (
              <p className="text-sm text-slate-500" data-testid="project-no-target">
                {hasLinks
                  ? "'불러오기'를 누르면 피그마 화면을 이 컴퓨터에 저장하고 기획서를 가져옵니다. 피그마는 처음 한 번(또는 시안이 바뀌었을 때)만 부릅니다."
                  : "'수정'에서 피그마 링크를 넣으세요."}
              </p>
            )}
          </section>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/60 dark:text-red-200" data-testid="project-error">
          {error}
        </p>
      )}

      {project && (
        <section className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800" data-testid="project-action">
          {phase.kind === "idle" && (
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" data-testid="project-analyze" disabled={!!blocker} onClick={() => void analyze()}>
                분석하기
              </Button>
              <span className="text-sm text-slate-600 dark:text-slate-400" data-testid="project-plan">
                {blocker ?? (project.skip_confirm ? "누르면 바로 보냅니다" : "누르면 보낼 내용을 먼저 보여줍니다")}
                {!aiReady && ai !== "loading" && ai?.reason ? ` — ${ai.reason}` : ""}
              </span>
            </div>
          )}
          {phase.kind === "busy" && <p className="text-sm text-slate-600 dark:text-slate-300">{phase.text}</p>}
          {phase.kind === "confirm" && (
            <div className="space-y-2" data-testid="project-confirm">
              <p className="text-sm font-medium">
                {phase.summary.external ? "외부 AI" : "AI"}({phase.summary.provider})로 보냅니다 — {phase.label}
              </p>
              <ul className="list-disc pl-5 text-sm text-slate-700 dark:text-slate-300">
                {phase.summary.images.map((img) => (
                  <li key={img.image_id}>
                    {img.image_id === REFERENCE_ID ? "피그마 화면" : "사진"} {img.width}×{img.height}px
                  </li>
                ))}
                {phase.specChars > 0 && <li>기획서 {phase.specChars.toLocaleString()}자</li>}
                <li>가림 처리 없음 — 사진에 개인정보가 있으면 취소하고 "이미지 편집"에서 가린 뒤 보내세요</li>
                {phase.summary.cached &&
                  (refreshNext ? (
                    <li data-testid="project-refresh-note">같은 내용의 이전 결과가 있지만 '다시 분석'이라 새로 부릅니다 (비용 발생)</li>
                  ) : (
                    <li>같은 내용의 이전 결과가 있어 다시 호출하지 않습니다</li>
                  ))}
              </ul>
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  data-testid="project-send"
                  onClick={() =>
                    void send(phase.summary, capture!).catch((e: Error) => {
                      setError(e.message);
                      setPhase({ kind: "idle" });
                    })
                  }
                >
                  보내기
                </Button>
                <Button variant="ghost" onClick={() => setPhase({ kind: "idle" })}>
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
      )}
    </div>
  );
}

function ProjectForm(props: {
  initial: Project | null;
  pngCount: number;
  sources: SourcesStatus | null;
  onSaved: (p: Project, uploaded: boolean, warning?: string) => void;
  onDeleted: (id: string) => void;
  onCancel: () => void;
}) {
  const { initial, sources } = props;
  const [form, setForm] = useState<ProjectInput>(
    initial ? { name: initial.name, figma_url: initial.figma_url, spec_url: initial.spec_url, skip_confirm: initial.skip_confirm } : { name: "", figma_url: "", spec_url: "", skip_confirm: false },
  );
  const [error, setError] = useState<string | null>(null);
  const [armDelete, setArmDelete] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const pick = (list: FileList | null) =>
    setFiles(Array.from(list ?? []).filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name)));
  const set = (k: keyof ProjectInput, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      const p = await saveProject(form, initial?.id);
      if (files.length) {
        try {
          await putDesigns(p.id, files);
        } catch (e) {
          // 프로젝트는 저장됐다 → 목록에 넣고, 이유는 본 화면에 보여준다('수정'에서 다시 넣기)
          props.onSaved(p, false, `프로젝트는 저장했지만 시안을 넣지 못했습니다: ${(e as Error).message} — '수정'에서 다시 넣으세요`);
          return;
        }
      }
      props.onSaved(p, files.length > 0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-4 dark:border-blue-900 dark:bg-blue-950/20"
      data-testid="project-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 className="text-sm font-semibold">{initial ? `"${initial.name}" 수정` : "새 프로젝트"}</h2>
      <Field label="이름" hint="예: 오늘뭐입지 2차">
        <input data-testid="project-name" className={inputCls} value={form.name} maxLength={40} onChange={(e) => set("name", e.target.value)} />
      </Field>
      <Field
        label="피그마 링크"
        hint={`파일·페이지·섹션 링크 — 저장 후 '불러오기' 한 번이면 그 아래 화면들을 이 컴퓨터에 저장합니다${sources && !sources.figma ? " · 지금은 피그마 토큰이 없어 불러올 수 없습니다(아래 PNG 직접 넣기 가능)" : ""}`}
      >
        <input data-testid="project-figma" className={inputCls} placeholder="https://www.figma.com/design/…" value={form.figma_url} onChange={(e) => set("figma_url", e.target.value)} />
      </Field>
      <Field
        label="기획서 링크"
        hint={`Confluence 페이지 — 한 줄에 하나, 여러 개 가능(화면마다 기획서가 나뉘어 있으면 모두 넣으세요, 최대 10개)${sources && !sources.confluence ? " · 지금은 Confluence 설정이 없어 저장만 됩니다" : ""}`}
      >
        <textarea
          data-testid="project-spec"
          className={inputCls}
          rows={Math.min(6, Math.max(2, specUrls(form).length + 1))}
          placeholder={"https://….atlassian.net/wiki/…/pages/…\nhttps://….atlassian.net/wiki/…/pages/… (다음 기획서)"}
          value={form.spec_url}
          onChange={(e) => set("spec_url", e.target.value)}
        />
      </Field>
      <div className="space-y-1" data-testid="project-pngs">
        <span className="text-sm font-medium">또는 피그마 화면 PNG 직접 넣기 (토큰이 없을 때)</span>
        <div className="flex flex-wrap items-center gap-2">
          <label className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800">
            파일 여러 장 선택
            <input type="file" multiple accept="image/png,image/jpeg,image/webp" hidden data-testid="project-png-files" onChange={(e) => pick(e.target.files)} />
          </label>
          <label className="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800">
            폴더 선택
            <input
              type="file"
              hidden
              data-testid="project-png-folder"
              ref={(el) => el?.setAttribute("webkitdirectory", "")}
              onChange={(e) => pick(e.target.files)}
            />
          </label>
          <span className="text-xs text-slate-600 dark:text-slate-400" data-testid="project-png-status">
            {files.length
              ? `${files.length}장 선택 — 저장하면 넣습니다${props.pngCount ? ` (지금 ${props.pngCount}장은 교체)` : ""}`
              : props.pngCount
                ? `지금 ${props.pngCount}장 들어 있음 · 시안이 바뀌면 다시 선택하세요`
                : "아직 없음"}
          </span>
        </div>
        <span className="block text-xs text-slate-500">
          피그마에서 화면들을 선택 → Export → PNG로 내보낸 파일. 파일 이름이 화면 이름이 됩니다. 피그마 링크로 불러오면 이 PNG는 교체됩니다.
        </span>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" data-testid="project-skip-confirm" className="mt-1" checked={form.skip_confirm} onChange={(e) => set("skip_confirm", e.target.checked)} />
        <span>
          확인 화면 없이 바로 보내기
          <span className="block text-xs text-slate-500">켜면 '분석하기' 한 번에 AI로 보냅니다. 보낼 내용(사진·피그마 화면·기획서)을 매번 확인하지 않으므로 개인정보가 없는 프로젝트에서만 켜세요.</span>
        </span>
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300" data-testid="project-form-error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" type="submit" data-testid="project-save" disabled={saving}>
          {saving ? "저장하는 중…" : "저장"}
        </Button>
        <Button variant="ghost" type="button" onClick={props.onCancel}>
          취소
        </Button>
        {initial && (
          <Button
            variant="ghost"
            type="button"
            data-testid="project-delete"
            onClick={() => {
              if (!armDelete) return setArmDelete(true);
              void deleteProject(initial.id)
                .then(() => props.onDeleted(initial.id))
                .catch((e: Error) => setError(e.message));
            }}
          >
            {armDelete ? "한 번 더 누르면 삭제" : "삭제"}
          </Button>
        )}
      </div>
    </form>
  );
}

function Field({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      {children}
      <span className="block text-xs text-slate-500">{hint}</span>
    </label>
  );
}
