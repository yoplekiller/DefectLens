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
  mode: "ticket" | "design";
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

/** ticket: 캡쳐 + 티켓. design: 기준 시안(referenceId) + 캡쳐 — 표시는 캡쳐에만. */
export type AiMode = { mode: "ticket" } | { mode: "design"; referenceId: string };

export async function aiPrepare(images: { id: string; blob: Blob }[], issue: AiIssue, mode: AiMode = { mode: "ticket" }): Promise<AiPrepareSummary> {
  const form = new FormData();
  for (const img of images) form.append("images", img.blob, `${img.id}.png`);
  const meta = { image_ids: images.map((i) => i.id), issue, mode: mode.mode, reference_id: mode.mode === "design" ? mode.referenceId : null };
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
