import assert from "node:assert/strict";
import { test } from "node:test";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
// The exact detection rule the client renderer and the SEO snapshot
// share — no local mirror that could drift from them.
import {
  figureBlockquoteImage,
  figureWindowNode,
} from "../src/lib/markdown.tsx";

const processor = unified()
  .use(remarkParse)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeSanitize, sanitizeSchemaImport());

// The schema lives in TS; the test runner imports it the same way the
// youtubeEmbed test does.
import { sanitizeSchema as schema } from "../src/lib/sanitizeSchema.ts";
function sanitizeSchemaImport() {
  return schema;
}

function process(md) {
  return processor.runSync(processor.parse(md));
}

function collect(node, tagName, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (node.tagName === tagName) acc.push(node);
  for (const child of node.children ?? []) collect(child, tagName, acc);
  return acc;
}

test("a blockquote that is exactly one image is a figure", () => {
  const tree = process("> ![radxa cubie a7a](/images/a.webp)\n");
  const [bq] = collect(tree, "blockquote");
  assert.ok(bq, "the blockquote exists");
  const img = figureBlockquoteImage(bq);
  assert.ok(img);
  assert.equal(img.src, "/images/a.webp");
  assert.equal(img.alt, "radxa cubie a7a");
  assert.ok(img.line > 0, "the remark line rides along for the store id");
});

test("the CommonMark paragraph wrapper still qualifies", () => {
  // Some pipelines hand back blockquote > paragraph > img; the rule
  // accepts both shapes.
  const tree = process("> ![a board](/images/b.png)\n");
  const [bq] = collect(tree, "blockquote");
  assert.ok(figureBlockquoteImage(bq));
});

test("a blockquote with a caption line is an ordinary quotation", () => {
  const tree = process("> ![a board](/images/a.webp)\n> _a caption line_\n");
  const [bq] = collect(tree, "blockquote");
  assert.equal(figureBlockquoteImage(bq), null);
});

test("a lazy-continuation caption joins the blockquote (authoring contract)", () => {
  // A caption line without its own "> " is a lazy continuation: it
  // JOINS the image's blockquote (with a remark-breaks <br>), which
  // then fails the exactly-one-image test and prints as an ordinary
  // quotation. The authoring contract: a BLANK line must separate the
  // figure blockquote from the caption paragraph.
  const tree = process("> ![a board](/images/a.webp)\n_caption line_\n");
  const [bq] = collect(tree, "blockquote");
  assert.equal(figureBlockquoteImage(bq), null);
});

test("a bare image outside a blockquote is not a figure", () => {
  const tree = process("![a board](/images/a.webp)\n");
  const [bq] = collect(tree, "blockquote");
  assert.equal(bq, undefined);
});

test("a blockquote of prose only is an ordinary quotation", () => {
  const tree = process("> some quoted prose\n");
  const [bq] = collect(tree, "blockquote");
  assert.equal(figureBlockquoteImage(bq), null);
});

test("the figure window node carries the figure theme and alt title", () => {
  const node = figureWindowNode({
    src: "/images/a.webp",
    alt: "radxa cubie a7a",
    line: 7,
  });
  assert.equal(node.themes[0], "figure");
  assert.equal(node.heading, "radxa cubie a7a");
  assert.match(node.id, /^figure-7-/);
  assert.equal(node.children[0].kind, "element");
});
