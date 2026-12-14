import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { manualChunks } from "./build/chunks.ts";
import {
  DEV_HOST,
  DEV_PORT,
  ROOT,
  PUBLIC,
  SECURITY_HEADERS,
} from "./build/env.ts";
import { blogDocumentsPlugin } from "./build/blogDocumentsPlugin.ts";
import { contentTreesPlugin } from "./build/contentTreesPlugin.ts";
import { cssSourceMapCommentPlugin } from "./build/cssSourceMapCommentPlugin.ts";
import { stripXpFontFacePlugin } from "./build/stripXpFontFacePlugin.ts";
import { fontCdnFallbackPlugin } from "./build/fontCdnFallbackPlugin.ts";
import { routeSkeletonsPlugin } from "./build/routeSkeletonsPlugin.ts";
import { projectMtimesPlugin } from "./build/projectMtimesPlugin.ts";
import { contentTargetsPlugin } from "./build/contentTargetsPlugin.ts";
import legacy from "@vitejs/plugin-legacy";

const fromRoot = (p: string) => path.resolve(ROOT, p);

export default defineConfig({
  publicDir: "public",
  resolve: {
    alias: {
      "@": fromRoot("src"),
      "@public": fromRoot("public"),
      "@content": fromRoot("src/content"),
      // xp.css is the git submodule (akinevz2/XP.css fork, branch
      // build-system-modernization); its dist/ is built by node build.js,
      // not shipped, so resolve the bare "xp.css/..." specifiers there.
      "xp.css": fromRoot("xp.css"),
    },
  },
  plugins: [
    react(),
    blogDocumentsPlugin(),
    contentTreesPlugin(),
    routeSkeletonsPlugin(),
    projectMtimesPlugin(path.resolve(ROOT, "src/content/projects")),
    contentTargetsPlugin(PUBLIC, path.resolve(ROOT, "src/content")),
    // The 98.css dist ships sourceMappingURL comments into the bundle; the
    // maps are not deployed, so Firefox logs a 404 for each. Strip them.
    cssSourceMapCommentPlugin(),
    // Fonts come from raw.githubusercontent.com (see src/styles/fonts-cdn.css);
    // strip 98.css's own @font-face blocks so no woff/woff2 is packaged.
    stripXpFontFacePlugin(),
    // If GitHub stops serving the raw font files, fall back to the npm
    // copies under public/blog/references/ for this build.
    fontCdnFallbackPlugin(fromRoot(".")),
    // Older browsers (QtWebEngine 5.15 = Chromium 87, 2020): the legacy
    // plugin injects ONLY the missing language features — detected against
    // the targets — into the modern bundle (modernPolyfills) and emits a
    // second, transpiled bundle for browsers without ES module support.
    // Never import "core-js/stable" by hand: that ships every polyfill to
    // every visitor.
    legacy({
      targets: ["defaults", "chrome 87"],
      modernPolyfills: [
        "es.object.has-own",
        "es.array.at",
        "es.string.at-alternative",
        "es.array.find-last",
        "es.array.find-last-index",
        "es.promise.any",
        "es.global-this",
        "es.object.from-entries",
      ],
      renderLegacyChunks: false,
    }),
  ],
  build: {
    cssMinify: false,
    rollupOptions: { output: { manualChunks } },
  },
  server: {
    host: DEV_HOST,
    port: DEV_PORT,
    strictPort: true,
    cors: false,
    allowedHosts: ["ws-vision", ".ws-vision"], // remote dev machine hostname
    headers: SECURITY_HEADERS,
    watch: { usePolling: true },
  },
  preview: {
    host: DEV_HOST,
    port: DEV_PORT,
    strictPort: true,
    headers: SECURITY_HEADERS,
  },
});
