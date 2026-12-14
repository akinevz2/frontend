import assert from "node:assert/strict";
import { test } from "node:test";
import { isMutablePath } from "../scripts/mutable-assets.mjs";

test("blog post artifacts are mutable, so new posts are never drift", () => {
  // posts at the blog root and in subdirectories
  assert.equal(isMutablePath("blog/new-post.md"), true);
  assert.equal(isMutablePath("blog/random/google.md"), true);
  // post attachments
  assert.equal(isMutablePath("blog/P5kKjYA.png"), true);
  assert.equal(isMutablePath("blog/exhausted.txt"), true);
  // non-ASCII post filenames survive path checks
  assert.equal(isMutablePath("blog/рунисч-глоссарий.md"), true);
  // embedded post documents
  assert.equal(isMutablePath("stories/1.md"), true);
});

test("generated pages match file globs (trusted via extension, not hand-listed)", () => {
  // generated pages like blog.html match *.html — trusted via the
  // auto-discovered file glob, no hand-listing needed.
  assert.equal(isMutablePath("blog.html"), true);
  assert.equal(isMutablePath("webuser/index.html"), true);
  // paths with no matching glob or directory are untrusted
  assert.equal(isMutablePath("webuser/data.conf"), false);
});

test("LFS and self-referential artifacts are mutable", () => {
  // LFS: digest depends on whether the checkout smudged the pointer
  assert.equal(isMutablePath("dist.7z"), true);
  // rewritten on every build by write-dist-checksums.mjs itself
  assert.equal(isMutablePath("documents/drift-report.json"), true);
});

test("vite-emitted bundles are mutable (rebuild noise)", () => {
  // hashed names + chunk hashing/module ordering vary between rebuilds
  assert.equal(isMutablePath("assets/index-D4oX1XA7.js"), true);
  assert.equal(isMutablePath("assets/index-8bBd-nO8.css"), true);
  assert.equal(isMutablePath("assets/toastify-DVtug25g.css"), true);
});

test("public/ root files are trusted; dotfiles and unknown paths are not", () => {
  assert.equal(isMutablePath("spinner.svg"), true);
  assert.equal(isMutablePath("loading.css"), true);
  assert.equal(isMutablePath("favicon.ico"), true);
  // dotfiles are immediately untrusted
  assert.equal(isMutablePath(".env"), false);
  assert.equal(isMutablePath("blog/.hidden"), false);
  // files not matching any glob or directory are untrusted
  assert.equal(isMutablePath("stray.conf"), false);
});
