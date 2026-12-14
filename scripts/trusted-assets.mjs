/**
 * Source of truth for which built `dist/` artifacts are TRUSTED.
 *
 * The trust model has three layers, each a superset of the next:
 *
 *   trustedPaths  ⊇  mutablePaths  ⊇  generatedPaths
 *
 *   1. TRUSTED — every artifact whose presence in dist/ is expected.
 *      Comprises:
 *        a. PUBLIC DIRECTORIES — every subdirectory of public/ (Vite
 *           copies public/* verbatim into dist/), so authored content,
 *           media, documents, images, addon packs, and blog posts are
 *           all trusted automatically.
 *        b. PUBLIC ROOT FILES — every file at the root of public/
 *           (favicon, resume, robots.txt, loading.css, etc.).
 *        c. VITE ASSET PATTERNS — content-hashed bundles and fonts
 *           under assets/ (rebuild noise).
 *        d. DECLARED RESOURCES — exact paths trusted as a matter of
 *           policy (LFS blobs, self-referential sidecars).
 *
 *   2. MUTABLE — the subset of trusted artifacts that are expected to
 *      CHANGE between otherwise-identical builds.  Covers everything
 *      above: public/ content changes, vite hash noise, LFS smudge
 *      variance.  A mutable artifact may be STABLE, CHANGED, or NEW.
 *
 *   3. GENERATED — the subset auto-declared by the build itself via
 *      dist/.generated.json (emitted by routeSkeletonsPlugin: one
 *      entry per generated page, including future routes and project
 *      pages).  Generated paths are always mutable and always trusted.
 *
 * Everything NOT covered is UNTRUSTED: stray configuration or non-media
 * files that landed in dist/ without a declaration.  Untrusted artifacts
 * must be STABLE relative to the baseline; a NEW/CHANGED untrusted
 * artifact is reported as unexpected.
 *
 * Paths are relative to `dist/` and use forward slashes.
 */
import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicRoot = resolve(__dirname, "..", "public");

/**
 * Auto-discover every subdirectory of public/ as a trusted prefix.
 * This is the single source of truth: adding a new directory to public/
 * automatically trusts it without editing this file.
 */
function discoverPublicPrefixes() {
  try {
    return readdirSync(publicRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => `${e.name}/`)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Auto-discover every file at the root of public/ as a trusted path.
 */
function discoverPublicRootFiles() {
  try {
    return readdirSync(publicRoot, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** Every subdirectory of public/: each one is a trusted prefix. */
export const TRUSTED_PREFIXES = Object.freeze(discoverPublicPrefixes());

/** Every file at the root of public/. */
export const TRUSTED_ROOT_FILES = Object.freeze(discoverPublicRootFiles());

/**
 * Vite-emitted hashed artifacts inside assets/: bundles
 * (index-*.css, toastify-*.css, *.js) and fonts.  Hashed names + chunk
 * hashing/module ordering can legitimately vary between rebuilds.
 * Hand-copied public/ files land at the dist ROOT, never in assets/.
 */
export const TRUSTED_ASSET_PATTERNS = Object.freeze([
  "assets/*.js",
  "assets/*.css",
  "assets/*.woff2",
  "assets/*.woff",
]);

/** Exact declared resources: trusted as a matter of policy. */
export const DECLARED_MUTABLE_PATHS = Object.freeze([
  // LFS: digest depends on whether the checkout smudged the pointer
  "dist.7z",
  // rewritten on every build by write-dist-checksums.mjs itself
  "documents/drift-report.json",
  // excluded from the manifest walk; declared for documentation
  "checksums.txt",
]);

export const DECLARED_MUTABLE_PATH_SET = Object.freeze(
  new Set(DECLARED_MUTABLE_PATHS),
);
export const TRUSTED_PREFIX_SET = Object.freeze(new Set(TRUSTED_PREFIXES));
export const TRUSTED_ROOT_FILE_SET = Object.freeze(new Set(TRUSTED_ROOT_FILES));

/**
 * The full trusted set: everything that is expected to exist in dist/.
 * trustedPaths ⊇ mutablePaths ⊇ generatedPaths.
 */
export const MUTABLE_PATHS = Object.freeze([
  ...TRUSTED_PREFIXES,
  ...TRUSTED_ROOT_FILES,
  ...TRUSTED_ASSET_PATTERNS,
  ...DECLARED_MUTABLE_PATHS,
]);

export const MUTABLE_PATH_SET = Object.freeze(new Set(MUTABLE_PATHS));

/** @returns true when relPath starts with any trusted directory prefix. */
function hasTrustedPrefix(relPath) {
  for (const prefix of TRUSTED_PREFIXES) {
    if (relPath.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

/** @returns true when relPath matches a trusted assets/ hash pattern. */
function matchesTrustedAssetPattern(relPath) {
  for (const pattern of TRUSTED_ASSET_PATTERNS) {
    const [prefix, suffix] = pattern.split("*");
    if (relPath.startsWith(prefix) && relPath.endsWith(suffix)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true for artifacts that are TRUSTED: allowed to be present
 * and to vary between builds.
 */
export function isTrustedPath(relPath) {
  if (DECLARED_MUTABLE_PATH_SET.has(relPath)) {
    return true;
  }
  if (TRUSTED_ROOT_FILE_SET.has(relPath)) {
    return true;
  }
  return hasTrustedPrefix(relPath) || matchesTrustedAssetPattern(relPath);
}

/** Backward-compatible alias: trusted == the old mutable. */
export function isMutablePath(relPath) {
  return isTrustedPath(relPath);
}
