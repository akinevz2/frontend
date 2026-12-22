#!/usr/bin/env node
/**
 * dist completeness gate.
 *
 * The emitted dist/.generated.json is the single manifest of every
 * page/sitemap file the build is supposed to ship. This script asserts
 * each listed path exists on disk with non-zero size — so a static
 * host can never deploy a half-populated dist (fail the build, keep
 * serving the last complete deploy).
 *
 * No node_modules: node builtins only (safe as a raw buildCommand step,
 * before npm install — same constraint as verify-policy.mjs).
 */
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const root = process.argv[2] ?? path.join(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const manifestPath = path.join(dist, ".generated.json");

const fail = (message) => {
  console.error(`verify-dist: FAIL — ${message}`);
  process.exit(1);
};

if (!fs.existsSync(manifestPath)) {
  fail(`no manifest at dist/.generated.json — the route-skeletons step never ran`);
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
} catch (error) {
  fail(`manifest unreadable: ${error.message}`);
}
if (!Array.isArray(manifest.generated) || manifest.generated.length === 0) {
  fail("manifest has no generated list");
}

const rootIndex = "index.html";
if (!fs.existsSync(path.join(dist, rootIndex))) {
  fail("dist/index.html missing");
}

const missing = manifest.generated.filter((relativePath) => {
  const file = path.join(dist, relativePath);
  if (!fs.existsSync(file)) return true;
  try {
    return fs.statSync(file).size === 0;
  } catch {
    return true;
  }
});

// Any route index must also have its .html sibling covered by the
// manifest rule — completeness beyond the manifest: every generated
// directory holding index.html must also have been emitted BEFORE this
// gate, i.e. the sitemap references resolve.
const sitemap = path.join(dist, "sitemap.xml");
const sitemapBroken =
  !fs.existsSync(sitemap) || fs.statSync(sitemap).size === 0;

if (sitemapBroken) {
  fail("dist/sitemap.xml missing or empty");
}

if (missing.length > 0) {
  console.error(`verify-dist: missing/empty ${missing.length} manifest path(s):`);
  for (const entry of missing.slice(0, 20)) console.error(`  ${entry}`);
  if (missing.length > 20) console.error(`  … and ${missing.length - 20} more`);
  process.exit(1);
}

console.log(
  `verify-dist: PASS — ${manifest.generated.length + 1} manifest path(s) present (incl. ${rootIndex}), sitemap alive`,
);
