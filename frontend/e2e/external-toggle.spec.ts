import { expect, test } from "@playwright/test";

/**
 * 외부 AI 전송 켜기/끄기 버튼(왼쪽 아래).
 * - E2E-31: 외부 제공자가 있을 때 켜기/끄기 → PUT /api/ai/external(클라이언트 헤더 포함) → 표시·간단 분석 화면이 바로 반영.
 *   (/api/ai/* 는 가로채기 — 제품에 가짜 외부 제공자는 없음)
 * - E2E-32: 실제 백엔드(none)에서는 버튼이 꺼져 있고, API로 켜도 409.
 */

test("E2E-31 외부 AI 전송을 화면 버튼으로 켜고 끄면 표시와 간단 분석 화면이 바로 바뀐다", async ({ page }) => {
  let enabled = false;
  const status = () => ({
    provider: "test-fake",
    external: true,
    external_enabled: enabled,
    available: enabled,
    reason: enabled ? null : "외부 AI 전송이 꺼져 있습니다",
  });
  const puts: { body: unknown; client: string | undefined }[] = [];
  await page.route("**/api/ai/status", (r) => r.fulfill({ json: status() }));
  await page.route("**/api/ai/external", async (r) => {
    expect(r.request().method()).toBe("PUT");
    const body = r.request().postDataJSON() as { enabled: boolean };
    puts.push({ body, client: r.request().headers()["x-defectlens-client"] });
    enabled = body.enabled;
    await r.fulfill({ json: status() });
  });

  await page.goto("/#quick");
  const indicator = page.getByTestId("external-indicator");
  const toggle = page.getByTestId("external-toggle");
  await expect(indicator).toContainText("꺼짐");
  await expect(toggle).toBeEnabled();
  await expect(toggle).toHaveText("켜기");
  await expect(page.getByTestId("quick-ai-off")).toContainText("외부 AI 전송이 꺼져 있습니다");

  await toggle.click();
  await expect(indicator).toContainText("켜짐 (test-fake)");
  await expect(toggle).toHaveText("끄기");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  // 간단 분석 화면도 새로고침 없이 반영
  await expect(page.getByTestId("quick-ai-off")).toHaveCount(0);

  await toggle.click();
  await expect(indicator).toContainText("꺼짐");
  await expect(page.getByTestId("quick-ai-off")).toContainText("외부 AI 전송이 꺼져 있습니다");

  expect(puts).toEqual([
    { body: { enabled: true }, client: "web" },
    { body: { enabled: false }, client: "web" },
  ]);
});

test("E2E-32 AI 제공자가 none이면 켜기 버튼은 꺼져 있고, API로 켜려 해도 409", async ({ page, request }) => {
  await page.goto("/#quick");
  const toggle = page.getByTestId("external-toggle");
  await expect(page.getByTestId("external-indicator")).toContainText("꺼짐");
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveAttribute("title", /외부 AI 제공자가 설정되지 않음 \(현재: none\)/);

  const res = await request.put("/api/ai/external", {
    headers: { "X-DefectLens-Client": "web" },
    data: { enabled: true },
  });
  expect(res.status()).toBe(409);
});
