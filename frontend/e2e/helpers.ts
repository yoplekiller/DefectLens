import { expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const fixture = (name: string) => path.join(here, "fixtures", name);
export const PORTRAIT = fixture("phone-portrait.png");
export const LANDSCAPE = fixture("desktop-landscape.jpg");
export const NOT_IMAGE = fixture("not-an-image.png");

export async function openEditor(page: Page) {
  await page.goto("/#image-editor");
  await expect(page.getByRole("toolbar", { name: "편집 도구" })).toBeVisible();
}

export async function uploadImage(page: Page, file = PORTRAIT) {
  await page.getByTestId("file-input").setInputFiles(file);
  await expect(page.getByTestId("image-dimensions")).toBeVisible();
  await expect(page.locator("[data-testid=editor-canvas] canvas").first()).toBeVisible();
}

/** Paste an image exactly like Ctrl+V with an image on the clipboard would. */
export async function pasteImage(page: Page, file = PORTRAIT) {
  const b64 = fs.readFileSync(file).toString("base64");
  await page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const f = new File([bytes], "image.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(f);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  }, b64);
}

export async function canvasBox(page: Page) {
  const box = await page.getByTestId("editor-canvas").boundingBox();
  if (!box) throw new Error("canvas not visible");
  return box;
}

/** Drag on the canvas, coordinates relative to the canvas center. */
export async function dragOnCanvas(page: Page, from: [number, number], to: [number, number]) {
  const b = await canvasBox(page);
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  await page.mouse.move(cx + from[0], cy + from[1]);
  await page.mouse.down();
  await page.mouse.move(cx + (from[0] + to[0]) / 2, cy + (from[1] + to[1]) / 2, { steps: 4 });
  await page.mouse.move(cx + to[0], cy + to[1], { steps: 4 });
  await page.mouse.up();
}

export async function clickOnCanvas(page: Page, at: [number, number]) {
  const b = await canvasBox(page);
  await page.mouse.click(b.x + b.width / 2 + at[0], b.y + b.height / 2 + at[1]);
}

export const items = (page: Page) => page.getByTestId("annotation-item");

export async function readProps(page: Page) {
  const v = async (id: string) => Number(await page.getByTestId(id).inputValue());
  return { x: await v("prop-x"), y: await v("prop-y"), w: await v("prop-w"), h: await v("prop-h") };
}

export async function setProps(page: Page, p: Partial<Record<"x" | "y" | "w" | "h", number>>) {
  for (const [k, val] of Object.entries(p)) await page.getByTestId(`prop-${k}`).fill(String(val));
}

/** Decode an image (bytes) in the browser and sample pixels. */
export async function inspectImage(page: Page, bytes: Buffer, points: [number, number][], mime = "image/png") {
  return page.evaluate(
    async ({ b64, pts, type }) => {
      const blob = await (await fetch(`data:${type};base64,${b64}`)).blob();
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      return {
        width: bmp.width,
        height: bmp.height,
        pixels: pts.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3))),
      };
    },
    { b64: bytes.toString("base64"), pts: points, type: mime },
  );
}

/** 원본 픽셀 좌표로 캔버스 위를 드래그(화면 맞춤 상태: 이미지가 캔버스 가운데, 축척은 확대 비율 표시에서 읽음). */
export async function dragOnImage(page: Page, img: { width: number; height: number }, from: [number, number], to: [number, number]) {
  const scale = Number((await page.getByTestId("zoom-level").textContent())!.replace("%", "")) / 100;
  const off = ([x, y]: [number, number]): [number, number] => [(x - img.width / 2) * scale, (y - img.height / 2) * scale];
  await dragOnCanvas(page, off(from), off(to));
}

/** 오른쪽 패널의 자르기 정보 → {x,y,width,height} 또는 null */
export async function readCrop(page: Page) {
  const t = (await page.getByTestId("crop-info").textContent()) ?? "";
  const m = t.match(/(\d+) × (\d+)px \(위치 (\d+), (\d+)\)/);
  return m ? { width: Number(m[1]), height: Number(m[2]), x: Number(m[3]), y: Number(m[4]) } : null;
}
