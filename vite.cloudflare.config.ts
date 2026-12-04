import { createRequire } from "node:module";
import path from "node:path";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { nitro } from "nitro/vite";

// Independent hosting entry point; the editor's vite.config.ts stays unchanged.
export default defineConfig({
    plugins: [
      tsconfigPaths(),
      tailwindcss(),
      tanstackStart({ server: { entry: "server" } }),
      nitro({
        preset: "cloudflare-module",
        compatibilityDate: "2026-12-01",
        output: { dir: ".output", serverDir: ".output/server", publicDir: ".output/public" },
        cloudflare: { nodeCompat: true, deployConfig: false },
      }),
      react(),
      {
        name: "solana-buffer-polyfill",
        enforce: "pre",
        resolveId(source) {
          if (source === "events" || source === "node:events")
            return createRequire(import.meta.url).resolve("events/");
          if (source === "node:buffer" || source === "buffer")
            return createRequire(import.meta.url).resolve("buffer/");
          return null;
        },
      },
    ],
    // Use the SDK browser transports on the Cloudflare Worker too (fetch/WebSocket).
    resolve: {
      alias: {
        "buffer/": createRequire(import.meta.url).resolve("buffer/"),
        events: createRequire(import.meta.url).resolve("events/"),
        "node:events": createRequire(import.meta.url).resolve("events/"),
        buffer: createRequire(import.meta.url).resolve("buffer/"),
        "node:buffer": createRequire(import.meta.url).resolve("buffer/"),
        "rpc-websockets": path.join(
          path.dirname(createRequire(import.meta.url).resolve("rpc-websockets")),
          "index.browser.mjs",
        ),
        "@solana/web3.js": path.join(
          path.dirname(createRequire(import.meta.url).resolve("@solana/web3.js")),
          "index.browser.esm.js",
        ),
      },
    },
    // Pre-bundle React and the router together so a late re-optimization can't
    // serve two React copies with different version hashes (null dispatcher crash).
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "@tanstack/react-router",
      ],
    },
});
