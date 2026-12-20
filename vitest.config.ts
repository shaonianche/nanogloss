import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"
import { WxtVitest } from "wxt/testing/vitest-plugin"

export default defineConfig({
  // Resolves `#imports` and backs `browser.storage` with WXT's in-memory fake browser.
  plugins: [WxtVitest()],
  resolve: {
    // Same alias as the tsconfig paths, so sources under test can import "@/...".
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    // `readSelection` reads `window.getSelection()` and the document, so the tests need a DOM.
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.ts"],
    coverage: {
      // Report every source file, so one that no test imports shows up as uncovered.
      include: ["src/**/*.{ts,tsx}"],
      reporter: ["text"],
    },
  },
})
