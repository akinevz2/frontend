import type { Plugin } from "vite";

/**
 * Strips the @font-face blocks that reference `fonts/converted/...` out
 * of the bundled xp.css stylesheet (the submodule's dist fonts).
 *
 * The fonts are served from raw.githubusercontent.com instead (the
 * akinevz2/XP.css fork repo), declared by src/styles/fonts-cdn.css —
 * imported after 98.css so the CDN declarations win font matching. This
 * keeps every woff/woff2 file out of dist/assets/ (smaller deployment,
 * no font hashing in the checksums walk) while the browser loads fonts
 * straight from GitHub's raw CDN.
 *
 * In-process transform only: no extra script, process or I/O during
 * builds or deploys.
 */
export function stripXpFontFacePlugin(): Plugin {
  const fontFaceWithConvertedFonts =
    /@font-face\s*\{[^{}]*fonts\/converted\/[^{}]*\}/g;

  return {
    name: "strip-xp-font-face",
    enforce: "pre",
    transform(code, id) {
      if (!id.includes("xp.css") || !id.includes(".css")) {
        return null;
      }
      if (!fontFaceWithConvertedFonts.test(code)) {
        return null;
      }
      fontFaceWithConvertedFonts.lastIndex = 0;
      return {
        code: code.replace(fontFaceWithConvertedFonts, ""),
        map: null,
      };
    },
  };
}
