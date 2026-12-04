import { newId } from "../annotation-editor/model";
import { toHex, validateImageBytes, type ImageKind } from "./validate";

/** An opened image. `blob` is the untouched original; nothing in the app ever writes to it. */
export interface ImageDoc {
  id: string;
  name: string;
  blob: Blob;
  url: string;
  element: HTMLImageElement;
  width: number;
  height: number;
  kind: ImageKind;
  size: number;
  sha256: string | null;
  openedAt: Date;
}

export class ImageLoadError extends Error {}

function decode(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new ImageLoadError("이미지를 해석할 수 없습니다. 파일이 손상되었을 수 있습니다."));
    img.src = url;
  });
}

async function sha256(buf: ArrayBuffer): Promise<string | null> {
  // crypto.subtle exists only in secure contexts (localhost / https).
  if (!globalThis.crypto?.subtle) return null;
  return toHex(await crypto.subtle.digest("SHA-256", buf));
}

export async function loadImageFile(file: Blob, name?: string): Promise<ImageDoc> {
  const buf = await file.arrayBuffer();
  const check = validateImageBytes(new Uint8Array(buf, 0, Math.min(16, buf.byteLength)), file.size);
  if (!check.ok) throw new ImageLoadError(check.reason);
  const url = URL.createObjectURL(file);
  try {
    const element = await decode(url);
    return {
      id: newId("img"),
      name: name ?? (file instanceof File ? file.name : "") ?? "",
      blob: file,
      url,
      element,
      width: element.naturalWidth,
      height: element.naturalHeight,
      kind: check.kind,
      size: file.size,
      sha256: await sha256(buf),
      openedAt: new Date(),
    };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/** Image files from a paste / drop DataTransfer. */
export function imageFilesFrom(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file") {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  if (files.length === 0) files.push(...Array.from(data.files ?? []));
  return files;
}
