/**
 * 프로젝트 분석: 피그마·기획서 링크를 프로젝트로 저장 → 사진만 넣고 분석하기.
 * 저장·PNG 넣기(E2E-33)는 실제 백엔드로, 피그마·Confluence·AI 응답은 이 테스트 안에서만 가로챈다(실제 토큰 없음).
 * 백엔드 동작: backend/tests/test_projects.py, 추천 계산: src/modules/project/match.test.ts
 */
import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import type { Project, SourcesStatus } from "../src/core/api";
import { LANDSCAPE, PORTRAIT, fixture, pasteImage } from "./helpers";

const DEFECT = fixture("phone-portrait-defect.png");
const AI_STATUS = { provider: "test-fake", external: true, external_enabled: true, available: true, reason: null };
const ON: SourcesStatus = { figma: true, confluence: true, confluence_site: "example.atlassian.net", max_spec_chars: 20000 };
const OFF: SourcesStatus = { figma: false, confluence: false, confluence_site: null, max_spec_chars: 20000 };
const TIMEOUT = 20_000;

const PROJECT: Project = {
  id: "0123456789ab",
  name: "오늘뭐입지",
  figma_url: "https://www.figma.com/design/CoJwTyQKsFvy2s1atuWCFe/OMIP",
  spec_url: "https://example.atlassian.net/wiki/spaces/Q/pages/1/SPEC",
  skip_confirm: false,
};
const SCREENS = [
  { node_id: "1:10", name: "④ 데스크톱 관리자", page: "화면", width: 1280, height: 800 },
  { node_id: "1:43", name: "① 메인 화면", page: "화면", width: 360, height: 780 },
];
const SPEC_TEXT = "# 오늘뭐입지\n## 4.1 메인 화면\n- 제목: 오늘 언제 나가세요?\n## 4.4 데스크톱 관리자\n- 표 3열";

function summary(mode: string) {
  return {
    request_hash: "c".repeat(64),
    provider: "test-fake",
    external: true,
    mode,
    reference_id: mode === "design" ? "ref-1" : null,
    images: [
      ...(mode === "design" ? [{ image_id: "ref-1", width: 720, height: 1560 }] : []),
      { image_id: "img-1", width: 540, height: 1170 },
    ].map((i) => ({ ...i, media_type: "image/png", bytes: 1000, sha256: "d".repeat(64) })),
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
    summary: "제목 문구가 시안·기획서와 다름",
    warnings: [],
    error: null,
    rejected: [],
    findings: [{ image_id: "img-1", status: "found", label: "제목 문구", reason: "기획서: 오늘 언제 나가세요?", confidence: 0.9, box: { x: 0.1, y: 0.1, width: 0.8, height: 0.05 } }],
  },
};

async function mock(page: Page, opts: { sources?: SourcesStatus; project?: Project } = {}) {
  const project = opts.project ?? PROJECT;
  const sent = { prepare: [] as string[], analyze: 0, sync: 0, confluence: 0 };
  let synced = false; // 피그마 불러오기 전에는 저장된 시안 없음
  const designs = () => (synced ? SCREENS.map((s, i) => ({ id: `00${i + 1}`, name: s.name, width: s.width, height: s.height })) : []);
  await page.route("**/api/ai/status", (r) => r.fulfill({ json: AI_STATUS }));
  await page.route("**/api/sources/status", (r) => r.fulfill({ json: opts.sources ?? ON }));
  await page.route("**/api/projects", (r) => r.fulfill({ json: { projects: [project] } }));
  await page.route("**/api/projects/*/designs", (r) => r.fulfill({ json: { designs: designs(), meta: synced ? { source: "figma", updated_at: "2026-12-09T01:30:00+00:00" } : {} } }));
  await page.route("**/api/projects/*/designs/*", (r) =>
    r.fulfill({ body: fs.readFileSync(r.request().url().endsWith("/001") ? LANDSCAPE : PORTRAIT), contentType: "image/png" }),
  );
  await page.route("**/api/projects/*/figma-sync", (r) => {
    sent.sync++;
    synced = true;
    return r.fulfill({ json: { designs: designs(), skipped: 0, truncated: false } });
  });
  await page.route("**/api/sources/confluence", (r) => {
    sent.confluence++;
    return r.fulfill({ json: { page_id: "1", title: "SPEC-OMIP-01", text: SPEC_TEXT, chars: SPEC_TEXT.length } });
  });
  await page.route("**/api/ai/prepare", (r) => {
    const body = r.request().postDataBuffer()!.toString("utf8");
    sent.prepare.push(body);
    return r.fulfill({ json: summary(body.includes('"mode":"design"') ? "design" : "spec") });
  });
  await page.route("**/api/ai/analyze", (r) => {
    sent.analyze++;
    return r.fulfill({ json: ANALYZE });
  });
  return sent;
}

test("E2E-33 (토큰 없을 때 대안) 프로젝트에 피그마 PNG를 직접 넣고 → 사진 붙여넣기 → 맞는 화면 추천 → 분석 (실제 백엔드 저장)", async ({ page }) => {
  // 저장·PNG 보관은 실제 백엔드, AI만 가짜
  const sent = { prepare: [] as string[] };
  await page.route("**/api/ai/status", (r) => r.fulfill({ json: AI_STATUS }));
  await page.route("**/api/ai/prepare", (r) => {
    sent.prepare.push(r.request().postDataBuffer()!.toString("utf8"));
    return r.fulfill({ json: summary("design") });
  });
  await page.route("**/api/ai/analyze", (r) => r.fulfill({ json: ANALYZE }));
  const name = `E2E ${Date.now()}`; // 병렬 테스트가 같은 데이터 폴더를 쓰므로 이름이 겹치지 않게
  await page.goto("/");
  await expect(page.getByTestId("project-page")).toBeVisible(); // 첫 화면
  await page.getByTestId("project-new").click();
  await page.getByTestId("project-name").fill(name);
  await page.getByTestId("project-png-files").setInputFiles([LANDSCAPE, PORTRAIT]);
  await expect(page.getByTestId("project-png-status")).toContainText("2장 선택"); // 토큰 없을 때의 대안: PNG 직접 넣기
  await page.getByTestId("project-save").click();
  await expect(page.getByTestId("project-form")).toHaveCount(0);
  await expect(page.getByTestId("project-select").locator("option:checked")).toHaveText(name);
  await expect(page.getByTestId("project-loaded")).toContainText("시안 2장", { timeout: TIMEOUT });
  await expect(page.getByTestId("project-load")).toHaveCount(0); // 링크가 없으면 불러오기 버튼도 없음

  await pasteImage(page, DEFECT);
  await expect(page.getByTestId("project-screen").locator("option:checked")).toHaveText(/^phone-portrait/, { timeout: TIMEOUT });
  await page.getByTestId("project-analyze").click();
  await expect(page.getByTestId("project-confirm")).toContainText('피그마 "phone-portrait"', { timeout: TIMEOUT });
  expect(sent.prepare[0]).toContain('"mode":"design"');
  await page.getByTestId("project-send").click();
  await expect(page.getByTestId("quick-box")).toHaveCount(1);

  // 새로고침해도 프로젝트·시안이 남아 있다
  await page.reload();
  await expect(page.getByTestId("project-select").locator("option:checked")).toHaveText(name);
  await expect(page.getByTestId("project-loaded")).toContainText("시안 2장", { timeout: TIMEOUT });

  // 다시 넣기 = 교체
  await page.getByTestId("project-edit").click();
  await expect(page.getByTestId("project-png-status")).toContainText("지금 2장");
  await page.getByTestId("project-png-files").setInputFiles([PORTRAIT]);
  await expect(page.getByTestId("project-png-status")).toContainText("지금 2장은 교체");
  await page.getByTestId("project-save").click();
  await expect(page.getByTestId("project-loaded")).toContainText("시안 1장", { timeout: TIMEOUT });

  // 정리: 삭제(두 번 눌러야 삭제)
  await page.getByTestId("project-edit").click();
  await page.getByTestId("project-delete").click();
  await expect(page.getByTestId("project-delete")).toHaveText("한 번 더 누르면 삭제");
  await page.getByTestId("project-delete").click();
  await expect(page.getByTestId("project-select").locator("option", { hasText: name })).toHaveCount(0);
});

test("E2E-34 피그마 링크 → 불러오기 한 번(이 컴퓨터에 저장) → 사진 붙여넣기 → 화면·기획서 부분 자동 추천 → 확인 후 보내기", async ({ page }) => {
  const sent = await mock(page);
  await page.goto("/");
  await expect(page.getByTestId("project-plan")).toContainText("불러오기");
  await page.getByTestId("project-load").click();
  await expect(page.getByTestId("project-loaded")).toContainText("시안 2장 (피그마");
  await expect(page.getByTestId("project-loaded")).toContainText("부분 3개");
  expect(sent.sync).toBe(1);
  // 저장됐으니 '불러오기'는 사라지고, 시안이 바뀌었을 때만 '피그마 다시 불러오기'
  await expect(page.getByTestId("project-load")).toHaveCount(0);
  await expect(page.getByTestId("project-figma-again")).toBeVisible();

  await pasteImage(page, DEFECT); // Ctrl+V
  await expect(page.getByTestId("project-capture-preview")).toBeVisible();
  // 세로 휴대폰 사진 → 세로 시안이 추천되고, 기획서는 화면 이름이 같은 부분
  await expect(page.getByTestId("project-screen")).toHaveValue("002", { timeout: TIMEOUT });
  await expect(page.getByTestId("project-section").locator("option:checked")).toHaveText(/4\.1 메인 화면/);
  await expect(page.getByTestId("project-screen-thumb")).toBeVisible();

  await page.getByTestId("project-analyze").click();
  await expect(page.getByTestId("project-confirm")).toBeVisible({ timeout: TIMEOUT });
  await expect(page.getByTestId("project-confirm")).toContainText('피그마 "① 메인 화면" + 기획서 "4.1 메인 화면"');
  expect(sent.sync).toBe(1); // 분석은 저장본으로 — 피그마 다시 안 부름
  expect(sent.prepare[0]).toContain('"mode":"design"');
  expect(sent.prepare[0]).toContain("오늘 언제 나가세요");
  expect(sent.prepare[0]).not.toContain("표 3열"); // 고른 부분만 보낸다
  expect(sent.analyze).toBe(0);

  await page.getByTestId("project-send").click();
  await expect(page.getByTestId("quick-findings")).toContainText("기획서: 오늘 언제 나가세요?");
  await expect(page.getByTestId("quick-box")).toHaveCount(1);
  expect(sent.analyze).toBe(1);

  // 다시 불러오기는 피그마만 한 번 더
  await page.getByTestId("project-figma-again").click();
  await expect.poll(() => sent.sync).toBe(2);
  expect(sent.confluence).toBe(1);
});

test("E2E-35 추천이 틀리면 바꿀 수 있고, 기획서만으로도 보낼 수 있다", async ({ page }) => {
  const sent = await mock(page);
  await page.goto("/");
  await page.getByTestId("project-load").click();
  await page.getByTestId("project-capture-file").setInputFiles(DEFECT);
  await expect(page.getByTestId("project-screen")).toHaveValue("002", { timeout: TIMEOUT });

  // 다른 화면으로 바꾸면 기획서 부분도 그 화면 이름으로 다시 추천
  await page.getByTestId("project-screen").selectOption("001");
  await expect(page.getByTestId("project-section").locator("option:checked")).toHaveText(/4\.4 데스크톱 관리자/);
  // 시안 없이 기획서 전체
  await page.getByTestId("project-screen").selectOption("");
  await page.getByTestId("project-section").selectOption("-1");
  await page.getByTestId("project-analyze").click();
  await expect(page.getByTestId("project-confirm")).toBeVisible({ timeout: TIMEOUT });
  expect(sent.prepare[0]).toContain('"mode":"spec"');
  expect(sent.prepare[0]).toContain("표 3열");
});

test("E2E-36 '확인 없이 바로 보내기' 프로젝트는 분석하기 한 번에 결과까지", async ({ page }) => {
  const sent = await mock(page, { project: { ...PROJECT, skip_confirm: true } });
  await page.goto("/");
  await page.getByTestId("project-load").click();
  await page.getByTestId("project-capture-file").setInputFiles(DEFECT);
  await expect(page.getByTestId("project-screen")).toHaveValue("002", { timeout: TIMEOUT });
  await expect(page.getByTestId("project-plan")).toContainText("바로 보냅니다");
  await page.getByTestId("project-analyze").click();
  await expect(page.getByTestId("quick-findings")).toContainText("제목 문구", { timeout: TIMEOUT });
  await expect(page.getByTestId("project-confirm")).toHaveCount(0);
  expect(sent.analyze).toBe(1);
});

test("E2E-37 토큰이 없으면 불러오기는 외부 호출 없이 이유만 보여준다", async ({ page }) => {
  const sent = await mock(page, { sources: OFF });
  await page.goto("/");
  await page.getByTestId("project-load").click();
  await expect(page.getByTestId("project-load-error")).toHaveCount(2);
  await expect(page.getByTestId("project-load-error").first()).toContainText("DEFECTLENS_FIGMA_TOKEN");
  await page.getByTestId("project-capture-file").setInputFiles(DEFECT);
  await expect(page.getByTestId("project-plan")).toContainText("비교할 피그마 화면이나 기획서가 없습니다");
  await expect(page.getByTestId("project-analyze")).toBeDisabled();
  expect(sent.sync + sent.confluence + sent.prepare.length).toBe(0);
});

test("E2E-38 기획서 링크 여러 개(한 줄에 하나)를 합쳐 고르고 보내며, '다시 분석'은 이전 결과를 쓰지 않고 새로 부른다", async ({ page }) => {
  const SPEC2 = "https://example.atlassian.net/wiki/spaces/Q/pages/2/SPEC2";
  const sent = await mock(page, { project: { ...PROJECT, spec_url: `${PROJECT.spec_url}\n${SPEC2}` } });
  // 나중에 등록한 route가 먼저 → 링크마다 다른 기획서
  const asked: string[] = [];
  await page.route("**/api/sources/confluence", (r) => {
    const { url } = r.request().postDataJSON() as { url: string };
    asked.push(url);
    return r.fulfill({
      json: url === SPEC2
        ? { page_id: "2", title: "SPEC-02 옷차림", text: "## 4. 규칙\n- 영하면 패딩", chars: 20 }
        : { page_id: "1", title: "SPEC-OMIP-01", text: SPEC_TEXT, chars: SPEC_TEXT.length },
    });
  });
  const refresh: boolean[] = [];
  await page.route("**/api/ai/analyze", (r) => {
    refresh.push((r.request().postDataJSON() as { refresh: boolean }).refresh);
    return r.fulfill({ json: ANALYZE });
  });

  await page.goto("/");
  await expect(page.getByTestId("project-loaded")).toContainText("기획서 2개 아직 안 불러옴");
  await page.getByTestId("project-load").click();
  await expect(page.getByTestId("project-loaded")).toContainText('기획서 2개 "SPEC-OMIP-01, SPEC-02 옷차림"');
  expect(asked).toEqual([PROJECT.spec_url, SPEC2]);
  // 두 기획서의 부분이 한 목록에: 페이지 전체 + 그 아래 제목
  const options = await page.getByTestId("project-section").locator("option").allTextContents();
  expect(options.map((o) => o.trim())).toEqual(expect.arrayContaining(["SPEC-OMIP-01", "4.1 메인 화면", "SPEC-02 옷차림", "4. 규칙"]));

  await pasteImage(page, DEFECT);
  await expect(page.getByTestId("project-screen")).toHaveValue("002", { timeout: TIMEOUT });
  await page.getByTestId("project-section").selectOption({ label: "    4. 규칙" });
  await page.getByTestId("project-analyze").click();
  await expect(page.getByTestId("project-confirm")).toBeVisible({ timeout: TIMEOUT });
  expect(sent.prepare[0]).toContain("영하면 패딩");
  expect(sent.prepare[0]).toContain("SPEC-02 옷차림"); // 하위 부분에도 어느 기획서인지 붙는다
  expect(sent.prepare[0]).not.toContain("오늘 언제 나가세요");
  await page.getByTestId("project-send").click();
  await expect(page.getByTestId("quick-box")).toHaveCount(1);

  // 다시 분석 → 같은 내용이어도 새로 부른다
  await page.getByRole("button", { name: "다시 분석" }).click();
  await page.getByTestId("project-analyze").click();
  await page.getByTestId("project-send").click();
  await expect(page.getByTestId("quick-box")).toHaveCount(1);
  expect(refresh).toEqual([false, true]);
});
