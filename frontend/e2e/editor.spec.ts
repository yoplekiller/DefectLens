import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  LANDSCAPE,
  NOT_IMAGE,
  PORTRAIT,
  clickOnCanvas,
  dragOnCanvas,
  inspectImage,
  items,
  openEditor,
  pasteImage,
  readProps,
  setProps,
  uploadImage,
} from "./helpers";

const RED = [239, 68, 68];
const close = (a: number[], b: number[], tol = 12) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

test("E2E-01 미구현 모듈은 '준비 중'으로 표시되고 동작하는 척하지 않는다", async ({ page }) => {
  await page.goto("/#home");
  for (const id of ["evidence-bridge", "video-editor", "evidence-manager"]) {
    await expect(page.getByTestId(`nav-${id}`)).toContainText("준비 중");
  }
  await expect(page.getByTestId("nav-image-editor")).not.toContainText("준비 중");
  await page.getByTestId("nav-video-editor").click();
  const planned = page.getByTestId("planned-page");
  await expect(planned).toContainText("아직 구현되지 않았습니다");
  await expect(planned.getByRole("button")).toHaveCount(0);
});

test("E2E-02 Ctrl+V 붙여넣기로 이미지를 연다 (AI API Key 없이)", async ({ page }) => {
  await openEditor(page);
  await pasteImage(page);
  await expect(page.getByTestId("image-dimensions")).toContainText("540 × 1170px");
  await expect(page.getByTestId("image-list").locator("li")).toHaveCount(1);
});

test("E2E-03 박스·화살표·번호·텍스트 추가, 수정, 삭제, Undo/Redo", async ({ page }) => {
  await openEditor(page);
  await uploadImage(page);

  await page.getByTestId("tool-rect").click();
  await dragOnCanvas(page, [-120, -150], [60, -60]);
  await page.getByTestId("tool-arrow").click();
  await dragOnCanvas(page, [100, 100], [20, -40]);
  await page.getByTestId("tool-number").click();
  await clickOnCanvas(page, [-150, 50]);
  await page.getByTestId("tool-text").click();
  await clickOnCanvas(page, [-100, 150]);
  // text tool focuses the text field immediately
  await expect(page.getByTestId("annotation-text")).toBeFocused();
  await page.keyboard.type("정렬 오류");
  await expect(items(page)).toHaveCount(4);
  await expect(items(page).nth(3)).toContainText("정렬 오류");
  await expect(items(page).nth(2)).toContainText("번호 1");

  // edit: description + exact position of the rectangle
  await items(page).nth(0).click();
  await page.getByTestId("annotation-text").fill("150,000원 상품 뒤에 130,000원 상품이 노출됨");
  await setProps(page, { x: 40, y: 300, w: 200, h: 80 });
  await expect(items(page).nth(0)).toContainText("130,000원");
  expect(await readProps(page)).toEqual({ x: 40, y: 300, w: 200, h: 80 });

  // delete via keyboard (focus on the list item, not a text field)
  await items(page).nth(1).click();
  await page.keyboard.press("Delete");
  await expect(items(page)).toHaveCount(3);
  await expect(page.locator("[data-kind=arrow]")).toHaveCount(0);

  await page.keyboard.press("Control+z");
  await expect(items(page)).toHaveCount(4);
  await expect(page.locator("[data-kind=arrow]")).toHaveCount(1);
  await page.keyboard.press("Control+y");
  await expect(items(page)).toHaveCount(3);

  // delete button on the properties panel
  await items(page).nth(0).click();
  await page.getByTestId("delete-selected").click();
  await expect(items(page)).toHaveCount(2);
});

test("E2E-04 PNG 저장: 원본 해상도 유지 + 표시 합성 + 하단 설명 영역", async ({ page }) => {
  await openEditor(page);
  await uploadImage(page);
  await dragOnCanvas(page, [-50, -50], [50, 50]);
  await setProps(page, { x: 100, y: 200, w: 200, h: 100 });
  await expect(page.getByTestId("prop-h")).toHaveValue("100");

  // legend off: same size as original, red stroke on the edge, untouched inside
  await page.getByTestId("legend-toggle").uncheck();
  // Even while viewing the original, export must contain the marks.
  await page.getByTestId("toggle-original").click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save-image").click()]);
  expect(dl.suggestedFilename()).toMatch(/^DefectLens_\d{8}_\d{6}\.png$/);
  const bytes = fs.readFileSync(await dl.path());
  const info = await inspectImage(page, bytes, [
    [100, 250], // left edge of the box (stroke)
    [200, 250], // inside the box: original pixel (white product card)
    [30, 30], // header, unaffected
  ]);
  expect([info.width, info.height]).toEqual([540, 1170]);
  expect(close(info.pixels[0], RED)).toBe(true);
  expect(info.pixels[1]).toEqual([255, 255, 255]);
  expect(info.pixels[2]).toEqual([37, 99, 235]);

  // legend on + description: taller image, original area unchanged
  await page.getByTestId("toggle-original").click();
  await page.getByTestId("annotation-item").first().click();
  await page.getByTestId("annotation-text").fill("가격 정렬 오류");
  await page.getByTestId("legend-toggle").check();
  await page.getByTestId("ticket-input").fill("PROJ-123");
  const [dl2] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save-image").click()]);
  expect(dl2.suggestedFilename()).toMatch(/^PROJ-123_\d{8}_\d{6}\.png$/);
  const info2 = await inspectImage(page, fs.readFileSync(await dl2.path()), [[30, 30]]);
  expect(info2.width).toBe(540);
  expect(info2.height).toBeGreaterThan(1170);
  expect(info2.pixels[0]).toEqual([37, 99, 235]);
});

test("E2E-05 편집 결과를 이미지 자체로 클립보드에 복사한다", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEditor(page);
  await uploadImage(page);
  await dragOnCanvas(page, [-40, -40], [40, 40]);
  await page.getByTestId("legend-toggle").uncheck();
  await page.getByTestId("copy-image").click();
  await expect(page.getByTestId("status")).toContainText("클립보드에 복사");
  const result = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const blob = await item.getType("image/png");
    const bmp = await createImageBitmap(blob);
    return { types: item.types, width: bmp.width, height: bmp.height };
  });
  expect(result.types).toContain("image/png");
  expect([result.width, result.height]).toEqual([540, 1170]);
});

test("E2E-06 로컬 보관: 원본이 바이트 단위로 동일하게 보존된다", async ({ page }) => {
  await openEditor(page);
  await uploadImage(page);
  await expect(page.getByTestId("backend-indicator")).toContainText("연결됨");
  await dragOnCanvas(page, [-40, -40], [40, 40]);
  await page.getByTestId("ticket-input").fill("PROJ-777");
  await page.getByTestId("save-local").click();
  const status = page.getByTestId("status");
  await expect(status).toContainText("원본 SHA-256 일치");
  const dir = (await status.textContent())!.split("일치): ")[1].trim();
  expect(dir.startsWith(process.env.DL_E2E_DATA!)).toBe(true);
  expect(fs.readFileSync(path.join(dir, "original.png")).equals(fs.readFileSync(PORTRAIT))).toBe(true);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf-8"));
  expect(meta.ticket).toBe("PROJ-777");
  expect(meta.original.width).toBe(540);
  const anns = JSON.parse(fs.readFileSync(path.join(dir, "annotations.json"), "utf-8"));
  expect(anns).toHaveLength(1);
  expect(fs.existsSync(path.join(dir, "edited.png"))).toBe(true);
});

test("E2E-07 확장자만 png인 텍스트 파일은 거부하고 명확한 오류를 보여준다", async ({ page }) => {
  await openEditor(page);
  await page.getByTestId("file-input").setInputFiles(NOT_IMAGE);
  await expect(page.getByRole("alert")).toContainText("지원하지 않는 형식");
  await expect(page.getByTestId("image-list").locator("li")).toHaveCount(0);
});

test("E2E-08 확대 상태에서 그려도 원본 좌표로 정확히 기록된다 (가로 JPEG)", async ({ page }) => {
  await openEditor(page);
  await uploadImage(page, LANDSCAPE);
  await expect(page.getByTestId("image-dimensions")).toContainText("1600 × 900px");
  await page.keyboard.press("1"); // 100%
  await expect(page.getByTestId("zoom-level")).toHaveText("100%");
  await dragOnCanvas(page, [0, 0], [100, 60]);
  const at100 = await readProps(page);
  expect(at100.w).toBeGreaterThanOrEqual(99);
  expect(at100.w).toBeLessThanOrEqual(101);
  expect(at100.h).toBeGreaterThanOrEqual(59);
  expect(at100.h).toBeLessThanOrEqual(61);

  // zooming must not move existing marks
  await page.getByTitle("확대 (+)").click();
  await page.getByTitle("확대 (+)").click();
  await expect(page.getByTestId("zoom-level")).toHaveText("156%");
  await page.getByTestId("annotation-item").first().click();
  expect(await readProps(page)).toEqual(at100);

  // the same 100px screen drag at 156% is ~64 image px
  await page.getByTestId("tool-rect").click();
  await dragOnCanvas(page, [-200, -150], [-100, -90]);
  const zoomed = await readProps(page);
  expect(Math.abs(zoomed.w - 100 / 1.5625)).toBeLessThanOrEqual(1.5);
});

test("E2E-09 외부 AI 비활성 상태에서 외부 네트워크 호출이 없다", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!["127.0.0.1", "localhost"].includes(u.hostname) && !["data:", "blob:"].includes(u.protocol)) external.push(r.url());
  });
  await openEditor(page);
  await uploadImage(page);
  await dragOnCanvas(page, [-40, -40], [40, 40]);
  await page.getByTestId("legend-toggle").uncheck();
  await Promise.all([page.waitForEvent("download"), page.getByTestId("save-image").click()]);
  await page.getByTestId("save-local").click();
  await expect(page.getByTestId("status")).toContainText("SHA-256 일치");
  expect(external).toEqual([]);
});

test("E2E-10 여러 이미지를 열고 이미지별로 표시가 분리된다", async ({ page }) => {
  await openEditor(page);
  await page.getByTestId("file-input").setInputFiles([PORTRAIT, LANDSCAPE]);
  await expect(page.getByTestId("image-list").locator("li")).toHaveCount(2);
  await dragOnCanvas(page, [-40, -40], [40, 40]); // on landscape (last opened)
  await expect(items(page)).toHaveCount(1);
  await page.getByTestId("image-list").locator("li").first().getByRole("button").first().click();
  await expect(page.getByTestId("image-dimensions")).toContainText("540 × 1170px");
  await expect(items(page)).toHaveCount(0);
});

test("E2E-11 (회귀) 이미지 바깥을 클릭/드래그해도 표시는 이미지 안에 생성된다", async ({ page }) => {
  await openEditor(page);
  await uploadImage(page); // 540x1170 fitted -> lots of empty space left/right of the image
  await page.getByTestId("tool-number").click();
  await clickOnCanvas(page, [-300, 0]); // inside the canvas, left of the image
  await items(page).first().click();
  const badge = await readProps(page);
  expect(badge.x).toBeGreaterThanOrEqual(0);
  expect(badge.x + badge.w).toBeLessThanOrEqual(540);

  await page.getByTestId("tool-arrow").click();
  await dragOnCanvas(page, [-300, -100], [0, 0]); // tail starts outside the image
  await items(page).nth(1).click();
  const arrow = await readProps(page);
  expect(arrow.x).toBe(0);
});
test("E2E-12 티켓 본문을 붙여넣으면 재현 절차·기대·실제 결과로 나뉘고, AI 버튼·외부 요청은 없다", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!["127.0.0.1", "localhost"].includes(u.hostname) && !["data:", "blob:"].includes(u.protocol)) external.push(r.url());
  });
  await page.goto("/#home");
  await expect(page.getByTestId("nav-ai-analysis")).not.toContainText("준비 중");
  await page.getByTestId("nav-ai-analysis").click();
  const body = page.getByTestId("ticket-body");
  await body.fill(
    ["PROJ-123 로그인 오류", "h3. 재현 절차", "# 앱 실행", "# 로그인 버튼 탭", "환경: iOS 17.2", "*기대 결과*", "메인 화면 이동", "실제 결과: 흰 화면"].join("\n"),
  );
  await page.getByTestId("parse-ticket").click();
  await expect(page.getByTestId("field-steps")).toHaveValue("앱 실행\n로그인 버튼 탭");
  await expect(page.getByTestId("field-expected")).toHaveValue("메인 화면 이동");
  await expect(page.getByTestId("field-actual")).toHaveValue("흰 화면");
  await expect(page.getByTestId("field-unparsed")).toHaveValue("PROJ-123 로그인 오류\n환경: iOS 17.2");
  await expect(page.getByTestId("parse-message")).toContainText("재현 절차 2단계");

  // 사용자가 고친 값은 다른 메뉴에 갔다 와도 남는다
  await page.getByTestId("field-expected").fill("메인 화면으로 이동해야 함");
  await page.getByTestId("nav-image-editor").click();
  await page.getByTestId("nav-ai-analysis").click();
  await expect(page.getByTestId("field-expected")).toHaveValue("메인 화면으로 이동해야 함");

  // 헤더 없는 본문은 추측해서 채우지 않는다
  await body.fill("로그인하면 흰 화면이 나옵니다");
  await page.getByTestId("parse-ticket").click();
  await expect(page.getByTestId("parse-message")).toContainText("아무 칸도 채우지 않았습니다");
  await expect(page.getByTestId("field-steps")).toHaveValue("");
  await expect(page.getByTestId("field-unparsed")).toHaveValue("로그인하면 흰 화면이 나옵니다");

  // AI 제공자가 none이면 전송 버튼 없이 이유만 안내 (실제 백엔드 상태 그대로)
  await expect(page.getByTestId("ai-unavailable")).toContainText("AI 제공자가 없습니다 (none)");
  await expect(page.getByTestId("ai-prepare")).toHaveCount(0);
  // (사이드바 메뉴 "AI 결함 분석"은 제외하고 화면 본문만 검사)
  await expect(page.getByTestId("ai-analysis-page").getByRole("button", { name: /AI/ })).toHaveCount(0);
  expect(external).toEqual([]);
});

test("E2E-13 설정 화면은 백엔드가 알려준 AI 제공자(none)를 그대로 보여준다", async ({ page }) => {
  await page.goto("/#settings");
  await expect(page.getByTestId("ai-provider")).toContainText("없음 (none)");
  await expect(page.getByTestId("ai-provider")).toContainText("아직 연결되지 않았습니다");
});
