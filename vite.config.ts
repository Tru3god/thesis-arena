// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { createRequire } from "node:module";
import path from "node:path";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    plugins: [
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
  },
});
