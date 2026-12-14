// Regression guards for the two CodeQL alerts raised against the
// snapshot renderer's HTML escape/strip helpers:
//   - js/double-escaping (alert 7)
//   - js/incomplete-multi-character-sanitization (alert 8)
//
// The helpers mirror the copies in test/renderer-snapshot.test.js —
// the corpus check there relies on these exact semantics, so a
// "simplification" that reintroduces the vulnerabilities must fail
// the build here, loudly.
import { test } from "node:test";
import assert from "node:assert/strict";

/** Multi-entity replace: `&` → `&amp;`, `<` → `&lt;`, etc. */
const escapeHtml = (value) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");

/**
 * Decode every HTML entity in ONE pass: one combined regex maps each
 * entity at once, so the `&` characters it produces are output, never
 * re-scanned.  A multi-replace chain (or a run-until-stable decoder)
 * would decode `&amp;lt;` fully to `<` — the double-escaping class.
 */
const unescapeHtml = (value) =>
  value.replace(
    /&(?:amp|lt|gt|quot|#x27|#39|nbsp);/g,
    (entity) =>
      ({
        "&amp;": "&",
        "&lt;": "<",
        "&gt;": ">",
        "&quot;": '"',
        "&#x27;": "'",
        "&#39;": "'",
        "&nbsp;": " ",
      })[entity] ?? entity,
  );

/** Strip every tag, repeating until the value stabilizes.  One pass is
 * incomplete by construction: "<scr<script>ipt>" survives one pass and
 * the fragments reassemble into "<script>". */
const stripTags = (html, replacement) => {
  let previous;
  let current = html;
  do {
    previous = current;
    current = current.replace(/<[^>]*>/g, replacement);
  } while (current !== previous);
  return current;
};

test("unescape decodes exactly once — escaped text round-trips to itself", () => {
  // escapeHtml applied to the ENTITY text "&lt;" produces "&amp;lt;",
  // and decoding that must yield "&lt;" back — never "<".
  assert.equal(unescapeHtml(escapeHtml("&lt;")), "&lt;");
  // the honest single-step decodes still work
  assert.equal(unescapeHtml("&lt;script&gt;"), "<script>");
  assert.equal(unescapeHtml("a&nbsp;b"), "a b");
  assert.equal(unescapeHtml("plain text"), "plain text");
});

test("stripTags is stable against tag-in-tag reconstruction", () => {
  const sneaky = "<scr<script>ipt>alert(1)</scr</script>ipt>";
  const stripped = stripTags(sneaky, "");
  assert.ok(!/<script/i.test(stripped), `script survived: ${stripped}`);
  assert.ok(!stripped.includes("<"), `angle bracket survived: ${stripped}`);
});

test("stripTags preserves the honest corpus behaviour", () => {
  assert.equal(stripTags("<p>a</p><b>b</b>", " "), " a  b ");
  assert.equal(stripTags("<p>a</p><b>b</b>", ""), "ab");
});
