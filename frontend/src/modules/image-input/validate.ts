export type ImageKind = "png" | "jpeg" | "webp" | "gif";

export const MAX_IMAGE_BYTES = 50 * 1024 * 1024;

/** Detect format from magic bytes; the extension / MIME type from the OS is not trusted. */
export function sniffImageKind(bytes: Uint8Array): ImageKind | null {
  const s = (i: number, ...v: number[]) => v.every((b, k) => bytes[i + k] === b);
  if (s(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (s(0, 0xff, 0xd8, 0xff)) return "jpeg";
  if (s(0, 0x52, 0x49, 0x46, 0x46) && s(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  if (s(0, 0x47, 0x49, 0x46, 0x38)) return "gif";
  return null;
}

export type ValidationResult = { ok: true; kind: ImageKind } | { ok: false; reason: string };

export function validateImageBytes(bytes: Uint8Array, size: number): ValidationResult {
  if (size === 0) return { ok: false, reason: "빈 파일입니다." };
  if (size > MAX_IMAGE_BYTES) return { ok: false, reason: `파일이 너무 큽니다. (최대 ${MAX_IMAGE_BYTES / 1024 / 1024}MB)` };
  const kind = sniffImageKind(bytes);
  if (!kind) return { ok: false, reason: "지원하지 않는 형식입니다. PNG, JPEG, WebP, GIF 이미지만 열 수 있습니다." };
  return { ok: true, kind };
}

export function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
