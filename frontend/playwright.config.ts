import { defineConfig, devices } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// One throw-away evidence folder per run, outside the repo and outside OneDrive.
// Set on process.env so worker processes see the same value.
// realpathSync.native: GitHub Windows 러너의 os.tmpdir()는 8.3 짧은 이름(C:\Users\RUNNER~1\...)이라
// 백엔드가 돌려주는 긴 경로(C:\Users\runneradmin\...)와 글자가 달라 E2E-06 경로 비교가 실패했음(2026-12-08 첫 CI).
process.env.DL_E2E_DATA ??= path.join(fs.realpathSync.native(os.tmpdir()), `defectlens-e2e-${Date.now()}`);

const BACKEND_PORT = 8766;
const FRONTEND_PORT = 5174;
const python = path.resolve(here, process.platform === "win32" ? "../backend/.venv/Scripts/python.exe" : "../backend/.venv/bin/python");

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${FRONTEND_PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: `"${python}" -m defectlens`,
      cwd: path.resolve(here, "../backend"),
      url: `http://127.0.0.1:${BACKEND_PORT}/api/health`,
      env: { DEFECTLENS_PORT: String(BACKEND_PORT), DEFECTLENS_DATA_DIR: process.env.DL_E2E_DATA! },
      reuseExistingServer: false,
    },
    {
      command: `npx vite --port ${FRONTEND_PORT} --strictPort`,
      url: `http://127.0.0.1:${FRONTEND_PORT}`,
      env: { DEFECTLENS_BACKEND: `http://127.0.0.1:${BACKEND_PORT}` },
      reuseExistingServer: false,
    },
  ],
});
