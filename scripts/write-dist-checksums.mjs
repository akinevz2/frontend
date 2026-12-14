#!/usr/bin/env node
/**
 * Walks the built `dist/` directory, computes a SHA-256 for every file,
 * and writes a `checksums.txt` manifest.
 *
 * The manifest is written in TWO places:
 *   - `public/checksums.txt`  - committed to git, so the next deploy
 *                               ships it.
 *   - `dist/checksums.txt`    - copied into the deployed `dist/` so the
 *                               site actually serves it.
 *
 * Comparison baseline: the live `https://akinevz.com/checksums.txt` from
 * the previous deployment.  The script fetches it before walking `dist/`
 * and uses those entries as the "prev" values.
 *
 * The remote file is not exposed to crawlers: `public/robots.txt` and the
 * generated `dist/sitemap.xml` both exclude `/checksums.txt`.
 */
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  canonicalizeAssetRefs,
  isCanonicalizablePath,
} from "./asset-reference.mjs";
import {
  DECLARED_MUTABLE_PATHS,
  MUTABLE_PATHS,
  TRUSTED_PREFIXES,
  TRUSTED_ROOT_FILES,
  TRUSTED_ASSET_PATTERNS,
  isTrustedPath,
} from "./trusted-assets.mjs";
import {
  checkRemoteAvailability,
  extractFallbackRefs,
  extractFontRefs,
} from "./font-cdn.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const projectRoot = resolve(__dirname, "..");
const distRoot = resolve(projectRoot, "dist");
const publicRoot = resolve(projectRoot, "public");
const distChecksumsPath = resolve(distRoot, "checksums.txt");
const publicChecksumsPath = resolve(publicRoot, "checksums.txt");
const generatedManifestPath = resolve(distRoot, ".generated.json");

/**
 * Digest cache: re-hashing the full ~370 MB dist/ tree on every build
 * dominated the checksum step.  The cache maps a relative path to the
 * digest of its bytes keyed by (size, mtimeMs) — identical stat signals
 * mean the bytes cannot have changed since the last run, so the digest
 * is reused instead of recomputed.  Invalidates automatically whenever
 * vite rebuilds or rewrites a file (new size or mtime).  Stored under
 * node_modules/.cache/ so it never reaches git or the deployed site.
 */
const digestCacheDir = resolve(projectRoot, "node_modules", ".cache");
const digestCachePath = resolve(digestCacheDir, "dist-digests.json");

async function loadDigestCache() {
  try {
    const parsed = JSON.parse(await readFile(digestCachePath, "utf8"));
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return new Map();
    }
    return new Map(Object.entries(parsed));
  } catch {
    return new Map();
  }
}

async function saveDigestCache(cache) {
  await mkdir(digestCacheDir, { recursive: true });
  await writeFile(
    digestCachePath,
    `${JSON.stringify(Object.fromEntries(cache), null, 2)}\n`,
    "utf8",
  );
}

/**
 * Digest a file, reusing the cached digest when (size, mtimeMs) match.
 * Returns null when the cache entry is stale — the caller hashes it and
 * refreshes the entry.
 */
async function cachedSha256(filePath, cache, stat) {
  const key = relative(distRoot, filePath).replace(/\\/g, "/");
  const cached = cache.get(key);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
    return cached.digest;
  }
  return null;
}

/**
 * Sidecar written next to `checksums.txt` capturing any STABLE-invariant
 * violations observed during this run.  `verify-policy.mjs` reads it so the
 * drift gate runs in CI (where the remote baseline is reachable) rather
 * than only locally.  An empty violations array means "no drift".
 */
const driftReportPath = resolve(publicRoot, "documents", "drift-report.json");

/**
 * Soft-mutable policy: every artifact that originates from `public/`
 * (Vite copies `public/*` verbatim into `dist/`) is BRANCH-mutable by
 * convention — publishing new documents there is a legitimate content
 * change, never STABLE-invariant drift.  These artifacts are LISTED in
 * the drift report for observability but are never counted as
 * violations (a NEW entry has no live counterpart, so verifying it
 * against the baseline is impossible by definition).
 */
const softMutableViolations = [];
const publicSourcedPaths = new Set();

async function walkPublic() {
  publicSourcedPaths.clear();
  const publicFiles = await walk(publicRoot);
  for (const filePath of publicFiles) {
    publicSourcedPaths.add(relative(publicRoot, filePath).replace(/\\/g, "/"));
  }
}

/** Where the previous deployment's manifest lives. */
const REMOTE_CHECKSUMS_URL =
  process.env.CHECKSUMS_URL || "https://akinevz.com/checksums.txt";

/** Directory of the remote manifest; built artifacts are fetched here. */
const REMOTE_BASE_URL = REMOTE_CHECKSUMS_URL.replace(/checksums\.txt$/, "");

async function walk(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = resolve(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(fullPath)));
      continue;
    }

    if (entry.isFile()) {
      files.push(fullPath);
    }
  }

  return files;
}

/**
 * Fetch the previously deployed counterpart of a built artifact.
 *
 * Returns null when the remote is unreachable or the file does not exist
 * there yet — the caller then treats the artifact as unverifiable.
 */
async function fetchLiveCounterpart(relPath, cache) {
  if (cache.has(relPath)) {
    return cache.get(relPath);
  }

  let live = null;
  if (typeof fetch === "function") {
    try {
      const response = await fetch(`${REMOTE_BASE_URL}${encodeURI(relPath)}`, {
        cache: "no-store",
        headers: { Accept: "text/plain" },
      });
      if (response.ok) {
        live = await response.text();
      }
    } catch {
      live = null;
    }
  }
  cache.set(relPath, live);
  return live;
}

/**
 * Decide whether a non-STABLE non-mutable artifact actually drifted.
 *
 * Vite rebuilds every HTML entry page whenever any bundle's content hash
 * changes, so raw byte comparison reports false drift on unchanged pages.
 * Two false-positive classes are resolved against the live deployment:
 *
 *   - "live-match": the artifact is byte-identical to the live file but
 *     the baseline manifest predates it (baseline staleness).
 *   - "rehash-only": the page differs only in the content-hashed asset
 *     references Vite re-injects at build time.
 *
 * Anything else — including an unfetchable counterpart — is treated as
 * real drift, the loud failure mode.
 */
function classifyDrift({ relPath, localText, liveText }) {
  const localCanonical = isCanonicalizablePath(relPath)
    ? canonicalizeAssetRefs(localText)
    : localText;

  if (liveText === null) {
    return {
      drift: true,
      resolution: "unverifiable",
      note: "no counterpart at the baseline URL",
    };
  }

  if (localText === liveText) {
    return { drift: false, resolution: "live-match" };
  }

  if (localCanonical === canonicalizeAssetRefs(liveText)) {
    return { drift: false, resolution: "rehash-only" };
  }

  return { drift: true, resolution: "content-drift" };
}

/**
 * Parse a manifest of the form:
 *   `<sha256>  <relative-path>`
 * Two or more spaces separate the digest from the path.
 */
function parseChecksumsText(text) {
  const entries = new Map();

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    const [digest, relPath] = trimmed.split(/\s{2,}/);
    if (!digest || !relPath) {
      continue;
    }

    entries.set(relPath, digest);
  }

  return entries;
}

async function readRemoteChecksums() {
  if (typeof fetch !== "function") {
    return new Map();
  }

  try {
    const response = await fetch(REMOTE_CHECKSUMS_URL, {
      cache: "no-store",
      headers: { Accept: "text/plain" },
    });
    if (!response.ok) {
      return new Map();
    }
    const text = await response.text();
    return parseChecksumsText(text);
  } catch {
    return new Map();
  }
}

/**
 * Read the generated-artifact manifest that routeSkeletonsPlugin emits
 * (`dist/.generated.json`): every webapp-generated path it lists is
 * auto-marked mutable, so new routes and project pages never need a
 * hand-maintained mutable entry.
 *
 * Fail-loud policy: an existing but corrupt manifest throws (a build
 * tooling regression must not silently downgrade the gate); a missing
 * manifest only notes it — pages then fall back to the denylist in
 * mutable-assets.mjs and the live-reconcile in the drift gate.
 */
async function readGeneratedPaths() {
  let raw;
  try {
    raw = await readFile(generatedManifestPath, "utf8");
  } catch {
    process.stdout.write(
      `Note: no generated-artifact manifest at dist/.generated.json — ` +
        `generated pages are not auto-marked mutable (run vite build first)\n`,
    );
    return new Set();
  }

  const parsed = JSON.parse(raw);
  const list =
    parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed.generated
      : null;
  if (!Array.isArray(list) || list.some((p) => typeof p !== "string")) {
    throw new Error(
      `corrupt generated-artifact manifest: ` +
        `${relative(projectRoot, generatedManifestPath)} must be ` +
        `{ "generated": string[] }`,
    );
  }
  return new Set(list);
}

async function run() {
  const files = await walk(distRoot);
  const existing = await readRemoteChecksums();
  const generatedPaths = await readGeneratedPaths();
  await walkPublic();
  const rows = [];
  const driftViolations = [];
  const rehashOnly = [];
  const liveMatched = [];
  const liveCounterparts = new Map();
  const digestCache = await loadDigestCache();
  let cacheHits = 0;
  let cacheMisses = 0;
  const statsByPath = new Map();

  const declaredSet = new Set([
    ...DECLARED_MUTABLE_PATHS,
    ...TRUSTED_ROOT_FILES,
    ...generatedPaths,
  ]);

  for (const filePath of files.sort()) {
    // Skip the manifest file itself and the generated-artifact manifest so
    // neither appears in its own diff.
    if (filePath === distChecksumsPath || filePath === generatedManifestPath) {
      continue;
    }

    const relPath = relative(distRoot, filePath).replace(/\\/g, "/");
    const stat_ = await stat(filePath);
    const cachedDigest = await cachedSha256(filePath, digestCache, stat_);
    const digest =
      cachedDigest ??
      createHash("sha256")
        .update(await readFile(filePath, "utf8"))
        .digest("hex");
    if (cachedDigest) {
      cacheHits += 1;
    } else {
      cacheMisses += 1;
      digestCache.set(relPath, {
        size: stat_.size,
        mtimeMs: stat_.mtimeMs,
        digest,
      });
    }

    const previous = existing.get(relPath);
    const status = !previous
      ? "NEW"
      : previous === digest
        ? "STABLE"
        : "CHANGED";
    const generated = generatedPaths.has(relPath);
    const trusted = generated || isTrustedPath(relPath);

    rows.push(`${digest}  ${relPath}`);
    statsByPath.set(relPath, { digest, status, trusted, generated });

    // Drift gate: an untrusted artifact MUST be STABLE relative to the
    // remote baseline.  A trusted artifact may be STABLE, CHANGED, or NEW.
    if (!trusted && status !== "STABLE") {
      if (publicSourcedPaths.has(relPath)) {
        // Soft-trusted-reconciliation: public/-sourced artifact is
        // NEW/CHANGED.  List it, never gate on it — new public entries
        // cannot be verified against the baseline because they don't
        // exist there yet.
        softMutableViolations.push({ relPath, status });
      } else {
        const localText = await readFile(filePath, "utf8");
        const liveText = await fetchLiveCounterpart(relPath, liveCounterparts);
        const drift = classifyDrift({ relPath, localText, liveText });

        if (drift.drift) {
          driftViolations.push({
            relPath,
            status,
            prev: previous ?? null,
            next: digest,
            resolution: drift.resolution,
            ...(drift.note ? { note: drift.note } : {}),
          });
        } else if (drift.resolution === "rehash-only") {
          rehashOnly.push(relPath);
        } else {
          liveMatched.push(relPath);
        }
      }
    }
  }

  await saveDigestCache(digestCache);

  // Set-operation report: no more per-file [STABLE]/[CHANGED] dump.
  //
  //   missing    — declared mutable/trusted resources that are ABSENT
  //                from dist/ (the declaration promises a file the
  //                build did not produce).
  //   unexpected — artifacts PRESENT in dist/ that are neither trusted
  //                (key directories, declared resources, generated
  //                pages) nor STABLE relative to the baseline: stray,
  //                undeclared, untrusted files.
  //
  // Self-referential artifacts are excluded from the missing report:
  // checksums.txt is skipped by the walk itself and
  // documents/drift-report.json is written to public/ AFTER vite copies
  // public/ into dist/, so it lands in dist/ on the NEXT build only.
  const WALK_EXCLUDED = new Set([
    "checksums.txt",
    "documents/drift-report.json",
  ]);
  const presentPaths = new Set(statsByPath.keys());
  const declaredMissing = [...declaredSet]
    .filter((p) => !presentPaths.has(p) && !WALK_EXCLUDED.has(p))
    .sort();
  const unexpectedUntrusted = [...statsByPath.entries()]
    .filter(([relPath, info]) => !info.trusted && info.status !== "STABLE")
    .map(([relPath, info]) => ({ relPath, status: info.status }))
    .sort((a, b) => a.relPath.localeCompare(b.relPath));

  const trustedCount = [...statsByPath.values()].filter(
    (info) => info.trusted,
  ).length;
  const stableCount = [...statsByPath.values()].filter(
    (info) => info.status === "STABLE",
  ).length;
  process.stdout.write(
    `Checksums: ${rows.length} artifact(s) hashed ` +
      `(${cacheHits} from digest cache, ${cacheMisses} computed)\n` +
      `  trusted: ${trustedCount}, stable: ${stableCount}\n`,
  );

  // Font CDN availability gate: the built CSS must reference font URLs
  // the CDN actually still serves.  When GitHub has terminated access or
  // removed the files, the build's fallback (build/fontCdnFallbackPlugin.ts)
  // should have deployed npm copies to public/blog/references/fonts/ —
  // the pass then verifies those referenced files are present in dist/.
  // A mismatch in either direction is genuine drift: a deployed stylesheet
  // referencing fonts nothing serves would break typography site-wide.
  const fontCssFiles = [...statsByPath.keys()].filter(
    (relPath) => relPath.endsWith(".css") && !relPath.startsWith("documents/"),
  );
  let fontCssText = "";
  for (const relPath of fontCssFiles) {
    try {
      fontCssText += await readFile(resolve(distRoot, relPath), "utf8");
    } catch {
      // unreadable stylesheet: the walk already surfaced it
    }
  }
  const remoteFontRefs = extractFontRefs(fontCssText);
  const fallbackFontRefs = extractFallbackRefs(fontCssText);
  const fontCdnCheck = remoteFontRefs.length
    ? await checkRemoteAvailability(remoteFontRefs)
    : { available: [], unavailable: [] };
  const fallbackMissing = fallbackFontRefs.filter(
    (p) => !presentPaths.has(p.replace(/^\//, "")),
  );
  const fontCdn = {
    checkedAt: new Date().toISOString(),
    remoteReferenced: remoteFontRefs.length,
    remoteUnavailable: fontCdnCheck.unavailable,
    fallbackDeployed: fallbackFontRefs.length > 0,
    fallbackFiles: fallbackFontRefs.filter((p) =>
      presentPaths.has(p.replace(/^\//, "")),
    ),
  };
  if (remoteFontRefs.length > 0) {
    process.stdout.write(
      fontCdnCheck.unavailable.length === 0
        ? `Font CDN: ${remoteFontRefs.length} remote font URL(s) verified reachable\n`
        : `Font CDN: ${fontCdnCheck.unavailable.length}/${remoteFontRefs.length} ` +
            `remote font URL(s) UNREACHABLE:\n` +
            fontCdnCheck.unavailable.map((u) => `  ${u}\n`).join(""),
    );
  } else if (fallbackFontRefs.length > 0) {
    process.stdout.write(
      `Font CDN: npm fallback active — ${fallbackFontRefs.length} font file(s) ` +
        `served from /blog/references/fonts/\n`,
    );
  }
  for (const url of fontCdnCheck.unavailable) {
    driftViolations.push({
      relPath: url,
      status: "CHANGED",
      resolution: "font-cdn-unavailable",
      note: "stylesheet references a CDN font the remote no longer serves",
    });
  }
  for (const fallbackRef of fallbackMissing) {
    driftViolations.push({
      relPath: fallbackRef,
      status: "NEW",
      resolution: "font-cdn-fallback-missing",
      note: "stylesheet references a local fallback font absent from dist/",
    });
  }

  if (declaredMissing.length > 0) {
    const lines = declaredMissing.map((p) => `  MISSING  ${p}`);
    process.stdout.write(
      `${declaredMissing.length} declared resource(s) absent from dist/:\n` +
        `${lines.join("\n")}\n`,
    );
  }
  if (unexpectedUntrusted.length > 0) {
    const lines = unexpectedUntrusted.map(
      (v) => `  UNTRUSTED  ${v.relPath} (${v.status})`,
    );
    process.stdout.write(
      `${unexpectedUntrusted.length} unexpected, undeclared artifact(s) ` +
        `present in dist/ (untrusted):\n${lines.join("\n")}\n`,
    );
  }

  // Always emit a drift report so verify-policy can consume a definite
  // signal rather than relying on file presence.  `violations` contains
  // only genuine content drift; rebuild noise that was reconciled against
  // the live deployment is recorded separately for observability.
  const driftReport = JSON.stringify(
    {
      baselineUrl: REMOTE_CHECKSUMS_URL,
      generatedAt: new Date().toISOString(),
      // trustedPaths ⊇ mutablePaths ⊇ generatedPaths
      trustedPaths: [
        ...TRUSTED_PREFIXES,
        ...TRUSTED_ROOT_FILES,
        ...TRUSTED_ASSET_PATTERNS,
        ...DECLARED_MUTABLE_PATHS,
        ...[...generatedPaths].sort(),
      ],
      mutablePaths: [...MUTABLE_PATHS, ...[...generatedPaths].sort()],
      generatedPaths: [...generatedPaths].sort(),
      fontCdn,
      violationCount: driftViolations.length,
      violations: driftViolations,
      rehashOnlyCount: rehashOnly.length,
      rehashOnly,
      liveMatchCount: liveMatched.length,
      liveMatched,
      softMutableCount: softMutableViolations.length,
      softMutable: softMutableViolations,
    },
    null,
    2,
  );
  await writeFile(driftReportPath, `${driftReport}\n`, "utf8");

  if (driftViolations.length > 0) {
    const lines = driftViolations.map((v) => {
      const note = v.note ? ` — ${v.note}` : "";
      return `  ${v.relPath}: ${v.status} ${v.resolution}${note} (prev=${v.prev ?? "(none)"})`;
    });
    process.stderr.write(
      `Drift gate failed — ${driftViolations.length} non-mutable artifact(s) changed ` +
        `vs ${REMOTE_CHECKSUMS_URL}:\n${lines.join("\n")}\n`,
    );
  }

  const manifest = `${rows.join("\n")}\n`;

  // Write the deployed copy (`dist/checksums.txt`) and the source copy
  // (`public/checksums.txt`) so the next git commit and the next Render
  // deploy both carry the new manifest.
  await mkdir(distRoot, { recursive: true });
  await mkdir(publicRoot, { recursive: true });
  await writeFile(distChecksumsPath, manifest, "utf8");
  await writeFile(publicChecksumsPath, manifest, "utf8");

  // Belt-and-braces: if Vite ever changes how it copies `public/`, the
  // `dist/` copy is the authoritative served artifact, so a final copy
  // keeps the two in sync even if `public/checksums.txt` was deleted
  // before the build ran.
  await copyFile(publicChecksumsPath, distChecksumsPath).catch(() => {});

  process.stdout.write(
    `Wrote ${rows.length} checksums to ${distChecksumsPath}\n` +
      `                and to ${publicChecksumsPath}\n` +
      `Baseline: ${REMOTE_CHECKSUMS_URL}\n`,
  );
}

run().catch((error) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});

console.log("https://akinevz.dev/ was here");
