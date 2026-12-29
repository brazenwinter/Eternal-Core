import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { asterFolderPreview } from "./vite-folder-preview";
import { coreMotionSites } from "./vite-motion-sites"; // Core 3.3.0 (tour Motion): long frames name their source
import { asterLanguages } from "./vite-languages";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), asterFolderPreview(), coreMotionSites(), asterLanguages()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "chrome120",
  },
});
