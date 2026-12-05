/**
 * 정상 화면 비교: 브라우저 안에서만 계산하고, 결과는 결함 화면에 편집 가능한 박스로 추가된다.
 * 픽스처: phone-portrait.png(정상) / phone-portrait-defect.png(토스트 x100~440,y900~960 + 상태바 시계 변경)
 */
import { expect, test } from "@playwright/test";
import { LANDSCAPE, PORTRAIT, fixture, items, openEditor, readProps, uploadImage } from "./helpers";

const DEFECT = fixture("phone-portrait-defect.png");

test("E2E-17 정상·결함 화면 비교 → 상태바 무시, 토스트 영역만 찾아 박스로 추가, 요청 0건", async ({ page }) => {
  await openEditor(page);
  await uploadImage(page, PORTRAIT);
  await uploadImage(page, DEFECT); // 마지막에 연 이미지 = 결함 화면(현재 선택)
  await page.getByTestId("nav-ai-analysis").click();

  const panel = page.getByTestId("compare-panel");
  await expect(panel.getByTestId("compare-target")).toContainText("phone-portrait-defect.png (540×1170)");
  await expect(panel.getByTestId("compare-base")).toContainText("phone-portrait.png (540×1170)");

  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));

  // 상태바 무시(기본) → 토스트 1곳
  await panel.getByTestId("compare-run").click();
  await expect(panel.getByTestId("compare-count")).toContainText("달라진 영역 1곳");

  // 상태바 무시 끄면 시계 변경까지 2곳
  await panel.getByTestId("compare-ignore-bar").uncheck();
  await panel.getByTestId("compare-run").click();
  await expect(panel.getByTestId("compare-count")).toContainText("달라진 영역 2곳");
  await panel.getByTestId("compare-ignore-bar").check();
  await panel.getByTestId("compare-run").click();
  await expect(panel.getByTestId("compare-count")).toContainText("달라진 영역 1곳");
  expect(requests).toEqual([]); // 비교는 네트워크를 쓰지 않음

  await panel.getByTestId("compare-add").click();
  await expect(panel.getByTestId("compare-added")).toContainText("1개");

  await page.getByTestId("nav-image-editor").click();
  await expect(items(page)).toHaveCount(1);
  await expect(items(page).first()).toContainText("비교");
  await items(page).first().click();
  // 토스트(100,900)-(440,960) = 341×61, 여백 3px
  expect(await readProps(page)).toEqual({ x: 97, y: 897, w: 347, h: 67 });
  await page.keyboard.press("Delete");
  await expect(items(page)).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(items(page)).toHaveCount(1);
});

test("E2E-18 크기가 다른 화면끼리는 늘려서 맞추지 않고 이유를 보여준다", async ({ page }) => {
  await openEditor(page);
  await uploadImage(page, PORTRAIT);
  await uploadImage(page, LANDSCAPE);
  await page.getByTestId("nav-ai-analysis").click();
  await page.getByTestId("compare-run").click();
  await expect(page.getByTestId("compare-error")).toContainText("이미지 크기가 다릅니다");
  await expect(page.getByTestId("compare-result")).toHaveCount(0);
});

test("E2E-19 이미지가 1장뿐이면 두 장을 열라고 안내한다", async ({ page }) => {
  await openEditor(page);
  await uploadImage(page, PORTRAIT);
  await page.getByTestId("nav-ai-analysis").click();
  await expect(page.getByTestId("compare-need-images")).toBeVisible();
  await expect(page.getByTestId("compare-run")).toHaveCount(0);
});
