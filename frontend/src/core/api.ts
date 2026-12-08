/** Thin client for the local FastAPI backend. The editor works without it. */
export interface Health {
  status: string;
  version: string;
  external_ai_enabled: boolean;
  ai_provider: string;
  data_dir: string;
  max_upload_mb: number;
}

export interface ExportResult {
  id: string;
  directory: string;
  original_file: string;
  edited_file: string;
  original_sha256: string;
  edited_sha256: string;
  original_width: number;
  original_height: number;
  integrity_verified: boolean;
}

const CLIENT_HEADER = { "X-DefectLens-Client": "web" };

export async function fetchHealth(signal?: AbortSignal): Promise<Health | null> {
  try {
    const res = await fetch("/api/health", { signal });
    if (!res.ok) return null;
    return (await res.json()) as Health;
  } catch {
    return null;
  }
}

export async function saveExport(params: {
  original: Blob;
  originalName: string;
  edited: Blob;
  editedName: string;
  meta: { ticket?: string; note?: string; annotations: unknown[]; crop?: { x: number; y: number; width: number; height: number } | null };
}): Promise<ExportResult> {
  const form = new FormData();
  form.append("original", params.original, params.originalName || "original");
  form.append("edited", params.edited, params.editedName);
  form.append("meta", JSON.stringify(params.meta));
  const res = await fetch("/api/exports", { method: "POST", body: form, headers: CLIENT_HEADER });
  if (!res.ok) {
    let detail = `${res.status}`;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {
      /* ignore */
    }
    throw new Error(`로컬 저장 실패: ${detail}`);
  }
  return (await res.json()) as ExportResult;
}

// ---------------------------------------------------------------- AI 전송 관문 (/api/ai/*)

export interface AiGateStatus {
  provider: string;
  external: boolean;
  external_enabled: boolean;
  available: boolean;
  reason: string | null;
}

export interface AiPrepareSummary {
  request_hash: string;
  provider: string;
  external: boolean;
  mode: "ticket" | "design" | "spec";
  reference_id: string | null;
  images: { image_id: string; media_type: string; width: number; height: number; bytes: number; sha256: string }[];
  prompt_chars: number;
  /** 제공자가 알려줄 때만 값이 있다. null이면 비용 정보 없음. */
  estimate: unknown | null;
  cached: boolean;
  expires_in_seconds: number;
}

export interface AiAnalyzeResponse {
  provider: string;
  cached: boolean;
  result: import("../modules/ai-analysis/aiResult").AiValidationResult;
}

export interface AiIssue {
  title: string;
  steps: string[];
  expected: string;
  actual: string;
}

async function failDetail(res: Response, what: string): Promise<never> {
  let detail = `${res.status}`;
  try {
    detail = (await res.json()).detail ?? detail;
  } catch {
    /* ignore */
  }
  throw new Error(`${what}: ${detail}`);
}

export async function fetchAiStatus(): Promise<AiGateStatus | null> {
  try {
    const res = await fetch("/api/ai/status");
    return res.ok ? ((await res.json()) as AiGateStatus) : null;
  } catch {
    return null;
  }
}

/** 외부 AI 전송 켜기/끄기가 바뀌었을 때 열린 화면들이 상태를 다시 읽도록 알리는 이벤트 이름. */
export const AI_STATUS_EVENT = "defectlens:ai-status";

/** 외부 AI 전송 켜기/끄기. 서버가 바뀐 상태를 돌려준다. 제공자가 외부가 아니면 409. */
export async function setAiExternal(enabled: boolean): Promise<AiGateStatus> {
  const res = await fetch("/api/ai/external", {
    method: "PUT",
    headers: { ...CLIENT_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) await failDetail(res, "외부 AI 전송 전환 실패");
  const status = (await res.json()) as AiGateStatus;
  window.dispatchEvent(new Event(AI_STATUS_EVENT));
  return status;
}

/** ticket: 캡쳐 + 티켓. design: 기준 시안(referenceId) + 캡쳐 — 표시는 캡쳐에만. spec: 캡쳐 + 기획서 본문. */
export type AiMode = { mode: "ticket" } | { mode: "design"; referenceId: string } | { mode: "spec" };

/** spec = 기획서 본문(시안 비교·기획서 비교에서만). 비어 있으면 보내지 않는다. */
export async function aiPrepare(
  images: { id: string; blob: Blob }[],
  issue: AiIssue,
  mode: AiMode = { mode: "ticket" },
  spec = "",
): Promise<AiPrepareSummary> {
  const form = new FormData();
  for (const img of images) form.append("images", img.blob, `${img.id}.png`);
  const meta = {
    image_ids: images.map((i) => i.id),
    issue,
    mode: mode.mode,
    reference_id: mode.mode === "design" ? mode.referenceId : null,
    spec: mode.mode === "ticket" ? "" : spec,
  };
  form.append("meta", JSON.stringify(meta));
  const res = await fetch("/api/ai/prepare", { method: "POST", body: form, headers: CLIENT_HEADER });
  if (!res.ok) return failDetail(res, "전송 준비 실패");
  return (await res.json()) as AiPrepareSummary;
}

export async function aiAnalyze(requestHash: string, refresh = false): Promise<AiAnalyzeResponse> {
  const res = await fetch("/api/ai/analyze", {
    method: "POST",
    headers: { ...CLIENT_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify({ request_hash: requestHash, confirmed: true, refresh }),
  });
  if (!res.ok) return failDetail(res, "AI 분석 실패");
  return (await res.json()) as AiAnalyzeResponse;
}

// ---------------------------------------------------------------- 링크로 가져오기 (/api/sources/*)

export interface SourcesStatus {
  figma: boolean;
  confluence: boolean;
  confluence_site: string | null;
  max_spec_chars: number;
}

export async function fetchSourcesStatus(): Promise<SourcesStatus | null> {
  try {
    const res = await fetch("/api/sources/status");
    return res.ok ? ((await res.json()) as SourcesStatus) : null;
  } catch {
    return null;
  }
}

/** 피그마 프레임 링크 → PNG. 간단 분석에서 '분석하기'를 누를 때만 부른다(12-07 가져오기 버튼 삭제). */
export async function fetchFigmaFrame(url: string): Promise<{ blob: Blob; name: string }> {
  const res = await fetch("/api/sources/figma", {
    method: "POST",
    headers: { ...CLIENT_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) return failDetail(res, "피그마 가져오기 실패");
  return { blob: await res.blob(), name: res.headers.get("X-Source-Name") ?? "figma.png" };
}

export interface ConfluencePageText {
  page_id: string;
  title: string;
  text: string;
  chars: number;
}

export async function fetchConfluencePage(url: string): Promise<ConfluencePageText> {
  const res = await fetch("/api/sources/confluence", {
    method: "POST",
    headers: { ...CLIENT_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) return failDetail(res, "Confluence 가져오기 실패");
  return (await res.json()) as ConfluencePageText;
}

// ---------------------------------------------------------------- 프로젝트 (/api/projects/*)

export interface Project {
  id: string;
  name: string;
  figma_url: string;
  spec_url: string;
  /** true면 '분석하기' 한 번에 바로 보낸다(보낼 내용 확인 화면 생략). 기본 false */
  skip_confirm: boolean;
}
export type ProjectInput = Omit<Project, "id">;

export interface FigmaScreen {
  node_id: string;
  name: string;
  page: string;
  width: number | null;
  height: number | null;
}

export async function listProjects(): Promise<Project[]> {
  const res = await fetch("/api/projects");
  if (!res.ok) return failDetail(res, "프로젝트 목록 읽기 실패");
  return ((await res.json()) as { projects: Project[] }).projects;
}

export async function saveProject(input: ProjectInput, id?: string): Promise<Project> {
  const res = await fetch(id ? `/api/projects/${id}` : "/api/projects", {
    method: id ? "PUT" : "POST",
    headers: { ...CLIENT_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) return failDetail(res, "프로젝트 저장 실패");
  return (await res.json()) as Project;
}

export async function deleteProject(id: string): Promise<void> {
  const res = await fetch(`/api/projects/${id}`, { method: "DELETE", headers: CLIENT_HEADER });
  if (!res.ok) await failDetail(res, "프로젝트 삭제 실패");
}

export async function fetchProjectScreens(id: string): Promise<FigmaScreen[]> {
  const res = await fetch(`/api/projects/${id}/screens`, { method: "POST", headers: CLIENT_HEADER });
  if (!res.ok) return failDetail(res, "피그마 화면 목록 가져오기 실패");
  return ((await res.json()) as { screens: FigmaScreen[] }).screens;
}

/** 화면 미리보기(작은 PNG) node_id → Blob */
export async function fetchScreenThumbnails(id: string, nodeIds: string[]): Promise<Record<string, Blob>> {
  const res = await fetch(`/api/projects/${id}/thumbnails`, {
    method: "POST",
    headers: { ...CLIENT_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify({ node_ids: nodeIds }),
  });
  if (!res.ok) return failDetail(res, "피그마 미리보기 가져오기 실패");
  const { thumbnails } = (await res.json()) as { thumbnails: Record<string, string> };
  const out: Record<string, Blob> = {};
  for (const [k, b64] of Object.entries(thumbnails)) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    out[k] = new Blob([bytes], { type: "image/png" });
  }
  return out;
}

export async function fetchScreenImage(id: string, nodeId: string): Promise<{ blob: Blob; name: string }> {
  const res = await fetch(`/api/projects/${id}/screens/${encodeURIComponent(nodeId.replace(":", "-"))}/image`, {
    method: "POST",
    headers: CLIENT_HEADER,
  });
  if (!res.ok) return failDetail(res, "피그마 화면 가져오기 실패");
  return { blob: await res.blob(), name: res.headers.get("X-Source-Name") ?? "figma.png" };
}

/** 프로젝트에 넣어 둔 시안 이미지(피그마에서 내보낸 PNG 등). 로컬 파일이라 외부 호출 없음 */
export interface DesignImage {
  id: string;
  name: string;
  width: number;
  height: number;
}

export async function listDesigns(projectId: string): Promise<DesignImage[]> {
  const res = await fetch(`/api/projects/${projectId}/designs`);
  if (!res.ok) return failDetail(res, "시안 목록 읽기 실패");
  return ((await res.json()) as { designs: DesignImage[] }).designs;
}

/** 시안 통째로 교체(다시 넣기) */
export async function putDesigns(projectId: string, files: File[]): Promise<DesignImage[]> {
  const form = new FormData();
  for (const f of files) form.append("files", f, f.webkitRelativePath || f.name);
  const res = await fetch(`/api/projects/${projectId}/designs`, { method: "PUT", body: form, headers: CLIENT_HEADER });
  if (!res.ok) return failDetail(res, "시안 넣기 실패");
  return ((await res.json()) as { designs: DesignImage[] }).designs;
}

export async function fetchDesign(projectId: string, designId: string): Promise<Blob> {
  const res = await fetch(`/api/projects/${projectId}/designs/${designId}`);
  if (!res.ok) return failDetail(res, "시안 읽기 실패");
  return res.blob();
}
