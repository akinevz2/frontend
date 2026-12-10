# Website Meta Mind-Map

One page describing how everything connects — for studying the codebase and
for feeding agent context. Every claim points at the file that makes it true.

## The three layers

```
CONTENT (authored)                BUILD (vite + prerender)            OUTPUT (dist/)
─────────────────────             ────────────────────────           ─────────────
src/content/*.json     ──┐
src/content/projects/   ──┼──▶  src/content/index.ts (runtime
public/blog/**          ──┤    module: routes, includes,      ──▶  SPA (react-router)
public/learning/**      ──┤    expansion)                          + prerendered *.html
public/stories/**       ──┘    build/plugins (walks, targets)      + sitemap.xml
```

## 1. Content sources

- `src/content/pages.json` — the hand-authored static pages. Each entry:
  `path`, `title`, `page` (component name), optional `alias`/`hidden`/`menu`.
- `src/content/projects/*.json` — one per project (`_*.json` excluded:
  `_registry.json` is **generated** by `scripts/refresh-projects.mjs`, backs
  `{{registry:<slug>}}` tokens). Canonical route `/projects/<slug>` plus a
  hidden alias `/<slug>` (skipped on clash) — the same rule lives twice:
  `build/routes.ts` `projectRouteConfigs()` (prerender) and
  `src/content/index.ts` `projectRoutes` (SPA runtime).
- `public/blog/**` — static markdown (`.md`) or Section trees (`.json`).
  Served verbatim from public/; the router addresses extension-less URLs
  and resolves the file behind them. Directory listings are GENERATED:
  `src/content/blogDirs.json` (from `scripts/refresh-content.mjs` walk) +
  the authored blacklist/overrides in `src/content/blogDirs.ts`.
- `public/learning/**` — lessons at the ROOT (`.md`/`.json`); deeper
  directories are reusable include targets only. The walk is fully
  generated via `virtual:learning-tree` (`build/blogDirsPlugin.ts`) —
  no snapshot to commit.
- `public/stories/**`, `public/resume.html`, `public/5.html` —
  standalone surfaces, not in the route table.
- **Include directives** (json + md): `{"include": "/blog/releases/x.md"}`
  — resolved by the SHARED resolver `src/renderer/includes/resolve.ts`;
  targets inlined at build by `build/contentTargetsPlugin.ts`
  (`virtual:content-targets`). Dangling path fails the build.

## 2. Build pipeline (`vite.config.ts` + `build/*.ts`)

| Plugin / module                                   | Generates                                                                         |
| ------------------------------------------------- | --------------------------------------------------------------------------------- |
| `build/routes.ts` `loadRoutes()`                  | prerender route table: pages.json + project canonical/alias                       |
| `build/contentTargetsPlugin.ts`                   | `virtual:content-targets` — scanned include targets                               |
| `build/projectMtimesPlugin.ts`                    | `virtual:project-mtimes` — file mtimes for project sorting                        |
| `build/blogDirsPlugin.ts`                         | `virtual:blog-dirs` + `virtual:learning-tree` — filesystem walks                  |
| `build/chunks.ts`                                 | manual chunking                                                                   |
| `build/routeSkeletonsPlugin.ts`                   | route skeleton HTML                                                               |
| `build/prerender.ts` + `build/prerenderServer.ts` | static `.html` per route (same resolver as runtime)                               |
| `build/sitemap.ts`                                | `dist/sitemap.xml` — routes + extras (blog post pages, dirs), lastmod from mtimes |
| `scripts/write-dist-checksums.mjs`                | `dist/checksums.txt` (gated build `build:gated`)                                  |

Policy gates: `scripts/verify-policy.mjs` (`npm run verify:policy`),
checksums verify mutable assets. Full prep: `npm run build:prep`.

## 3. Route surface (what a visitor can reach)

**Authored pages (pages.json):** `/` home, `/sitemap` (immersive map),
`/contact`, `/projects`, `/configs` (hidden), `/wow` (+ hidden alias
`/addons`), `/music`, `/blog`, `/resume` … (see `src/content/pages.json`
for the full list — this file is the source of truth).

**Generated pages:**

- `/projects/<slug>` + `/<slug>` alias — one per `projects/*.json`
- `/blog/**` — extension-less post pages per `public/blog/**/*.{md,json}`,
  directory listing pages per blogDir
- `/learning/<slug>` — per root lesson file
- `404` — `NotFoundPage` + `dist/404.html`

**UI shell:** everything renders inside the XP-style windowing system
(`src/window/*` — `Window.tsx`, `state.tsx`, `TitleBar.tsx`), menu bar
(`src/shell/MenuBar.tsx`), app routes in `src/shell/App.tsx`.
Signals bus: `src/lib/signals.tsx` (`window:close`, `window:hidden`,
`window:dismiss`, `clippy:hid` …).

## 4. The Clippy easter egg (pre-Bedrock)

- `src/lib/clippyRules.ts` — PURE rules: trigger word, burst counter,
  blip roll curve. Tests: `test/clippy.test.js`.
- `src/lib/clippy.ts` — summon (`#fuckingclippy` permalink, typing,
  link taps), audio ramp, payoff flash (`/lol.jpg`), bubble states
  (hint / saysNo / offering), unhide list, veto on close-while-bubble.
- `src/shell/Clippy.tsx` — the mascot component: drag + corner snap,
  menu-bar drop targets (`data-clippy-drop-target`: reload-path gag,
  render.com), bubble chrome.
- Styles: `.clippy*` in `src/styles/*`; assets `/Clippy.png`, `/yooh.mp3`,
  `/tada.wav`.

## 5. Planned AWS addition (Bedrock Clippy chat)

- Region **eu-west-2**, model **Claude Haiku 4.5** via inference profile
  `eu.anthropic.claude-haiku-4-5-20251001-v1:0` (raw model IDs fail —
  must use the `eu.` profile).
- Lambda Function URL (no API Gateway), CORS for the site origin,
  `InvokeModelWithResponseStream` for typewriter replies.
- IAM: `bedrock:InvokeModelWithResponseStream` + `bedrock:InvokeModel`
  on the inference profile ARN **and** the underlying foundation-model
  ARNs in the EU pool; trust policy `lambda.amazonaws.com`; managed
  `AWSLambdaBasicExecutionRole` for logs.
- Abuse ceiling: Lambda reserved concurrency + `max_tokens` cap.
- Client: chat bubble mode reusing the Clippy state precedence rules;
  history stays client-side (Clippy is ephemeral).

## 6. Study-along command map

```
npm run dev            dev server (vite, plugins active)
npm run build:prep     refresh content → checks → gated build → policy verify
npm run preview        serve dist/ at 127.0.0.1:8086
npm run test           node:test suites (test/*.test.js)
npm run typecheck      tsc, both configs
```
