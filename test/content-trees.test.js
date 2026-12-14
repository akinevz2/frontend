import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createSeoServer } from "../build/prerenderServer.ts";
import {
  collectTreeEnv,
  isPageContent,
  listContentTrees,
} from "../src/renderer/node.ts";

const PUBLIC = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../public",
);

/** A throwaway public/ holding the given files and their contents. */
function scratch(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "content-trees-"));
  fs.mkdirSync(path.join(dir, "empty"));
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  return dir;
}

test("a page file is markdown, or json that is a valid Section", () => {
  assert.equal(isPageContent("a.md", "# hello"), true);
  assert.equal(isPageContent("a.md", "   \n"), false, "blank markdown");
  assert.equal(isPageContent("a.json", '{"heading": "a"}'), true);
  assert.equal(isPageContent("a.json", '{"content": ["x"]}'), true);
  assert.equal(isPageContent("a.json", '{"generatedAt": "today"}'), false);
  assert.equal(isPageContent("a.json", "{not json"), false);
  assert.equal(isPageContent("a.json", "[]"), false);
  assert.equal(isPageContent("a.pdf", "%PDF"), false);
});

test("a tree is a top-level directory holding at least one page file", () => {
  const dir = scratch({
    "posts/a.md": "# a",
    "deep/inner/more/data.json": '{"content": "x"}',
    "assets-only/report.json": '{"violations": []}',
    "assets-only/resume.pdf": "%PDF",
    ".hidden/secret.md": "# x",
    "loose.md": "# loose",
  });
  try {
    assert.deepEqual(listContentTrees(dir), ["deep", "posts"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("only page files become pages inside a tree", () => {
  const dir = scratch({
    "tree/page.md": "# page",
    "tree/section.json": '{"heading": "s"}',
    "tree/data.json": '{"count": 3}',
    "tree/broken.json": "{oops",
    "tree/file.pdf": "%PDF",
  });
  try {
    const env = collectTreeEnv(dir);
    assert.deepEqual(
      env.sources.map((source) => source.publicPath),
      ["/tree/page.md", "/tree/section.json"],
    );
    assert.deepEqual(env.dirs[0].pages, ["page.md", "section.json"]);
    assert.deepEqual(env.dirs[0].files, [
      "broken.json",
      "data.json",
      "file.pdf",
      "page.md",
      "section.json",
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("every directory under public/ with a page file is served the same way", async () => {
  const server = await createSeoServer();
  try {
    const trees = await server.ssrLoadModule("/src/content/trees.ts");
    const { resolveRoute } = await server.ssrLoadModule(
      "/src/shell/resolveRoute.ts",
    );
    const names = listContentTrees(PUBLIC);

    // the trees on disk today
    assert.deepEqual(names, [
      "blog",
      "gallery",
      "images",
      "learning",
      "stories",
    ]);
    // a directory whose only json is data (the build's drift report) is
    // not a tree: its addresses are not pages
    assert.equal(trees.treeRootOf("/documents/drift-report"), undefined);

    // the tree an address sits in
    assert.equal(trees.treeRootOf("/gallery/satyr"), "/gallery");
    assert.equal(trees.treeRootOf("/BLOG/random/x"), "/blog");
    assert.equal(trees.treeRootOf("/nope/x"), undefined);

    // the router: a post, the tree root's listing, a missing file
    const post = resolveRoute("/gallery/satyr");
    assert.equal(post.page, "BlogPostPage");
    assert.equal(post.path, "/gallery/satyr");
    assert.equal(post.title, "satyr");
    assert.equal(resolveRoute("/gallery").page, "BlogDirPage");
    assert.equal(resolveRoute("/gallery/missing"), resolveRoute("/nope"));

    // a tree whose root has a route serves that route as its landing
    assert.equal(resolveRoute("/blog").page, "BlogPage");
    assert.equal(resolveRoute("/blog/random").page, "BlogDirPage");
    assert.equal(resolveRoute("/blog/archive/1st").title, "1st | blog of kine");

    // a tree declared `tree: "lessons"` serves only its root files
    assert.equal(resolveRoute("/learning").page, "LearningPage");
    assert.equal(resolveRoute("/learning/lesson-template").page, "LessonPage");
    assert.equal(
      resolveRoute("/learning/resources/appendix"),
      resolveRoute("/nope"),
    );
  } finally {
    await server.close();
  }
});

test("the build emits every tree's pages exactly once", async () => {
  const server = await createSeoServer();
  try {
    const prerender = await server.ssrLoadModule(
      "/src/renderer/snapshot/prerender.tsx",
    );
    const env = collectTreeEnv(PUBLIC);
    const pages = prerender.blogSnapshotPages(env);
    const lessons = prerender.learningSnapshotPages(env);
    const paths = pages.map((page) => page.path);
    assert.ok(paths.includes("/gallery/satyr"), "gallery post page");
    assert.ok(paths.includes("/gallery"), "gallery listing page");
    assert.ok(lessons.length > 0, "lessons render");
    assert.ok(
      !paths.some((p) => lessons.some((lesson) => lesson.path === p)),
      "no page twice",
    );
    assert.equal(new Set(paths).size, paths.length, "page paths are unique");
    // an opted-out directory and a landing root get no listing page
    assert.ok(!paths.includes("/blog/references"));
    assert.ok(!paths.includes("/blog"));
  } finally {
    await server.close();
  }
});

test("a directory listing links files directly and only page files as pages", async () => {
  const server = await createSeoServer();
  try {
    const { dirListing } = await server.ssrLoadModule("/src/content/trees.ts");
    const listing = JSON.stringify(dirListing("/blog/archive"));
    // a page file links without its extension
    assert.ok(listing.includes("](/blog/archive/1st)"), "post link");
    assert.ok(
      !listing.includes("/blog/archive/1st.md"),
      "no raw link to a page file",
    );
    // a file that is not a page keeps its name and links directly
    assert.ok(
      listing.includes("](/blog/archive/exhausted.txt)"),
      "raw file link",
    );
  } finally {
    await server.close();
  }
});

test("markdown links to files are left to the browser, not the router", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { MemoryRouter } = await import("react-router-dom");
  const { Md } = await import("../src/lib/markdown.tsx");
  const { isFileLink } = await import("../src/lib/fileLink.ts");
  assert.equal(isFileLink("/documents/resume.pdf"), true);
  assert.equal(isFileLink("/documents/drift-report"), false);
  assert.equal(isFileLink("/resume.html"), false);
  assert.equal(isFileLink("https://example.com/a.pdf"), false);
  const html = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(Md, null, "[a file](/documents/resume.pdf)"),
    ),
  );
  assert.match(html, /<a href="\/documents\/resume\.pdf">/);
});

test("the moved story is reachable at its new address", async () => {
  const server = await createSeoServer();
  try {
    const { resolveRoute } = await server.ssrLoadModule(
      "/src/shell/resolveRoute.ts",
    );
    const story = resolveRoute(
      "/stories/Hot%20Action%20under%20a%20Cold%20Moon",
    );
    assert.equal(story.page, "BlogPostPage");
    assert.equal(story.path, "/stories/Hot Action under a Cold Moon");
    // the old addresses of moved files answer 404, never a broken page
    for (const gone of [
      "/stories/1",
      "/blog/writing/hot-action-under-a-cold-moon",
      "/blog/gallery/satyr",
    ]) {
      assert.equal(resolveRoute(gone), resolveRoute("/nope"), gone);
    }
    // and the blog landing points at the story's new address
    const { blog } = await server.ssrLoadModule("/src/content/index.ts");
    const links = JSON.stringify(blog);
    assert.ok(
      links.includes("/stories/Hot%20Action%20under%20a%20Cold%20Moon"),
    );
    assert.ok(!links.includes("/blog/writing"));
  } finally {
    await server.close();
  }
});
