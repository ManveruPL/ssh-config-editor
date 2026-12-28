import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Keep Rust errors visible when Vite runs under `tauri dev`.
  clearScreen: false,
  server: {
    // Must match `devUrl` in src-tauri/tauri.conf.json.
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  test: {
    // Tests that render something ask for jsdom in their first line.
    environment: "node",
    include: ["{src,tests}/**/*.test.{ts,tsx}"],
  },
});
