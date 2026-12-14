/**
 * Font CDN manifest and availability probe.
 *
 * Fonts are served from raw.githubusercontent.com (see
 * src/styles/fonts-cdn.css); nothing woff/woff2 is packaged.  This module
 * is the single source of truth for that contract:
 *
 *   - REMOTE_BASES maps each remote URL prefix to the local npm/vendored
 *     source that can replace it when GitHub stops serving the files.
 *   - extractFontRefs(cssText) lists every remote font URL a stylesheet
 *     references.
 *   - checkRemoteAvailability() HEADs each URL (parallel, 8 s timeout).
 *   - applyFallback() copies the npm-sourced counterparts into
 *     public/blog/references/fonts/<group>/ so the NEXT build ships them;
 *     the plugin in build/fontCdnFallbackPlugin.ts rewrites the CSS URLs
 *     at build time when the probe fails.
 *
 * Everything under blog/ is a trusted key directory, so fallback fonts
 * deployed to public/blog/references/fonts/ are automatically trusted in
 * the checksums pass.
 */
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";

/**
 * Remote URL prefix → { localBase, fallbackBase }.
 *   localBase     — npm/vendored directory holding the same filenames.
 *   fallbackBase  — public/-relative directory files are copied to when
 *                   the remote is unavailable (served at /blog/...).
 */
export const REMOTE_BASES = [
  {
    name: "fira-code",
    remoteBase:
      "https://raw.githubusercontent.com/fontsource/font-files/main/fonts/google/fira-code/files/",
    // via npm: the @fontsource/fira-code package ships the identical files
    localBase: "node_modules/@fontsource/fira-code/files/",
    fallbackBase: "blog/references/fonts/fira-code/",
  },
  {
    name: "xp",
    remoteBase:
      "https://raw.githubusercontent.com/akinevz2/XP.css/main/gui/fonts/converted/",
    // via the vendored xp.css submodule (the fork's own repo)
    localBase: "xp.css/gui/fonts/converted/",
    fallbackBase: "blog/references/fonts/xp/",
  },
];

/** Match a remote font URL against the known bases. */
export function matchRemoteBase(url) {
  return REMOTE_BASES.find((base) => url.startsWith(base.remoteBase)) ?? null;
}

/** Local npm/vendored source for a remote font URL, or null. */
export function localSourceFor(url, projectRoot) {
  const base = matchRemoteBase(url);
  if (!base) {
    return null;
  }
  const fileName = url.slice(base.remoteBase.length);
  return path.resolve(projectRoot, base.localBase, fileName);
}

/** public/-relative fallback path (forward slashes) for a remote URL. */
export function fallbackPathFor(url) {
  const base = matchRemoteBase(url);
  if (!base) {
    return null;
  }
  const fileName = url.slice(base.remoteBase.length);
  return `${base.fallbackBase}${fileName}`;
}

/** Extract every remote font URL referenced by a stylesheet. */
export function extractFontRefs(cssText) {
  const urls = new Set();
  const re =
    /url\(\s*["']?(https:\/\/raw\.githubusercontent\.com\/[^"')\s]+)["']?\s*\)/g;
  for (const match of cssText.matchAll(re)) {
    if (matchRemoteBase(match[1])) {
      urls.add(match[1]);
    }
  }
  return [...urls].sort();
}

/** Extract every local fallback font URL (/blog/references/fonts/...). */
export function extractFallbackRefs(cssText) {
  return [
    ...cssText.matchAll(
      /url\(\s*["']?(\/blog\/references\/fonts\/[^"')\s]+)["']?\s*\)/g,
    ),
  ]
    .map((m) => m[1])
    .sort();
}

/**
 * HEAD each remote URL in parallel.  Returns
 * { available: url[], unavailable: url[] } — a URL counts as available
 * only when the server answers 200 within the timeout.
 */
export async function checkRemoteAvailability(urls, { timeoutMs = 8000 } = {}) {
  const available = [];
  const unavailable = [];
  await Promise.all(
    urls.map(async (url) => {
      try {
        const response = await fetch(url, {
          method: "HEAD",
          cache: "no-store",
          signal: AbortSignal.timeout(timeoutMs),
        });
        (response.ok ? available : unavailable).push(url);
      } catch {
        unavailable.push(url);
      }
    }),
  );
  return { available, unavailable };
}

/**
 * Copy the npm/vendored counterparts of every remote font URL into
 * public/blog/references/fonts/<group>/.  Returns the list of public/
 * -relative fallback paths written.  Throws when a local source is
 * missing — the npm package must ship the files the CDN used to.
 */
export async function applyFallback(urls, projectRoot, publicRoot) {
  const written = [];
  for (const url of urls) {
    const localSource = localSourceFor(url, projectRoot);
    if (!localSource) {
      throw new Error(`no local source declared for ${url}`);
    }
    const fallbackRel = fallbackPathFor(url);
    if (!fallbackRel) {
      continue;
    }
    const target = path.resolve(publicRoot, fallbackRel);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(localSource, target);
    written.push(fallbackRel);
  }
  return written;
}
