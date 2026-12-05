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
  meta: { ticket?: string; note?: string; annotations: unknown[] };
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
