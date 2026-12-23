import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;
// Public distribution build: ATMOS_PUBLIC_BUILD=1 replaces the local-only wallpaper list
// (licence-unverified imports, TASK 047) with an empty one, so none of those images is bundled.
const publicBuild = process.env.ATMOS_PUBLIC_BUILD === "1";
// Version shown in the UI comes from package.json (one source with tauri.conf.json / Cargo.toml; RC1).
// @ts-expect-error type error without @types/node package
import { readFileSync, existsSync } from "node:fs";
const appVersion = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version as string;
const stubPath = (f: string) => decodeURIComponent(new URL(f, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const publicStub = stubPath("./src/data/localWallpapers.public.ts");
// Legacy built-ins of unknown provenance (2026-12-22) are dev-only too.
const legacyStub = stubPath("./src/data/legacyWallpapers.public.ts");
// A checkout without those images (the public repository leaves them out) uses the empty list too,
// so development builds work there.
const legacyImagesPresent = existsSync(new URL("./src/assets/wallpapers/budapest-christmas-1.png", import.meta.url));

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  resolve: {
    alias: [
      ...(publicBuild ? [{ find: /^\.\/localWallpapers$/, replacement: publicStub }] : []),
      ...(publicBuild || !legacyImagesPresent ? [{ find: /^\.\/legacyWallpapers$/, replacement: legacyStub }] : []),
    ],
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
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
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
