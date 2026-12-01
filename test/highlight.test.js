import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import rehypeRaw from "rehype-raw";
import { rehypeHighlightSubset } from "../src/lib/rehypeHighlightSubset.ts";
import rehypeSanitize from "rehype-sanitize";
import { visit } from "unist-util-visit";
import { sanitizeSchema } from "../src/lib/sanitizeSchema.ts";

// The exact pipeline src/lib/markdown.tsx runs (minus the YouTube embed
// plugin, irrelevant here); returns every element with its classes.
const processor = unified()
  .use(remarkParse)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeHighlightSubset)
  .use(rehypeSanitize, sanitizeSchema);

const process = async (markdown) => {
  const tree = await processor.run(processor.parse(markdown));
  const elements = [];
  // Braces matter: visit() treats a numeric return (els.push()'s new length)
  // as a "continue traversal at index N" directive, silently skipping nodes.
  visit(tree, "element", (el) => {
    elements.push([el.tagName, el.properties?.className ?? []]);
  });
  return elements;
};

const classes = (elements, tag) =>
  elements.filter(([name]) => name === tag).flatMap(([, cn]) => cn);

test("fenced code gets highlight.js language classes", async () => {
  const elements = await process("```ts\nconst answer: number = 42;\n```");
  assert.ok(classes(elements, "code").includes("language-ts"));
});

test("hljs token spans survive rehype-sanitize", async () => {
  const elements = await process("```js\nconst answer = 42; // note\n```");
  const spanClasses = classes(elements, "span");
  assert.ok(spanClasses.includes("hljs-keyword"));
  assert.ok(spanClasses.includes("hljs-comment"));
});

test("unknown languages still get the language class and plain code", async () => {
  const elements = await process("```notalanguage\nhello\n```");
  assert.ok(classes(elements, "code").includes("language-notalanguage"));
  // The text node stays plain inside the code element.
  const code = elements.find(([, cn]) => cn.includes("language-notalanguage"));
  assert.ok(code);
});

test("```shell fences highlight as session transcripts", async () => {
  const elements = await process("```shell\n> get docs\n```");
  const spanClasses = classes(elements, "span");
  assert.ok(spanClasses.includes("hljs-meta"));
  assert.ok(spanClasses.includes("bash"));
});

// The black-panel fallback contract (highlight.css): every token span the
// pipeline emits inside a code panel is coloured by SOME rule — a palette
// token class, the white unclassed/punctuation rules, or the #888888
// catch-all. The reported bug: `ctx.location.project.canonical` emitted
// hljs-property spans no rule coloured, so the site-wide black
// `span { color: var(--text-color) !important }` painted them black on the
// black panel — invisible text.
const highlightCss = () =>
  readFileSync(new URL("../src/styles/highlight.css", import.meta.url), "utf8");

test("unpalette'd tokens fall to the #888888 catch-all, not black-on-black", async () => {
  // The exact reported line: the property chain emits hljs-property spans
  // the palette never colours (by design — the catch-all owns them).
  const markdown =
    '```ts\nconst agentsPath = join(ctx.location.project.canonical, "AGENTS.md");\n```';
  const spanClasses = classes(await process(markdown), "span");
  assert.ok(spanClasses.includes("hljs-property"));
  const catchAll = highlightCss().match(
    /pre :where\(code\.hljs, \.hljs\) span\s*{[^}]*}/,
  );
  assert.ok(catchAll, "the catch-all rule is missing from highlight.css");
  assert.match(catchAll[0], /color:\s*#888888/);
  // The :where() keeps the selector at two bare elements ((0,0,2)) so it
  // loses to every class rule — the catch-all may only catch orphans.
  assert.ok(catchAll[0].includes("pre :where(code.hljs, .hljs) span"));
});

test("palette tokens keep their tuned colours, not the catch-all", async () => {
  // The same line's palette classes — each must have its own colour rule
  // with class specificity, which beats the zero-class catch-all.
  const markdown =
    '```ts\nconst agentsPath = join(ctx.location.project.canonical, "AGENTS.md");\n```';
  const spanClasses = classes(await process(markdown), "span");
  for (const token of ["hljs-keyword", "hljs-title", "hljs-string"]) {
    assert.ok(spanClasses.includes(token));
    const rule = highlightCss().match(
      new RegExp(`\\.${token}[^{]*{[^}]*color:`),
    );
    assert.ok(rule, `the .${token} palette rule is missing`);
  }
});
