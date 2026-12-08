/**
 * 간단 분석 화면: ① 시안(피그마 링크/PNG) ② 기획서(Confluence 링크/붙여넣기) ③ 캡쳐(사진/영상 장면).
 * 제품에는 가짜 AI·가짜 피그마/Confluence가 없으므로 /api/ai/*, /api/sources/* 응답은 이 테스트 안에서만 가로챈다.
 * (실제 백엔드 동작은 backend/tests/test_sources.py, test_spec_mode.py)
 */
import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import type { SourcesStatus } from "../src/core/api";
import { LANDSCAPE, PORTRAIT, items } from "./helpers";

const AI_STATUS = { provider: "test-fake", external: true, external_enabled: true, available: true, reason: null };
const OFF: SourcesStatus = { figma: false, confluence: false, confluence_site: null, max_spec_chars: 20000 };
const ON: SourcesStatus = { figma: true, confluence: true, confluence_site: "example.atlassian.net", max_spec_chars: 20000 };
const PREPARE_TIMEOUT = 20_000; // ai-send.spec.ts 와 같은 이유(병렬 부하에서 PNG 만들기 지연)

function summary(mode: string, images: { image_id: string; width: number; height: number }[]) {
  return {
    request_hash: "c".repeat(64),
    provider: "test-fake",
    external: true,
    mode,
    reference_id: mode === "design" ? "ref-1" : null,
    images: images.map((i) => ({ ...i, media_type: "image/png", bytes: 1000, sha256: "d".repeat(64) })),
    prompt_chars: 1200,
    estimate: null,
    cached: false,
    expires_in_seconds: 600,
  };
}

const ANALYZE = {
  provider: "test-fake",
  cached: false,
  result: {
    ok: true,
    summary: "제목 문구가 기획서와 다름",
    warnings: [],
    error: null,
    rejected: [],
    findings: [
      { image_id: "img-1", status: "found", label: "제목 문구", reason: "기획서: 오늘 언제 나가세요? / 실제: 오늘 날씨에 맞춰 입어볼까요?", confidence: 0.9, box: { x: 0.1, y: 0.1, width: 0.8, height: 0.05 } },
      { image_id: "img-1", status: "uncertain", label: "체질 선택", reason: "기획서에 없음", confidence: null, box: null },
    ],
  },
};

async function mock(page: Page, sources: SourcesStatus = OFF) {
  const sent = { prepare: [] as string[], analyze: 0, figma: [] as unknown[], confluence: [] as unknown[] };
  await page.route("**/api/ai/status", (r) => r.fulfill({ json: AI_STATUS }));
  await page.route("**/api/sources/status", (r) => r.fulfill({ json: sources }));
  await page.route("**/api/ai/prepare", async (r) => {
    const body = r.request().postDataBuffer()!.toString("utf8");
    sent.prepare.push(body);
    const design = body.includes('"mode":"design"');
    await r.fulfill({
      json: summary(design ? "design" : "spec", [
        ...(design ? [{ image_id: "ref-1", width: 1280, height: 800 }] : []),
        { image_id: "img-1", width: 540, height: 1170 },
      ]),
    });
  });
  await page.route("**/api/ai/analyze", async (r) => {
    sent.analyze++;
    await r.fulfill({ json: ANALYZE });
  });
  await page.route("**/api/sources/figma", async (r) => {
    sent.figma.push(r.request().postDataJSON());
    await r.fulfill({ body: fs.readFileSync(PORTRAIT), contentType: "image/png", headers: { "X-Source-Name": "figma-1-43.png" } });
  });
  await page.route("**/api/sources/confluence", async (r) => {
    sent.confluence.push(r.request().postDataJSON());
    await r.fulfill({ json: { page_id: "123", title: "SPEC-OMIP-01", text: "## 메인\n- 제목: 오늘 언제 나가세요?", chars: 26 } });
  });
  return sent;
}

test("E2E-27 간단 분석: 토큰이 없으면 링크 가져오기는 꺼져 있다 (12-08부터 첫 화면은 프로젝트 분석)", async ({ page }) => {
  const sent = await mock(page, OFF);
  await page.goto("/#quick");
  await expect(page.getByTestId("quick-page")).toBeVisible();
  await expect(page.getByTestId("quick-figma-url")).toBeDisabled();
  await expect(page.getByTestId("quick-figma-off")).toContainText("DEFECTLENS_FIGMA_TOKEN");
  await expect(page.getByTestId("quick-confluence-url")).toBeDisabled();
  await expect(page.getByTestId("quick-confluence-off")).toContainText("DEFECTLENS_CONFLUENCE");
  // 캡쳐 없음 → 버튼 비활성 + 이유
  await expect(page.getByTestId("quick-analyze")).toBeDisabled();
  await expect(page.getByTestId("quick-plan")).toContainText("③ 캡쳐");
  // 캡쳐만 → 비교 기준 없음
  await page.getByTestId("quick-capture-file").setInputFiles(PORTRAIT);
  await expect(page.getByTestId("quick-capture-preview")).toBeVisible();
  await expect(page.getByTestId("quick-plan")).toContainText("비교할 기준이 없습니다");
  await expect(page.getByTestId("quick-analyze")).toBeDisabled();
  expect(sent.prepare.length + sent.figma.length + sent.confluence.length).toBe(0);
});

test("E2E-28 기획서 붙여넣기 + 캡쳐 → 기획서 비교로 보내고, 결과를 캡쳐 위에 그린 뒤 편집기로 넘긴다", async ({ page }) => {
  const sent = await mock(page, OFF);
  await page.goto("/#quick");
  await page.getByTestId("quick-capture-file").setInputFiles(PORTRAIT);
  await page.getByTestId("quick-spec-text").fill("  ## 메인\n- 제목: 오늘 언제 나가세요?  ");
  await expect(page.getByTestId("quick-spec-count")).toContainText("23 / 20,000자");
  await expect(page.getByTestId("quick-plan")).toContainText("기획서와 비교");

  await page.getByTestId("quick-analyze").click();
  await expect(page.getByTestId("quick-confirm")).toBeVisible({ timeout: PREPARE_TIMEOUT });
  await expect(page.getByTestId("quick-confirm")).toContainText("기획서 23자");
  await expect(page.getByTestId("quick-confirm")).toContainText("가림 처리 없음");
  expect(sent.prepare).toHaveLength(1);
  expect(sent.prepare[0]).toContain('"mode":"spec"');
  expect(sent.prepare[0]).toContain('"image_ids":["img-1"]');
  expect(sent.prepare[0]).toContain('"spec":"## 메인\\n- 제목: 오늘 언제 나가세요?"'); // 앞뒤 공백 제거
  expect(sent.analyze).toBe(0); // 확인 전에는 보내지 않음

  await page.getByTestId("quick-send").click();
  await expect(page.getByTestId("quick-findings")).toContainText("기획서: 오늘 언제 나가세요?");
  await expect(page.getByTestId("quick-findings")).toContainText("체질 선택");
  await expect(page.getByTestId("quick-box")).toHaveCount(1); // box 없는 '불확실'은 그리지 않음
  expect(sent.analyze).toBe(1);

  await page.getByTestId("quick-open-editor").click();
  await expect(page.getByRole("toolbar", { name: "편집 도구" })).toBeVisible();
  await expect(items(page)).toHaveCount(1);
});

test("E2E-29 피그마·Confluence 링크만 붙여넣고 분석하기 → 그때 가져와서 시안 + 기획서 비교로 보낸다", async ({ page }) => {
  const sent = await mock(page, ON);
  await page.goto("/#quick");
  const figmaUrl = "https://www.figma.com/design/CoJwTyQKsFvy2s1atuWCFe/OMIP?node-id=1-43";
  const specUrl = "https://example.atlassian.net/wiki/spaces/QATEST/pages/123/SPEC";
  await page.getByTestId("quick-figma-url").fill(figmaUrl);
  await page.getByTestId("quick-confluence-url").fill(specUrl);
  await page.getByTestId("quick-capture-file").setInputFiles(LANDSCAPE);
  // 붙여넣기만 한 상태: 아직 아무것도 가져오지 않음, 버튼은 눌림
  await expect(page.getByTestId("quick-figma-pending")).toBeVisible();
  await expect(page.getByTestId("quick-confluence-pending")).toBeVisible();
  await expect(page.getByTestId("quick-plan")).toContainText("시안 + 기획서와 비교");
  await expect(page.getByTestId("quick-analyze")).toBeEnabled();
  expect(sent.figma.length + sent.confluence.length).toBe(0);

  await page.getByTestId("quick-analyze").click();
  await expect(page.getByTestId("quick-confirm")).toBeVisible({ timeout: PREPARE_TIMEOUT });
  expect(sent.figma).toEqual([{ url: figmaUrl }]);
  expect(sent.confluence).toEqual([{ url: specUrl }]);
  await expect(page.getByTestId("quick-design")).toContainText("figma-1-43.png");
  await expect(page.getByTestId("quick-spec-title")).toContainText("SPEC-OMIP-01");
  await expect(page.getByTestId("quick-spec-text")).toHaveValue(/오늘 언제 나가세요/);
  await expect(page.getByTestId("quick-figma-pending")).toHaveCount(0);
  expect(sent.prepare[0]).toContain('"mode":"design"');
  expect(sent.prepare[0]).toContain('"image_ids":["ref-1","img-1"]');
  expect(sent.prepare[0]).toContain('"reference_id":"ref-1"');
  expect(sent.prepare[0]).toContain("오늘 언제 나가세요");
  expect(sent.analyze).toBe(0); // AI 전송은 확인 뒤

  // 취소 후 다시 분석하기: 같은 링크는 다시 가져오지 않음
  await page.getByTestId("quick-cancel").click();
  await page.getByTestId("quick-analyze").click();
  await expect(page.getByTestId("quick-confirm")).toBeVisible({ timeout: PREPARE_TIMEOUT });
  expect(sent.figma).toHaveLength(1);
  expect(sent.confluence).toHaveLength(1);
});

test("E2E-30 영상을 넣으면 고른 장면 1장을 캡쳐로 쓴다 (영상은 보내지 않음)", async ({ page }) => {
  const sent = await mock(page, OFF);
  await page.goto("/#quick");
  // 브라우저 안에서 2초짜리 webm을 만들어 파일 입력에 넣는다(저장소에 영상 파일을 두지 않음)
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 640;
    const ctx = canvas.getContext("2d")!;
    const stream = canvas.captureStream(15);
    const rec = new MediaRecorder(stream, { mimeType: "video/webm" });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start(100);
    const t0 = performance.now();
    while (performance.now() - t0 < 1500) {
      ctx.fillStyle = performance.now() - t0 < 750 ? "#2563eb" : "#dc2626";
      ctx.fillRect(0, 0, 320, 640);
      await new Promise((r) => setTimeout(r, 50));
    }
    rec.stop();
    await done;
    const file = new File(chunks, "screen-rec.webm", { type: "video/webm" });
    const input = document.querySelector<HTMLInputElement>('[data-testid="quick-capture-file"]')!;
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.getByTestId("quick-video")).toBeVisible();
  await expect(page.getByTestId("quick-capture-preview-empty")).toContainText("장면을 고르세요");
  // 재생 가능해질 때까지 기다린 뒤 첫 장면 사용
  await page.waitForFunction(() => {
    const v = document.querySelector<HTMLVideoElement>('[data-testid="quick-video-el"]');
    return !!v && v.readyState >= 2 && v.videoWidth > 0;
  });
  await page.getByTestId("quick-video-use").click();
  await expect(page.getByTestId("quick-capture-preview")).toBeVisible();
  await expect(page.getByTestId("quick-capture")).toContainText(/screen-rec-\d+\.\ds\.png · 320×640/);

  await page.getByTestId("quick-spec-text").fill("버튼: 추천 받기");
  await page.getByTestId("quick-analyze").click();
  await expect(page.getByTestId("quick-confirm")).toBeVisible({ timeout: PREPARE_TIMEOUT });
  expect(sent.prepare[0]).not.toContain("video/webm");
  expect(sent.prepare[0]).toContain('"image_ids":["img-1"]');
});
