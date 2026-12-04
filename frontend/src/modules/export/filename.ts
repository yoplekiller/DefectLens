/**
 * Evidence file name: [OS]_[Device]_[Ticket]_[YYYYMMDD_HHMMSS].[ext]
 * Unknown parts are omitted, never guessed.
 * e.g. AOS_GalaxyS24_PROJ-123_20261205_153000.png
 */
export interface FilenameParts {
  os?: string | null;
  device?: string | null;
  ticket?: string | null;
  prefix?: string;
  date?: Date;
  ext?: "png" | "jpg";
}

export function sanitizePart(value: string): string {
  return value
    .replace(/[\\/:*?"<>|\s]+/g, "")
    .replace(/[^0-9A-Za-z가-힣._-]/g, "")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 40);
}

export function timestamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function buildEvidenceFilename(parts: FilenameParts): string {
  const segments = [parts.os, parts.device, parts.ticket]
    .map((s) => (s ? sanitizePart(s) : ""))
    .filter(Boolean);
  if (segments.length === 0) segments.push(parts.prefix ?? "DefectLens");
  segments.push(timestamp(parts.date ?? new Date()));
  return `${segments.join("_")}.${parts.ext ?? "png"}`;
}
