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

test("E2E-20 미리보기에서 드래그한 영역은 비교에서 빠지고, 지우면 다시 잡힌다", async ({ page }) => {
  // 미리보기 전체가 화면 안에 들어오도록(마우스 이벤트는 보이는 영역에서만 동작)
  await page.setViewportSize({ width: 1280, height: 2000 });
  await openEditor(page);
  await uploadImage(page, PORTRAIT);
  await uploadImage(page, DEFECT);
  await page.getByTestId("nav-ai-analysis").click();
  const panel = page.getByTestId("compare-panel");
  await panel.getByTestId("compare-ignore-bar").uncheck(); // 상태바 기본 무시를 끄고 직접 지정으로만 확인

  await panel.getByTestId("compare-run").click();
  await expect(panel.getByTestId("compare-count")).toContainText("달라진 영역 2곳");
  await expect(panel.getByTestId("compare-found-region")).toHaveCount(2);

  // 위쪽 AI 패널이 상태 응답을 받아 다시 그려진 뒤에 위치를 잰다(그 전에 재면 패널 높이 변화로 미리보기가 밀림 — 2026-12-06 간헐 실패 원인)
  await expect(page.getByTestId("ai-status-loading")).toHaveCount(0);
  await expect(page.getByTestId("ai-unavailable").or(page.getByTestId("ai-send-panel"))).toBeVisible();

  // 미리보기 축척 = min(320/540, 520/1170) = 0.444… 시계(440~520, 12~32) → 미리보기 약 (196~231, 5~14)
  const preview = panel.getByTestId("compare-preview");
  const box = (await preview.boundingBox())!;
  const drag = async (from: [number, number], to: [number, number]) => {
    // 미리보기가 밀리지 않아야 한다(영역 추가 시 위쪽 버튼이 생기며 밀리던 문제의 회귀 확인)
    expect(await preview.boundingBox()).toEqual(box);
    await page.mouse.move(box.x + from[0], box.y + from[1]);
    await page.mouse.down();
    await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 4 });
    await page.mouse.up();
  };
  await drag([190, 2], [236, 20]);
  await expect(panel.getByTestId("compare-ignore-region")).toHaveCount(1);
  await expect(panel.getByTestId("compare-ignore-count")).toContainText("1개");
  await expect(panel.getByTestId("compare-result")).toHaveCount(0); // 조건이 바뀌면 이전 결과는 지움

  await panel.getByTestId("compare-run").click();
  await expect(panel.getByTestId("compare-count")).toContainText("달라진 영역 1곳");

  // 클릭 수준의 드래그는 영역을 만들지 않음
  await drag([100, 300], [101, 301]);
  await expect(panel.getByTestId("compare-ignore-region")).toHaveCount(1);

  // 토스트(100~440, 900~960)도 무시 → 차이 없음
  await drag([40, 396], [200, 430]);
  await panel.getByTestId("compare-run").click();
  await expect(panel.getByTestId("compare-none")).toBeVisible();

  // 시계 무시 영역만 삭제 → 시계만 다시 잡힘
  await panel.getByTestId("compare-ignore-remove").first().click();
  await panel.getByTestId("compare-run").click();
  await expect(panel.getByTestId("compare-count")).toContainText("달라진 영역 1곳");
  await expect(panel.getByTestId("compare-found-region")).toHaveCount(1);
  const found = (await panel.getByTestId("compare-found-region").boundingBox())!;
  expect(found.y - box.y).toBeLessThan(20); // 남은 차이는 화면 맨 위(시계)

  await panel.getByTestId("compare-ignore-clear").click();
  await expect(panel.getByTestId("compare-ignore-region")).toHaveCount(0);
  await expect(panel.getByTestId("compare-ignore-clear")).toBeDisabled();
});
