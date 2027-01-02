import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  test: {
    // App tests live under src/ and run with Vitest. Release/packaging scripts
    // are tested separately with `node --test scripts/release-scripts.test.mjs`.
    include: ["src/**/*.test.{ts,tsx}"],
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**", "**/target/**", "**/.git/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: "es2022",
    minify: "esbuild",
    sourcemap: false,
    // Emits dist/.vite/manifest.json; scripts/check-bundle-size.mjs uses it to
    // verify the initial chunk graph and heavy lazy chunks.
    manifest: true,
    // The on-demand export engine chunk (mediabunny + compositor) is ~586 kB
    // and never part of the initial graph (guarded by check:bundle); keep the
    // warning for anything larger or for entry regressions.
    chunkSizeWarningLimit: 650,
  },
});
