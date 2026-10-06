import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    // UI tests mock Supabase and must not initialize a live third-party wallet.
    // Wallet runtime tests supply their own SDK mocks; the production build
    // guard separately verifies the configured client/server SDK boundary.
    env: { VITE_PRIVY_APP_ID: "" },
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
