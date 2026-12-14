import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  applyFallback,
  checkRemoteAvailability,
  extractFontRefs,
  REMOTE_BASES,
} from "../scripts/font-cdn.mjs";
import type { Plugin } from "vite";

/**
 * Availability-gated font source switching.
 *
 * At build start, HEADs every raw.githubusercontent.com font URL that
 * src/styles/fonts-cdn.css references.  When GitHub still serves them all,
 * the stylesheet passes through untouched and no font file is packaged.
 *
 * When ANY of them is unavailable (terminated, removed, or maliciously
 * made unreachable), the fonts are sourced from the local npm/vendored
 * copies instead: the files are copied into
 * public/blog/references/fonts/<group>/ (a trusted key directory, so the
 * checksums pass accepts them) and the stylesheet's remote URLs are
 * rewritten to /blog/references/fonts/... for THIS build only.
 *
 * In-process: one batched HEAD probe + file copies, no extra script or
 * process spawned during builds or deploys.
 */
export function fontCdnFallbackPlugin(projectRoot: string): Plugin {
  let rewriteToLocal = false;

  const stylesheetId = path.resolve(projectRoot, "src/styles/fonts-cdn.css");

  const rewrite = (code: string) =>
    REMOTE_BASES.reduce(
      (text: string, base: { remoteBase: string; fallbackBase: string }) =>
        text.split(base.remoteBase).join("/" + base.fallbackBase),
      code,
    );

  return {
    name: "font-cdn-fallback",
    enforce: "pre",
    async buildStart() {
      try {
        const css = await readFile(stylesheetId, "utf8");
        const refs = extractFontRefs(css);
        if (refs.length === 0) {
          return;
        }
        const { unavailable } = await checkRemoteAvailability(refs);
        if (unavailable.length === 0) {
          return;
        }
        process.stdout.write(
          `[font-cdn-fallback] ${unavailable.length}/${refs.length} CDN font URL(s) ` +
            `unreachable — sourcing fonts via npm into public/blog/references/\n`,
        );
        for (const url of unavailable) {
          process.stdout.write(`  unavailable: ${url}\n`);
        }
        // Self-contain the whole stylesheet, not just the failed files:
        // mixed CDN + local sourcing would break the moment a second
        // remote disappears between this build and the next.
        await applyFallback(
          refs,
          projectRoot,
          path.resolve(projectRoot, "public"),
        );
        rewriteToLocal = true;
      } catch (error) {
        // The probe must never break the build: if the fallback machinery
        // itself fails, keep shipping the CDN URLs (fail-visible via the
        // checksums pass, which re-verifies availability independently).
        process.stderr.write(
          `[font-cdn-fallback] probe failed, shipping CDN URLs unchanged: ` +
            `${error instanceof Error ? error.message : String(error)}\n`,
        );
      }
    },
    transform(code, id) {
      if (!rewriteToLocal || id !== stylesheetId) {
        return null;
      }
      return { code: rewrite(code), map: null };
    },
  };
}
