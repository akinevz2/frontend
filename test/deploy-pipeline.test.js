import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const scripts = pkg.scripts;
const renderYaml = readFileSync("render.yaml", "utf8");
const ciYml = readFileSync(".github/workflows/ci.yml", "utf8");

/**
 * The deploy end (Render) must stay cheap and side-effect-free: it builds
 * the committed tree and statically gates on the committed drift report.
 * Everything expensive or stateful — content refresh, checksums, live
 * baseline fetches — belongs to `build:gated` (CI, build:local) only.
 */
test("the deploy build neither regenerates content nor runs the checksums pipeline", () => {
  const build = scripts.build;
  assert.match(build, /vite build/);
  assert.doesNotMatch(build, /checksums/);
  assert.doesNotMatch(build, /refresh/);
});

test("build:gated is the full pipeline: build + checksums + dist gate", () => {
  // The pipeline ends with verify:dist so a gated build never emits a
  // half-populated dist — the same dist gate Render's deploy re-runs.
  assert.equal(
    scripts["build:gated"],
    "npm run build && npm run checksums && npm run verify:dist",
  );
});

test("build:prep refreshes soundcloud, then gated build, then the gate", () => {
  // build:local delegates to build:prep (the refresh chain lives there
  // since the git-independent build:local split); the prep chain is
  // what must order the refresh before the gate.
  const prep = scripts["build:prep"];
  assert.match(prep, /refresh:content/);
  assert.match(prep, /refresh:soundcloud/);
  const refreshAt = prep.indexOf("refresh:soundcloud");
  const gatedAt = prep.indexOf("build:gated");
  const gateAt = prep.indexOf("verify:policy");
  assert.ok(refreshAt !== -1 && gatedAt !== -1 && gateAt !== -1);
  assert.ok(refreshAt < gatedAt, "content refresh must precede the build");
  assert.ok(gatedAt < gateAt, "the gate must consume the fresh drift report");
  assert.match(scripts["build:local"], /build:prep/);
});

test("check:ci mirrors the CI subset with the gated build", () => {
  assert.match(scripts["check:ci"], /build:gated/);
  assert.match(scripts["check:ci"], /verify:policy/);
});

test("build:local serves regardless of the repo's git state", () => {
  // The dev server must come up on any working tree — dirty, staged,
  // mid-rebase. check:lockfile is a git-diff gate, so it stays a CI
  // concern (check:ci); `git add -A` is the commit flow's job
  // (build:ready), not a precondition of serving.
  const local = scripts["build:local"];
  assert.doesNotMatch(local, /\bgit\b/);
  assert.doesNotMatch(local, /check:lockfile/);
  assert.match(local, /npm run dev$/);
});

test("CI runs the gated build so the drift report is recomputed there", () => {
  assert.match(ciYml, /npm run build:gated/);
});

test("Render statically gates on the uploaded report before any install", () => {
  const commandLine = renderYaml
    .split("\n")
    .find((line) => line.trim().startsWith("buildCommand:"));
  assert.ok(commandLine, "render.yaml must declare a buildCommand");
  // The static gate runs before npm install: a failing report aborts the
  // deploy before spending any real compute.
  const gateAt = commandLine.indexOf("npm run verify:policy");
  const installAt = commandLine.indexOf("npm install");
  assert.ok(gateAt !== -1, "deploy must statically check the drift report");
  assert.ok(installAt !== -1 && gateAt < installAt);
  // And it must not re-run the pipeline it gated.
  assert.doesNotMatch(commandLine, /checksums/);
  assert.doesNotMatch(commandLine, /refresh/);
});
