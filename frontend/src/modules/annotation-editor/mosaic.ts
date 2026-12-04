/**
 * Builds a pixelated copy of the whole image once. A mosaic annotation just shows
 * the matching crop of this canvas, so the original pixels are never altered and
 * the hidden content is not recoverable from the exported image.
 */
const cache = new WeakMap<HTMLImageElement, HTMLCanvasElement>();

export function mosaicBlockSize(imageWidth: number): number {
  return Math.max(8, Math.round(imageWidth / 60));
}

export function pixelatedCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const hit = cache.get(img);
  if (hit) return hit;
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const block = mosaicBlockSize(w);
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.ceil(w / block));
  small.height = Math.max(1, Math.ceil(h / block));
  const sctx = small.getContext("2d")!;
  sctx.imageSmoothingEnabled = true;
  sctx.drawImage(img, 0, 0, small.width, small.height);
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const octx = out.getContext("2d")!;
  octx.imageSmoothingEnabled = false;
  octx.drawImage(small, 0, 0, small.width * block, small.height * block);
  cache.set(img, out);
  return out;
}
