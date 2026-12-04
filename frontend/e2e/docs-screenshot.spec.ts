import { test } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clickOnCanvas, dragOnCanvas, items, openEditor, setProps, uploadImage } from "./helpers";

// Opt-in: DOCS_SCREENSHOT=1 npx playwright test docs-screenshot
// Writes README screenshots from the SYNTHETIC fixture image.
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs/images");

test.skip(!process.env.DOCS_SCREENSHOT, "docs screenshots are opt-in");

for (const theme of ["light", "dark"] as const) {
  test(`capture editor (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("defectlens.theme", t), theme);
    await openEditor(page);
    await uploadImage(page);
    await page.getByTestId("tool-rect").click();
    await dragOnCanvas(page, [-50, -50], [50, 50]);
    await setProps(page, { x: 24, y: 290, w: 492, h: 130 });
    await page.getByTestId("annotation-text").fill("150,000원 상품 뒤에 130,000원 상품이 노출됨 (가격 낮은순 정렬)");
    await page.getByTestId("tool-arrow").click();
    await dragOnCanvas(page, [160, -40], [90, -60]);
    await page.getByTestId("tool-number").click();
    await clickOnCanvas(page, [-170, -90]);
    await page.getByTestId("annotation-text").fill("정렬 기준 버튼");
    await page.getByTestId("tool-mosaic").click();
    await dragOnCanvas(page, [-130, 140], [-60, 210]);
    await items(page).first().click();
    await page.screenshot({ path: path.join(out, `editor-${theme}.png`) });
  });
}
