import assert from "node:assert/strict";
import { test, mock } from "node:test";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  applyFallback,
  checkRemoteAvailability,
  extractFallbackRefs,
  extractFontRefs,
  fallbackPathFor,
  localSourceFor,
  matchRemoteBase,
} from "../scripts/font-cdn.mjs";

const FIRA_URL =
  "https://raw.githubusercontent.com/fontsource/font-files/main/fonts/google/fira-code/files/fira-code-latin-400-normal.woff2";
const XP_URL =
  "https://raw.githubusercontent.com/akinevz2/XP.css/main/gui/fonts/converted/ms_sans_serif.woff2";

test("extractFontRefs collects only known CDN font URLs", () => {
  const css =
    `@font-face{src:url("${FIRA_URL}") format("woff2");}\n` +
    `@font-face{src:url("${XP_URL}");}\n` +
    `body{background-image:url("https://raw.githubusercontent.com/other/repo/main/x.png");}`;
  const refs = extractFontRefs(css);
  assert.deepEqual(refs, [FIRA_URL, XP_URL].sort());
});

test("matchRemoteBase, localSourceFor and fallbackPathFor agree", () => {
  const base = matchRemoteBase(FIRA_URL);
  assert.equal(base?.name, "fira-code");
  assert.match(
    String(localSourceFor(FIRA_URL, "/proj")),
    /node_modules\/@fontsource\/fira-code\/files\/fira-code-latin-400-normal\.woff2$/,
  );
  assert.equal(
    fallbackPathFor(FIRA_URL),
    "blog/references/fonts/fira-code/fira-code-latin-400-normal.woff2",
  );
  const xpBase = matchRemoteBase(XP_URL);
  assert.equal(xpBase?.name, "xp");
  assert.match(
    String(fallbackPathFor(XP_URL)),
    /blog\/references\/fonts\/xp\/ms_sans_serif\.woff2$/,
  );
  assert.equal(matchRemoteBase("https://example.com/fonts/a.woff2"), null);
  assert.equal(localSourceFor("https://example.com/a.woff2", "/proj"), null);
});

test("checkRemoteAvailability counts 404s and errors as unavailable", async () => {
  const stub = mock.method(globalThis, "fetch", async (url) => {
    if (String(url).includes("gone")) {
      return { ok: false, status: 404 };
    }
    return { ok: true, status: 200 };
  });
  try {
    const { available, unavailable } = await checkRemoteAvailability([
      FIRA_URL,
      "https://raw.githubusercontent.com/fontsource/font-files/main/gone.woff2",
    ]);
    assert.deepEqual(available, [FIRA_URL]);
    assert.equal(unavailable.length, 1);
    assert.match(unavailable[0], /gone\.woff2$/);
  } finally {
    stub.mock.restore();
  }
});

test("applyFallback copies npm sources into public/blog/references/", async () => {
  const sandbox = await mkdtemp(path.join(tmpdir(), "font-cdn-"));
  const projectRoot = path.join(sandbox, "site");
  const publicRoot = path.join(projectRoot, "public");
  // fake npm/vendored sources
  await mkdir(
    path.join(projectRoot, "node_modules/@fontsource/fira-code/files"),
    {
      recursive: true,
    },
  );
  await mkdir(path.join(projectRoot, "xp.css/gui/fonts/converted"), {
    recursive: true,
  });
  const firaLocal = path.join(
    projectRoot,
    "node_modules/@fontsource/fira-code/files/fira-code-latin-400-normal.woff2",
  );
  const xpLocal = path.join(
    projectRoot,
    "xp.css/gui/fonts/converted/ms_sans_serif.woff2",
  );
  await writeFile(firaLocal, "fira-bytes");
  await writeFile(xpLocal, "xp-bytes");

  const written = await applyFallback(
    [FIRA_URL, XP_URL],
    projectRoot,
    publicRoot,
  );
  assert.deepEqual(
    written,
    [
      "blog/references/fonts/fira-code/fira-code-latin-400-normal.woff2",
      "blog/references/fonts/xp/ms_sans_serif.woff2",
    ].sort(),
  );
  assert.equal(
    await readFile(
      path.join(
        publicRoot,
        "blog/references/fonts/fira-code/fira-code-latin-400-normal.woff2",
      ),
      "utf8",
    ),
    "fira-bytes",
  );
  assert.equal(
    await readFile(
      path.join(publicRoot, "blog/references/fonts/xp/ms_sans_serif.woff2"),
      "utf8",
    ),
    "xp-bytes",
  );

  // and extractFallbackRefs round-trips the deployed URLs
  const css = `@font-face{src:url("/blog/references/fonts/fira-code/fira-code-latin-400-normal.woff2");}`;
  assert.deepEqual(extractFallbackRefs(css), [
    "/blog/references/fonts/fira-code/fira-code-latin-400-normal.woff2",
  ]);
});
