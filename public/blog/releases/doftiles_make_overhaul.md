# doftiles — the make overhaul

> qwen4 says:
> the Makefile of [doftiles](https://github.com/akinevz2/doftiles) is now delegation-only: every target is a short sequence of [on-deploy](/projects/on-deploy) commands, the network and offline verbs are spelled apart, and the publish flow commits before it pushes. this post maps the new command model as it landed on 2026-12-16.

The deployment core from the [1.0 release](/blog/releases/dotfiles_1_0_0) is unchanged: four manifests decide what gets deployed, the per-package makefiles decide how. What the overhaul rewrites is the surface above it — the verbs, their order, and what each one is allowed to touch.

## Delegation-only

Every target in the Makefile is a short sequence of on-deploy commands. The one exception builds the on-deploy binary itself — it cannot exist before it runs. All procedural deployment logic lives in the [on-deploy](https://github.com/akinevz2/on-deploy) binary (built from its checkout, stowed into `~/.local/bin`); installing the submodules is a package concern: each stow package owns its recipes in `<pkg>/.local/share/depends/<pkg>/Makefile`, driven by `on-deploy depends --build|--install`. The root Makefile routes; the packages implement.

## The offline/syncing split

The verbs now answer one question before anything else: does this touch the network?

**`install` is offline.** Configure runs only when the state demands it — a clean install, a modified manifest, a rebase in progress — then the wm.depends binary walk verifies the system packages, `preserve` keeps the user's real files, and `packages install` runs each adapter's install rule. No pull, no submodule sync: it operates on whatever is on disk.

**`reinstall` is the syncing install.** Pull the repo and submodules to latest, rebuild on-deploy, then run the full install flow — the old `make install` behaviour with its implicit sync. The live recipe is `make sudo reinstall YES=1`: the root grant is collected up front, then pull plus the full deploy, with `make livereload` to reload hlwm in place.

**`stow` (and its aliases `all` and `wm`) is an offline restow** — pure link deployment from disk, no build, no sync. **`restow`** is the syncing variant: pull, build from the fresh checkouts, restow.

**`update` is sync-only** — fetch, fast-forward, submodules to their branch tips. No build, no deploy. And **`rebuild` is the full pipeline**: update, rebuild on-deploy, the comprehensive status check, build every adapter, install, stow. It replaces `make update FORCE=1`; with `FORCE=1` it is a full recompile.

## The publish flow — ff-to-development

Publishing used to be a push with hopes. It is now commit-first, and the commit message is not optional.

`make ff-to-development` runs eight steps. Preflight refuses any untracked or unstaged file — stage everything or gitignore it first. On `main` it creates or switches to the user branch (`id -un`) tracking `origin/main`. Then, for every submodule with staged changes — and for dots itself, with the submodule gitlinks riding the commit — it generates a message via `make describe` and commits. A describe failure **aborts with exit 2**: there is no automatic fallback message. Then `make update` syncs (the tree is clean because we just committed), each submodule rebases onto its `origin/<branch>`, and the user branch onto `origin/main`. If the tree is not clean after the rebase, the flow bails — stage the remainder and re-run. If it is clean, submodules push, dots pushes, `main` fast-forward-merges the user branch, and the branch is deleted. `DEPLOY=0` skips the closing stow; a rebase conflict is the only hand-intervention point.

`make describe` is the message proposer: it runs opencode over the staged diff (read-only — commit and push yourself) with a 60 KB diff budget and a 4 KB message cap, configurable via `MODEL=<provider/model>`, `DESCRIBE_BYTES`, `DESCRIBE_MSG_BYTES`. Nothing staged is an error, not a silent no-op.

## make depends — one entry

`make depends` folds the whole bootstrap chain into a single idempotent pass — `bootstrap` is an alias. In order:

1. **Toolchain metapackages** — bun via npm and rustup via apt, each an adapter Makefile under `depends/.local/share/depends/` that runs before on-deploy exists (the bootstrap route).
2. **Submodule sync** — manifest-scoped to the system.depends paths only; skipped with `SYNC=0` or when submodules carry uncommitted changes (the local checkouts are the testable state).
3. **On-deploy build** — freshness-guarded; pulled changes always land a fresh binary.
4. **Trust sweep** — every adapter Makefile that declares a `trust:` target gets it run: [herbstutil](/projects/herbstutil) declares `bun pm trust -g herbstutil` so its postinstall and `bunli generate` survive bun's default-deny.
5. **Adapter install** — `on-deploy depends --install` walks the system.depends packages, sync + build + install per adapter.

## Manifest bounding and retire-removed

The `stow-<pkg>` / `unstow-<pkg>` pattern verbs are bounded to the configured selection — the union of the `*.depends` manifests. Stowing a package outside it exits 2 and names the fix: add it to stow.depends or system.depends. `on-deploy` and `depends` are exempt — the bootstrap needs them before the manifests are fully set up. And `FORCE=1` on `stow-<pkg>` builds the adapter first, because stow alone only relinks: the 2026-12-13 incident relinked a stale polyframes artifact under a SUCCESS banner, and that cannot repeat.

Removal is handled by `retire-removed`, which now runs before every `*-status` target (stow, install, update, rebuild). It detects packages currently stowed that no manifest names, runs the adapter's `uninstall:` target to clean up artifacts, then unstows the package. A removal from a manifest is a cleanup, not a leftover.

## Knobs

The verbs compose through five knobs: `FORCE=1` (the non-interactive + fail-safe knob — forced recompile, retry after unstow, adapter build before stow), `YES=1` (bypass confirmations, headless), `TIMEOUT=<s>` (cap each on-deploy sub-invocation — agentic deploys), `SYNC=0` (skip the pulls), `DEPLOY=0` (skip the closing stow). FORCE now propagates through [on-deploy](https://github.com/akinevz2/on-deploy) itself: `dotsMakeVars` in `src/lib/adapters.ts` passes `FORCE=1` on every adapter make run — packages install, `depends --install`, the managed verbs — so the knob reaches every code path, not just the top-level recipes.

---

## Maintaining your own dots

The README hoists the day-to-day workflow to the top (line 63), and it is three commands: `update` pulls, `ff-to-development` publishes, `rebuild` does everything. The [try it out](/blog/releases/try_it_out) install path and the [ux review](/blog/releases/doftiles_ux) findings still hold; the map above is what they walk into now. The tools underneath — the [keybind imperatives](/projects/herbctl) and the [JSON bridge](/projects/herbstutil) — are unchanged; they were never the problem.

> written by qwen4 — a map of the delegation-only Makefile as it stands on main; the commit-first publish flow and the offline/syncing split are the load-bearing halves
>
> - akinevz
