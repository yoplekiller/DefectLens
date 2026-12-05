/**
 * 비파괴 자르기: 원본·표시 좌표는 그대로, 결과물(저장·설명 복사·로컬 보관)만 자른 영역.
 */
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { PORTRAIT, dragOnCanvas, dragOnImage, inspectImage, items, openEditor, readCrop, setProps, uploadImage } from "./helpers";

const IMG = { width: 540, height: 1170 };
const BLUE = [37, 99, 235];

test("E2E-21 자르기: 저장 크기·설명·로컬 보관 기록은 자른 영역, 원본과 표시 좌표는 그대로, 해제하면 전체", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEditor(page);
  await uploadImage(page);
  await expect(page.getByTestId("crop-info")).toContainText("없음");

  // 안쪽 표시 A, 바깥 표시 B
  await dragOnCanvas(page, [-50, -50], [50, 50]);
  await setProps(page, { x: 100, y: 200, w: 200, h: 100 });
  await page.getByTestId("annotation-text").fill("안쪽 결함");
  await dragOnCanvas(page, [-20, 60], [20, 100]);
  await setProps(page, { x: 20, y: 1000, w: 100, h: 100 });
  await page.getByTestId("annotation-text").fill("바깥 표시");
  await expect(items(page)).toHaveCount(2);

  // 자르기: 이미지 왼쪽 위 밖 → 가운데 (경계에서 잘려 x=0,y=0)
  await page.getByTestId("tool-crop").click();
  await dragOnImage(page, IMG, [-20, -20], [270, 585]);
  const crop = (await readCrop(page))!;
  expect(crop).not.toBeNull();
  expect([crop.x, crop.y]).toEqual([0, 0]);
  expect(Math.abs(crop.width - 270)).toBeLessThanOrEqual(5);
  expect(Math.abs(crop.height - 585)).toBeLessThanOrEqual(5);
  await expect(page.getByTestId("crop-info")).toContainText("영역 밖 표시 1개");
  await expect(page.getByTestId("tool-select")).toHaveAttribute("aria-pressed", "true"); // 적용 후 선택 도구로
  await expect(items(page)).toHaveCount(2); // 표시는 지워지지 않음

  // 저장(설명 영역 끔): 자른 크기, 화면의 어두운 덮개·점선은 들어가지 않음
  await page.getByTestId("legend-toggle").uncheck();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save-image").click()]);
  const info = await inspectImage(page, fs.readFileSync(await dl.path()), [
    [1, 1], // 왼쪽 위 모서리: 점선 테두리가 없으면 헤더 파랑
    [30, 30],
    [100, 250], // A 왼쪽 테두리 (원본 좌표 = 자른 결과 좌표, 시작점이 0,0)
    [200, 250], // A 안쪽: 원본 흰색 그대로(덮개 없음)
  ]);
  expect([info.width, info.height]).toEqual([crop.width, crop.height]);
  expect(info.pixels[0]).toEqual(BLUE);
  expect(info.pixels[1]).toEqual(BLUE);
  expect(info.pixels[2]).not.toEqual([255, 255, 255]);
  expect(info.pixels[3]).toEqual([255, 255, 255]);

  // 설명 텍스트 복사: 잘려 나간 B의 설명은 빠짐
  await page.getByTestId("copy-text").click();
  await expect(page.getByTestId("status")).toContainText("설명 1줄");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("안쪽 결함");
  expect(copied).not.toContain("바깥 표시");

  // 로컬 보관: 원본은 자르지 않은 전체, 기록에 자르기 영역, 표시는 2개 모두(원본 좌표)
  await expect(page.getByTestId("backend-indicator")).toContainText("연결됨");
  await page.getByTestId("save-local").click();
  const status = page.getByTestId("status");
  await expect(status).toContainText("원본 SHA-256 일치");
  const dir = (await status.textContent())!.split("일치): ")[1].trim();
  expect(fs.readFileSync(path.join(dir, "original.png")).equals(fs.readFileSync(PORTRAIT))).toBe(true);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf-8"));
  expect(meta.crop).toEqual(crop);
  expect([meta.original.width, meta.original.height]).toEqual([540, 1170]);
  expect([meta.edited_image.width, meta.edited_image.height]).toEqual([crop.width, crop.height]);
  const anns = JSON.parse(fs.readFileSync(path.join(dir, "annotations.json"), "utf-8"));
  expect(anns.map((a: { x: number; y: number }) => [a.x, a.y])).toEqual([[100, 200], [20, 1000]]);

  // 해제 → 전체
  await page.getByTestId("crop-reset").click();
  await expect(page.getByTestId("crop-info")).toContainText("없음");
  await expect(page.getByTestId("crop-reset")).toHaveCount(0);
  const [dl2] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save-image").click()]);
  const full = await inspectImage(page, fs.readFileSync(await dl2.path()), []);
  expect([full.width, full.height]).toEqual([540, 1170]);
});

test("E2E-22 자르기는 이미지별로 따로, 작은 드래그는 자르기를 만들지 않는다", async ({ page }) => {
  await openEditor(page);
  await uploadImage(page);
  await page.getByTestId("tool-crop").click();
  await dragOnImage(page, IMG, [100, 100], [104, 104]); // 4px: 실수 클릭
  await expect(page.getByTestId("crop-info")).toContainText("없음");
  await page.getByTestId("tool-crop").click();
  await dragOnImage(page, IMG, [100, 100], [400, 600]);
  expect(await readCrop(page)).not.toBeNull();

  await uploadImage(page); // 두 번째 이미지 = 자르기 없음
  await expect(page.getByTestId("crop-info")).toContainText("없음");
  await page.getByTestId("image-list").locator("li").first().getByRole("button").first().click();
  expect(await readCrop(page)).not.toBeNull();
});
