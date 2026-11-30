// Manual check for the two CodeQL alerts (js/double-escaping,
// js/incomplete-multi-character-sanitization) in
// test/renderer-snapshot.test.js — run: node test/codeql-fixes.manual.mjs
import assert from "node:assert/strict";

const escapeHtml = (value) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");

const unescapeHtml = (value) =>
  // Single-pass decode (one combined regex — the produced "&"
  // characters are output, never re-scanned; see the snapshot test's
  // copy for the CodeQL rationale).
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

// alert 7: escaped text must round-trip to ITSELF, never double-unescape
const once = escapeHtml("&lt;");
assert.equal(unescapeHtml(once), "&lt;", "double-unescape: got <");

// alert 8: the stabilizing strip kills tag-in-tag reconstructions
const stripTags = (html, replacement) => {
  let previous;
  let current = html;
  do {
    previous = current;
    current = current.replace(/<[^>]*>/g, replacement);
  } while (current !== previous);
  return current;
};
const sneaky = "<scr<script>ipt>alert(1)</scr</script>ipt>";
const stripped = stripTags(sneaky, "");
assert.ok(!/<script/i.test(stripped), `script survived: ${stripped}`);
assert.ok(!stripped.includes("<"), `angle brackets survived: ${stripped}`);

// the honest corpus cases still strip as before
assert.equal(stripTags("<p>a</p><b>b</b>", " "), " a  b ");
assert.equal(stripTags("<p>a</p><b>b</b>", ""), "ab");

console.log("both code-scanning fixes verified");
