/**
 * AI 전송 확인 화면 → 결과 → 편집기 추가.
 * 제품에는 가짜 AI 제공자가 없으므로, 이 테스트 안에서만 /api/ai/* 응답을 가로채 흉내 낸다.
 * (서버 관문 자체의 동작은 backend/tests/test_ai_gate.py 가 실제 백엔드로 검증)
 */
import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import { LANDSCAPE, PORTRAIT, dragOnCanvas, dragOnImage, inspectImage, items, openEditor, readCrop, readProps, uploadImage } from "./helpers";

const STATUS = { provider: "test-fake", external: true, external_enabled: true, available: true, reason: null };
const SUMMARY = {
  request_hash: "a".repeat(64),
  provider: "test-fake",
  external: true,
  images: [{ image_id: "img-1", media_type: "image/png", width: 540, height: 1170, bytes: 1234, sha256: "b".repeat(64) }],
  prompt_chars: 900,
  estimate: null,
  cached: false,
  expires_in_seconds: 600,
};
const ANALYZE = {
  provider: "test-fake",
  cached: false,
  result: {
    ok: true,
    summary: "로그인 후 흰 화면",
    warnings: [],
    error: null,
    rejected: [{ index: 3, reasons: ["box.x=120: 0~1 범위 밖"] }],
    findings: [
      { image_id: "img-1", status: "found", label: "흰 화면", reason: "본문 영역이 비어 있음", confidence: 0.9, box: { x: 0.1, y: 0.2, width: 0.5, height: 0.1 } },
      { image_id: "img-1", status: "uncertain", label: "로딩 표시", reason: null, confidence: null, box: { x: 0.5, y: 0.5, width: 0.2, height: 0.1 } },
      { image_id: "img-1", status: "not_visible", label: "에러 토스트", reason: null, confidence: null, box: null },
    ],
  },
};

function extractPng(body: Buffer): Buffer {
  const start = body.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const end = body.indexOf(Buffer.from("IEND"), start);
  return body.subarray(start, end + 8);
}

// 전송 준비(마스킹 적용 PNG 만들기)는 단독 실행 약 0.1초지만, 병렬 8개 부하에서는 최대 약 7.3초까지 걸렸다
// (2026-12-06 측정, E2E-14 24회 반복). 기본 5초로는 간헐 실패하므로 준비 결과 대기에만 여유를 준다.
const PREPARE_TIMEOUT = 20_000;

async function mockAi(page: Page) {
  const sent = { prepare: [] as Buffer[], analyze: [] as unknown[] };
  await page.route("**/api/ai/status", (r) => r.fulfill({ json: STATUS }));
  await page.route("**/api/ai/prepare", async (r) => {
    sent.prepare.push(r.request().postDataBuffer()!);
    await r.fulfill({ json: SUMMARY });
  });
  await page.route("**/api/ai/analyze", async (r) => {
    sent.analyze.push(r.request().postDataJSON());
    await r.fulfill({ json: ANALYZE });
  });
  return sent;
}

test("E2E-14 확인 후에만 전송, 보낸 이미지는 마스킹 적용본, 결과는 편집 가능한 표시로 추가된다", async ({ page }) => {
  const sent = await mockAi(page);
  await openEditor(page);
  await uploadImage(page); // 540×1170
  await page.getByTestId("tool-mask").click();
  await dragOnCanvas(page, [-40, -40], [40, 40]);
  const mask = await readProps(page);
  expect(mask.w).toBeGreaterThan(10);

  await page.getByTestId("nav-ai-analysis").click();
  await page.getByTestId("field-actual").fill("로그인 후 흰 화면");
  await page.getByTestId("ai-prepare").click();

  // 확인 화면: 아직 전송 안 함
  const confirm = page.getByTestId("ai-confirm");
  await expect(confirm).toBeVisible({ timeout: PREPARE_TIMEOUT });
  await expect(page.getByTestId("ai-applied")).toContainText("마스킹·모자이크 1개 적용됨");
  await expect(page.getByTestId("ai-estimate")).toContainText("비용 정보를 주지 않음");
  expect(sent.analyze).toEqual([]);

  // 준비 요청에 실린 이미지: 원본 해상도, 마스킹 영역은 검정 (원본은 그 자리가 검정이 아님)
  expect(sent.prepare).toHaveLength(1);
  const body = sent.prepare[0];
  expect(body.toString("utf8")).toContain('"actual":"로그인 후 흰 화면"');
  const center: [number, number] = [Math.round(mask.x + mask.w / 2), Math.round(mask.y + mask.h / 2)];
  const uploaded = await inspectImage(page, extractPng(body), [center]);
  const original = await inspectImage(page, fs.readFileSync(PORTRAIT), [center]);
  expect([uploaded.width, uploaded.height]).toEqual([540, 1170]);
  expect(uploaded.pixels[0]).toEqual([0, 0, 0]);
  expect(original.pixels[0]).not.toEqual([0, 0, 0]);

  // 보내기 → 확인된 지문 그대로 전송
  await page.getByTestId("ai-send").click();
  await expect(page.getByTestId("ai-result")).toBeVisible();
  expect(sent.analyze).toEqual([{ request_hash: SUMMARY.request_hash, confirmed: true, refresh: false }]);
  await expect(page.getByTestId("ai-findings").locator("li")).toHaveCount(3);
  await expect(page.getByTestId("ai-findings")).toContainText("화면에 안 보임");
  await expect(page.getByTestId("ai-rejected")).toContainText("버린 항목 1개");

  // 그릴 수 있는 2개만 추가 (not_visible은 목록에만)
  await expect(page.getByTestId("ai-add")).toHaveText("편집기에 표시 추가 (2개)");
  await page.getByTestId("ai-add").click();
  await expect(page.getByTestId("ai-added")).toContainText("2개");

  await page.getByTestId("nav-image-editor").click();
  await expect(items(page)).toHaveCount(3); // 마스킹 1 + AI 2
  await items(page).nth(1).click();
  expect(await readProps(page)).toEqual({ x: 54, y: 234, w: 270, h: 117 });
  await items(page).nth(2).click();
  expect(await readProps(page)).toEqual({ x: 270, y: 585, w: 108, h: 117 });
  // 수동 표시와 똑같이 삭제·Undo 가능
  await page.keyboard.press("Delete");
  await expect(items(page)).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await expect(items(page)).toHaveCount(3);
});

test("E2E-15 확인 화면에서 취소하면 분석 요청을 보내지 않는다", async ({ page }) => {
  const sent = await mockAi(page);
  await openEditor(page);
  await uploadImage(page);
  await page.getByTestId("nav-ai-analysis").click();
  await page.getByTestId("ai-prepare").click();
  await expect(page.getByTestId("ai-applied")).toContainText("없음", { timeout: PREPARE_TIMEOUT });
  await page.getByTestId("ai-cancel").click();
  await expect(page.getByTestId("ai-confirm")).toHaveCount(0);
  await expect(page.getByTestId("ai-prepare")).toBeVisible();
  expect(sent.analyze).toEqual([]);
});

test("E2E-16 이미지가 없으면 안내가 보이고 전송 버튼은 눌리지 않는다", async ({ page }) => {
  // 2026-12-07: 시안 비교 칸에서 바로 파일을 열 수 있도록 방식 선택은 항상 보이고, 버튼은 숨김 → 비활성으로 바뀜
  const sent = await mockAi(page);
  await page.goto("/#ai-analysis");
  await expect(page.getByTestId("ai-send-panel")).toContainText("먼저 여세요");
  await expect(page.getByTestId("ai-prepare")).toBeDisabled();
  expect(sent.prepare).toEqual([]);
});


test("E2E-23 자른 이미지는 자른 영역만 전송하고, 결과 박스는 원본 위치로 되돌려 추가한다", async ({ page }) => {
  const sent = await mockAi(page);
  await openEditor(page);
  await uploadImage(page); // 540×1170
  await page.getByTestId("tool-crop").click();
  await dragOnImage(page, { width: 540, height: 1170 }, [200, 500], [560, 1200]); // 오른쪽 아래 → 경계에서 잘림
  const crop = (await readCrop(page))!;
  expect(crop.x).toBeGreaterThan(150);
  expect([crop.x + crop.width, crop.y + crop.height]).toEqual([540, 1170]);

  await page.getByTestId("nav-ai-analysis").click();
  await page.getByTestId("ai-prepare").click();
  await expect(page.getByTestId("ai-crop")).toContainText(`자른 영역만 전송 (${crop.width}×${crop.height}px`, { timeout: PREPARE_TIMEOUT });

  // 보낸 PNG = 자른 크기, 왼쪽 위 픽셀 = 원본의 (crop.x, crop.y) 픽셀
  const uploaded = await inspectImage(page, extractPng(sent.prepare[0]), [[0, 0]]);
  const original = await inspectImage(page, fs.readFileSync(PORTRAIT), [[crop.x, crop.y]]);
  expect([uploaded.width, uploaded.height]).toEqual([crop.width, crop.height]);
  expect(uploaded.pixels[0]).toEqual(original.pixels[0]);

  await page.getByTestId("ai-send").click();
  await page.getByTestId("ai-add").click();
  await page.getByTestId("nav-image-editor").click();
  await expect(items(page)).toHaveCount(2);
  await items(page).first().click();
  // 첫 결과 box(0.1, 0.2, 0.5, 0.1)는 자른 이미지 기준 → 원본 좌표 = 자르기 시작점 + 비율×자른 크기
  expect(await readProps(page)).toEqual({
    x: crop.x + Math.round(0.1 * crop.width),
    y: crop.y + Math.round(0.2 * crop.height),
    w: Math.round(0.5 * crop.width),
    h: Math.round(0.1 * crop.height),
  });
});

function pngs(body: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let from = 0;
  for (;;) {
    const start = body.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]), from);
    if (start < 0) return out;
    const end = body.indexOf(Buffer.from("IEND"), start);
    out.push(body.subarray(start, end + 8));
    from = end + 8;
  }
}

test("E2E-24 시안과 비교: 시안+캡쳐 두 장을 보내고, 결과 표시는 캡쳐에만 추가된다", async ({ page }) => {
  const sent = { prepare: [] as Buffer[] };
  await page.route("**/api/ai/status", (r) => r.fulfill({ json: STATUS }));
  await page.route("**/api/ai/prepare", async (r) => {
    sent.prepare.push(r.request().postDataBuffer()!);
    await r.fulfill({
      json: {
        ...SUMMARY,
        mode: "design",
        reference_id: "ref-1",
        images: [{ ...SUMMARY.images[0], image_id: "ref-1", width: 800, height: 600 }, SUMMARY.images[0]],
      },
    });
  });
  await page.route("**/api/ai/analyze", (r) =>
    r.fulfill({
      json: {
        ...ANALYZE,
        result: {
          ...ANALYZE.result,
          summary: "결제 버튼 색이 시안과 다름",
          rejected: [{ index: 0, reasons: ["image_id='ref-1': 요청에 없는 이미지"] }],
          findings: [{ image_id: "img-1", status: "found", label: "버튼 색", reason: "시안: 파랑 / 실제: 회색", confidence: 0.8, box: { x: 0.1, y: 0.9, width: 0.8, height: 0.05 } }],
        },
      },
    }),
  );
  await openEditor(page);
  await uploadImage(page, LANDSCAPE); // 기준 시안 역할
  await uploadImage(page, PORTRAIT); // 확인할 캡쳐(현재 선택)
  await page.getByTestId("nav-ai-analysis").click();

  await page.getByTestId("ai-mode-design").check();
  await expect(page.getByTestId("ai-design-ref")).toContainText("desktop-landscape");
  await page.getByTestId("ai-prepare").click();

  await expect(page.getByTestId("ai-confirm")).toBeVisible({ timeout: PREPARE_TIMEOUT });
  await expect(page.getByTestId("ai-preview-ref")).toBeVisible();
  await expect(page.getByTestId("ai-mode")).toContainText("시안과 비교");
  const body = sent.prepare[0];
  const text = body.toString("latin1");
  expect(text).toContain('"mode":"design"');
  expect(text).toContain('"reference_id":"ref-1"');
  expect(text).toContain('"image_ids":["ref-1","img-1"]');
  const [refPng, capPng] = pngs(body);
  const ref = await inspectImage(page, refPng, [[0, 0]]);
  const cap = await inspectImage(page, capPng, [[0, 0]]);
  expect([cap.width, cap.height]).toEqual([540, 1170]);
  expect([ref.width, ref.height]).not.toEqual([540, 1170]); // 시안은 다른 이미지(가로 화면)

  await page.getByTestId("ai-send").click();
  await expect(page.getByTestId("ai-findings")).toContainText("시안: 파랑 / 실제: 회색");
  await expect(page.getByTestId("ai-rejected")).toContainText("버린 항목 1개");
  await page.getByTestId("ai-add").click();
  await expect(page.getByTestId("ai-added")).toContainText("1개");

  // 캡쳐(현재 선택)에만 1개 추가, 시안에는 없음
  await page.getByTestId("nav-image-editor").click();
  await expect(items(page)).toHaveCount(1);
  await items(page).first().click();
  expect(await readProps(page)).toEqual({ x: 54, y: 1053, w: 432, h: 59 });
});

test("E2E-25 시안과 비교는 이미지가 1장뿐이면 시안을 열라고 안내하고 보내지 않는다", async ({ page }) => {
  const sent = await mockAi(page);
  await openEditor(page);
  await uploadImage(page);
  await page.getByTestId("nav-ai-analysis").click();
  await page.getByTestId("ai-mode-design").check();
  await expect(page.getByTestId("ai-design-need-ref")).toBeVisible();
  await expect(page.getByTestId("ai-prepare")).toBeDisabled();
  expect(sent.prepare).toEqual([]);
});

test("E2E-26 시안 칸·캡쳐 칸에서 파일을 바로 열면 각 칸 그대로 보낸다 (열린 순서와 무관)", async ({ page }) => {
  const sent = await mockAi(page);
  await openEditor(page);
  await page.getByTestId("nav-ai-analysis").click();
  await page.getByTestId("ai-mode-design").check();
  await expect(page.getByTestId("ai-design-need-ref")).toBeVisible();
  await expect(page.getByTestId("ai-design-need-capture")).toBeVisible();
  await expect(page.getByTestId("ai-prepare")).toBeDisabled();

  // 캡쳐를 먼저, 시안을 나중에 연다 → 마지막에 연 시안이 편집기 선택 이미지가 되지만 캡쳐 칸은 그대로여야 함
  await page.getByTestId("ai-slot-capture-file").setInputFiles(PORTRAIT);
  await expect(page.getByTestId("ai-slot-capture-preview")).toBeVisible();
  await page.getByTestId("ai-slot-ref-file").setInputFiles(LANDSCAPE);
  await expect(page.getByTestId("ai-slot-ref-preview")).toBeVisible();
  await expect(page.getByTestId("ai-design-capture")).toHaveValue(/.+/);
  await expect(page.getByTestId("ai-design-capture").locator("option:checked")).toContainText("phone-portrait");
  await expect(page.getByTestId("ai-design-ref").locator("option:checked")).toContainText("desktop-landscape");
  // 한 이미지를 두 칸에 넣을 수 없음: 각 칸 목록에 다른 칸 이미지가 없다
  await expect(page.getByTestId("ai-design-ref").locator("option")).toHaveCount(1);

  await page.getByTestId("ai-prepare").click();
  await expect(page.getByTestId("ai-confirm")).toBeVisible({ timeout: PREPARE_TIMEOUT });
  const body = sent.prepare[0];
  expect(body.toString("latin1")).toContain('"image_ids":["ref-1","img-1"]');
  const [refPng, capPng] = pngs(body);
  const cap = await inspectImage(page, capPng, [[0, 0]]);
  const ref = await inspectImage(page, refPng, [[0, 0]]);
  expect([cap.width, cap.height]).toEqual([540, 1170]);
  expect([ref.width, ref.height]).not.toEqual([540, 1170]);

  // 칸에서 연 파일은 편집기 열린 이미지 목록에도 들어간다
  await page.getByTestId("ai-cancel").click();
  await page.getByTestId("nav-image-editor").click();
  await expect(page.getByText("열린 이미지 (2)")).toBeVisible();
});
