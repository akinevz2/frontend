#!/usr/bin/env node
/**
 * Validates every file in the project against src/content/shared.json.
 *
 * Semantics of each manifest value:
 *
 *   null           Trusted, unverified — entire subtree skipped.
 *                  A child declaration under a null parent is an ERROR.
 *
 *   (absent key)   Undefined — inherits the accumulated set from the
 *                  nearest declared ancestor.  Files not covered by the
 *                  inherited set are UNMATCHED errors.  Directories with
 *                  no files and no declared children are silently fine.
 *
 *   [patterns]     Non-empty array — extends the inherited set for this
 *                  directory and its descendants.  Every pattern must
 *                  match ≥1 file in the subtree (DEAD PATTERN error).
 *                  Every file must be matched (UNMATCHED FILE error).
 *
 *   []             ILLEGAL — empty arrays are errors.  Either declare
 *                  patterns that prove presence, or use null to abstain.
 *
 * Additional structural rules:
 *
 *   - Dotfiles (names starting with `.`) are always skipped.
 *   - A child key under a null ancestor is an ERROR (null terminates
 *     the subtree unconditionally).
 *   - Every directory on disk must be accounted for: either an ancestor
 *     is null, or the directory inherits a set that covers its files,
 *     or it declares its own patterns.
 *
 * Exit 0 on clean pass, exit 1 on any violation.
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, "..");
const sharedPath = resolve(projectRoot, "src", "content", "shared.json");

const rules = JSON.parse(readFileSync(sharedPath, "utf8"));
const errors = [];

// ── Structural validation of the manifest itself ────────────────────

for (const [key, val] of Object.entries(rules)) {
  if (val === null) {
    continue;
  }
  if (!Array.isArray(val)) {
    errors.push(`INVALID VALUE  ${key}  must be null or a non-empty array`);
    continue;
  }
  if (val.length === 0) {
    errors.push(
      `EMPTY ARRAY  ${key}  empty arrays are illegal — declare patterns or use null`,
    );
    continue;
  }
  // Check: is any ancestor null?  Child of null parent is an error.
  const parts = key.replace(/\/$/, "").split("/");
  for (let i = 1; i < parts.length; i++) {
    const ancestorKey = parts.slice(0, i).join("/") + "/";
    if (rules[ancestorKey] === null) {
      errors.push(
        `NULL ANCESTOR  ${key}  declares patterns but ancestor ${ancestorKey} is null (subtree terminated)`,
      );
      break;
    }
  }
}

// ── Pattern matching ────────────────────────────────────────────────

function matchesPattern(filename, pattern) {
  if (!pattern.includes("*")) {
    return filename === pattern;
  }
  const [prefix, suffix] = pattern.split("*");
  return filename.startsWith(prefix) && filename.endsWith(suffix);
}

/** Collect the full inherited pattern set for a directory. */
function getInheritedSet(dirRel) {
  const parts = dirRel.replace(/\/$/, "").split("/").filter(Boolean);
  const patterns = new Set();
  for (let i = 1; i <= parts.length; i++) {
    const key = parts.slice(0, i).join("/") + "/";
    const val = rules[key];
    if (Array.isArray(val)) {
      val.forEach((p) => patterns.add(p));
    }
  }
  return patterns;
}

/** Check if a directory path (or any ancestor) is null-terminated. */
function isNullTerminated(dirRel) {
  const parts = dirRel.replace(/\/$/, "").split("/").filter(Boolean);
  for (let i = 1; i <= parts.length; i++) {
    const key = parts.slice(0, i).join("/") + "/";
    if (rules[key] === null) {
      return true;
    }
  }
  return false;
}

// ── Walk the project ────────────────────────────────────────────────

const seenDirs = new Set();
const dirOwnFiles = new Map(); // "dir/" -> Set<filename>

function walk(absDir, relDir) {
  const dirKey = relDir + "/";

  if (isNullTerminated(dirKey)) {
    return;
  }

  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      // Dotdirs still need to be checked for declaration
      if (entry.isDirectory()) {
        const dotKey = `${relDir}/${entry.name}/`;
        if (!isNullTerminated(dotKey)) {
          seenDirs.add(dotKey);
        }
      }
      continue;
    }

    const fullPath = join(absDir, entry.name);
    const rel = `${relDir}/${entry.name}`;

    if (entry.isDirectory()) {
      const childKey = rel + "/";
      seenDirs.add(childKey);
      walk(fullPath, rel);
    } else {
      // Record own file
      if (!dirOwnFiles.has(dirKey)) {
        dirOwnFiles.set(dirKey, new Set());
      }
      dirOwnFiles.get(dirKey).add(entry.name);

      // Check against inherited set
      const allowed = getInheritedSet(dirKey);
      if (allowed.size > 0) {
        const ok = [...allowed].some((p) => matchesPattern(entry.name, p));
        if (!ok) {
          errors.push(`UNMATCHED FILE  ${rel}`);
        }
      } else {
        // No inherited set at all — file is uncovered
        errors.push(`UNMATCHED FILE  ${rel}  (no inherited patterns)`);
      }
    }
  }
}

// Walk from project root — top-level dirs
const topEntries = readdirSync(projectRoot, { withFileTypes: true });
for (const entry of topEntries) {
  if (!entry.isDirectory()) {
    continue;
  }
  if (entry.name === "." || entry.name === "..") {
    continue;
  }
  const dirKey = entry.name + "/";
  seenDirs.add(dirKey);
  walk(join(projectRoot, entry.name), entry.name);
}

// ── Undeclared directory check ──────────────────────────────────────
// A directory needs accounting if: it has own files and no inherited
// set covers them, OR it's completely unknown to the manifest and not
// under a null ancestor.

for (const dirKey of seenDirs) {
  if (isNullTerminated(dirKey)) {
    continue;
  }
  const inherited = getInheritedSet(dirKey);
  const ownFiles = dirOwnFiles.get(dirKey);
  // Directory has files but zero inherited patterns — undeclared
  if (ownFiles && ownFiles.size > 0 && inherited.size === 0) {
    errors.push(
      `UNDECLARED DIRECTORY  ${dirKey}  (has files but no inherited patterns)`,
    );
  }
}

// ── Dead pattern check ──────────────────────────────────────────────
// Each pattern declared at a directory must match ≥1 file somewhere in
// that directory's subtree.

for (const [dirKey, patterns] of Object.entries(rules)) {
  if (!Array.isArray(patterns) || patterns.length === 0) {
    continue;
  }
  // Collect all filenames in the subtree
  const subtreeFiles = new Set();
  for (const [d, files] of dirOwnFiles) {
    if (d === dirKey || d.startsWith(dirKey)) {
      files.forEach((f) => subtreeFiles.add(f));
    }
  }
  for (const pattern of patterns) {
    const matched = [...subtreeFiles].some((f) => matchesPattern(f, pattern));
    if (!matched) {
      errors.push(
        `DEAD PATTERN  ${dirKey}  pattern "${pattern}" matches zero files in subtree`,
      );
    }
  }
}

// ── Report ──────────────────────────────────────────────────────────

if (errors.length > 0) {
  process.stderr.write(
    `\n${"=".repeat(72)}\n` +
      `  SHARED MANIFEST VIOLATION — ${errors.length} error(s)\n` +
      `${"=".repeat(72)}\n\n`,
  );
  for (const e of errors.sort()) {
    process.stderr.write(`  ${e}\n`);
  }
  process.stderr.write(
    `\n${"=".repeat(72)}\n` +
      `  Fix src/content/shared.json to account for every directory and file.\n` +
      `  null = trusted, skip subtree.  absent = inherit.  [globs] = extend.\n` +
      `${"=".repeat(72)}\n\n`,
  );
  process.exit(1);
}

const totalFiles = [...dirOwnFiles.values()].reduce((n, s) => n + s.size, 0);
process.stdout.write(
  `Shared manifest: ${seenDirs.size} directories, ${totalFiles} files — all matched\n`,
);
