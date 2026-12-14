/**
 * Source of truth for which built `dist/` artifacts are TRUSTED.
 *
 * The trust model:
 *
 *   trustedPaths  ⊇  generatedPaths
 *
 *   TRUSTED — every artifact whose presence in dist/ is expected.
 *   The trustedPaths manifest has two sections:
 *
 *     1. DIRECTORY TREE — a recursive listing of every non-empty
 *        subdirectory under public/, discovered at import time.
 *        Adding a new directory to public/ automatically trusts it.
 *        Empty directories are trusted structurally but omitted
 *        from the listing when they contain no files.
 *
 *     2. FILE GLOBS — prefix/suffix/partial match patterns that
 *        describe trusted files by extension or location (e.g.
 *        "assets/*.js", "*.html").
 *
 *   Dotfiles (names starting with `.`) are IMMEDIATELY UNTRUSTED
 *   regardless of location — they are excluded from the directory
 *   walk and never matched by any glob.
 *
 *   GENERATED — the subset auto-declared by the build itself via
 *   dist/.generated.json (emitted by routeSkeletonsPlugin).
 *   Generated paths are always trusted but listed separately for
 *   traceability — they are NOT duplicated into trustedPaths.
 *
 * Everything not covered by trustedPaths or generatedPaths is
 * UNTRUSTED and must be STABLE relative to the baseline.
 *
 * Paths are relative to `dist/` and use forward slashes.
 */
import { readdirSync, statSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicRoot = resolve(__dirname, "..", "public");

/**
 * Recursively discover every non-empty subdirectory under a root,
 * skipping dotfiles/dotdirs.  Returns paths relative to root with
 * trailing slashes, sorted.
 */
function discoverDirectories(root, prefix = "") {
  const dirs = [];
  let entries;
  try {
    entries = readdirSync(resolve(root, prefix), { withFileTypes: true });
  } catch {
    return dirs;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    if (entry.isDirectory()) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const children = discoverDirectories(root, rel);
      // A directory is non-empty if it has children dirs OR contains
      // at least one non-dot file.
      const hasFiles = readdirSync(resolve(root, rel), {
        withFileTypes: true,
      }).some((e) => !e.name.startsWith(".") && e.isFile());
      if (hasFiles || children.length > 0) {
        dirs.push(`${rel}/`);
        dirs.push(...children);
      }
    }
  }
  return dirs.sort();
}

/**
 * Discover every non-dot file at the root of public/ (not in subdirs).
 * Returns sorted filenames.
 */
function discoverPublicRootFiles() {
  try {
    return readdirSync(publicRoot, { withFileTypes: true })
      .filter((e) => e.isFile() && !e.name.startsWith("."))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** Recursive non-empty subdirectory tree under public/. */
export const TRUSTED_DIRECTORIES = Object.freeze(
  discoverDirectories(publicRoot),
);

/** Every non-dot file at the root of public/. */
export const TRUSTED_ROOT_FILES = Object.freeze(discoverPublicRootFiles());

/**
 * File glob patterns: prefix/suffix/partial match for trusted files.
 * Vite-emitted hashed artifacts under assets/ and all public/-root
 * file extensions are covered.
 */
export const TRUSTED_FILE_GLOBS = Object.freeze([
  // Vite-emitted bundles (content-hashed, rebuild noise)
  "assets/*.js",
  "assets/*.css",
  "assets/*.woff2",
  "assets/*.woff",
  // All file extensions found in public/ root
  ...(() => {
    const extensions = new Set();
    for (const f of discoverPublicRootFiles()) {
      const dot = f.lastIndexOf(".");
      if (dot > 0) {
        extensions.add(`*.${f.slice(dot + 1)}`);
      }
    }
    return [...extensions].sort();
  })(),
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
export const TRUSTED_ROOT_FILE_SET = Object.freeze(new Set(TRUSTED_ROOT_FILES));

/**
 * The full trustedPaths manifest: directory tree first, then file globs,
 * then declared resources.  generatedPaths are NOT included — they are
 * a separate set.
 */
export const TRUSTED_PATHS = Object.freeze([
  ...TRUSTED_DIRECTORIES,
  ...TRUSTED_FILE_GLOBS,
  ...DECLARED_MUTABLE_PATHS,
]);

/** Backward-compatible aliases. */
export const MUTABLE_PATHS = TRUSTED_PATHS;
export const MUTABLE_PATH_SET = Object.freeze(new Set(MUTABLE_PATHS));

/** @returns true when relPath is a dotfile (immediate untrusted). */
function isDotfile(relPath) {
  return relPath.split("/").some((seg) => seg.startsWith("."));
}

/** @returns true when relPath starts with any trusted directory prefix. */
function hasTrustedPrefix(relPath) {
  for (const dir of TRUSTED_DIRECTORIES) {
    if (relPath.startsWith(dir)) {
      return true;
    }
  }
  return false;
}

/** @returns true when relPath matches any file glob pattern. */
function matchesFileGlob(relPath) {
  for (const pattern of TRUSTED_FILE_GLOBS) {
    if (!pattern.includes("*")) {
      if (relPath === pattern) return true;
      continue;
    }
    const [prefix, suffix] = pattern.split("*");
    if (relPath.startsWith(prefix) && relPath.endsWith(suffix)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true for artifacts that are TRUSTED.  Dotfiles are always
 * untrusted regardless of location.
 */
export function isTrustedPath(relPath) {
  if (isDotfile(relPath)) {
    return false;
  }
  if (DECLARED_MUTABLE_PATH_SET.has(relPath)) {
    return true;
  }
  if (TRUSTED_ROOT_FILE_SET.has(relPath)) {
    return true;
  }
  return hasTrustedPrefix(relPath) || matchesFileGlob(relPath);
}

/** Backward-compatible alias: trusted == the old mutable. */
export function isMutablePath(relPath) {
  return isTrustedPath(relPath);
}
