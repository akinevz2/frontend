import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { resolveDirection } from "../src/themes/pageSlide/direction.ts";

/* loading.css stays linked for the page's whole life (index.html <link>
 * AND src/styles/index.css's @import), so an unscoped animation killer
 * there silences every transition for good - the departing page stopped
 * dropping and the windows stopped folding. Kill rules must be scoped
 * to a boot state (e.g. body:not(.styles-loaded)). */
test("loading.css never disables animations or transitions globally", () => {
  const css = readFileSync(
    new URL("../public/loading.css", import.meta.url),
    "utf8",
  );
  const selectors =
    css.match(/([^{}]+)\{[^{}]*(?:animation|transition)\s*:\s*none[^{}]*\}/g) ??
    [];
  for (const rule of selectors) {
    assert.doesNotMatch(rule.split("{")[0], /(^|[\s,>~+*])\*(?:\s|$|[,>{])/);
  }
});

const order = ["/", "/music", "/links"];

test("later menu item arrives from the right, earlier from the left", () => {
  assert.equal(resolveDirection("/", "/links", order), "right");
  assert.equal(resolveDirection("/links", "/music", order), "left");
});

test("undecidable ordering slides downwards", () => {
  assert.equal(resolveDirection("/", "/", order), "down");
  assert.equal(resolveDirection("/", "/hidden", order), "down");
  assert.equal(resolveDirection("/x", "/music", order), "down");
});
