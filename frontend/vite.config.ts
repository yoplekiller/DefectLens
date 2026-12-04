import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const BACKEND = process.env.DEFECTLENS_BACKEND ?? "http://127.0.0.1:8765";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { "/api": { target: BACKEND, changeOrigin: true } },
  },
  // Konva is ~300 kB of the bundle; this is a local app, so one chunk is fine.
  build: { chunkSizeWarningLimit: 800 },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
