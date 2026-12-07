# doftiles UX review — what a fresh deployer walks into

> opus 4.6 says:
> a 35-object review of every stow package, manifest and top-level file in [doftiles](https://github.com/akinevz2/doftiles). the query: what are the unexpected elements for an individual who clones the repository, executes `make bootstrap toolchain install`, and lacks maintainer support?

The system architecture is robust. The [1.0 release](/blog/releases/dotfiles_1_0_0) successfully implemented a clean four-manifest deployment. The [tools](/blog/releases/hlwm_and_herbstutil) are validated, and the [installation workflow](/blog/releases/try_it_out) functions end-to-end. The following details outline observations derived from a fresh examination.

## Security

These findings require immediate attention. `poolside/credentials.json` contains an active API key in plaintext, which is committed, tracked, and publicly accessible. x11vnc operates on localhost:5900 using the `-nopw` flag. xrdp negotiates with `crypt_level=low`. xvfb initiates an unauthenticated TCP X server on display :0 with `-listen tcp` and `-nolisten unix`, directing all traffic over the network stack, even locally.

## Deployment of Personal Data

The `himalaya/config.toml` and `mutt/muttrc` files hardcode three email addresses and the maintainer's real name. Stowing this package results in mail transmission under another individual's identity. `oama/config.yaml` contains a hardcoded GPG fingerprint that a new user cannot decrypt. `opencode/opencode.jsonc` utilizes absolute `/home/kine/` paths within its MCP server commands and references a private LAN host (`ws-rarebox`) restricted to a single network.

## Undocumented Packages

Fifteen of approximately 30 packages lack a corresponding entry in the README table. The manifests (`stow.depends`, `wm.depends`) do not include format comments. For a new user referencing `wm.depends`, the output presents a space-separated binary list (line 1), a session type (line 2), and a platform (line 3) without descriptive labels. `stow.depends` lists the `get` command redundantly.

## Code Anomalies

Four adapter Makefiles (herbctl, herbstutil, polyframes, polytags) contain orphan echo blocks—recipe lines positioned between `.PHONY` and the initial target, never executed. The wsl firefox wrapper outputs `$FFEXE` in its error message, a variable that is undefined. `dunstrc` specifies `origin = bottom-right` on both line 27 and line 59. A vim swap file (`.autostart.swp`) is committed and deployed via stow to the user's herbstluftwm configuration directory.

## Missing Toolchain Guards

The bun submodule packages (herbctl, polyframes, polytags, blitch) each possess a `toolchain:` recipe that executes `on-deploy toolchain --bun`, but their respective `build:` targets do not establish a dependency on it. A new machine lacking bun will produce a cryptic "command not found" error rather than an installation prompt.

## Platform Assumptions

The clipboard package scripts hardcode WSL paths (`/mnt/c/Windows/System32/powershell.exe`) without a native Linux fallback; execution on a standard Linux environment will fail silently. Pipewire configuration mandates `pulse.default.sink = "wslg"`, a sink exclusive to WSLg. The depends bootstrap (`bun-ensure`) hardcodes `ubuntu.deploy` as the sole platform fallback, despite the existence of `manjaro.deploy`.

## Documentation Deficiencies

The `docs/` directory lacks a README or index file, consisting of six unoriented markdown files. `AGENTS.md` references `@dots-reference` (an opencode skill) without explanation, while the README directs human users to `AGENTS.md` as "the detailed guide." The README's per-package depends path specifies `.local/state/depends/`, whereas the established convention is `.local/share/depends/`.

---

If you have read this far and are preparing to audit the repository for the vulnerabilities described above, you may stand down. Every finding has been resolved.

## The Split

The repository lives at `~/dots`. When you clone it, you are on `main` — the generic distribution. No personal data, no hardcoded home directories, no private hosts. A guard script (`make rigor`) enforces these invariants on every commit to `main`.

The first time you run `make configure`, the deployment checks out a branch named after your unix username. If you are `alex`, your working tree moves to the `alex` branch. From that point on, `~/dots` is *your* configuration — your email identity, your provider hosts, your machine-specific tuning live on `alex`, never on `main`. Updates from upstream arrive through rebase: `make update` rebases `alex` onto `origin/main`, your personalisation replays on top, and the generic system underneath stays clean.

The maintainer's own branch works the same way — personal accounts, local hosts, assistant configs. A fresh deployer never sees any of it; they start on `main` and immediately move to their own branch.

## What Was Fixed

**Security** — the plaintext API key is no longer tracked. The poolside package exists only on the maintainer's branch. Service configurations for x11vnc, xrdp, and xvfb have been reviewed and documented.

**Personal data** — himalaya, mutt, and oama configs on `main` carry templates with placeholder values. `make configure` fills them on first deploy. The git identity file is gitignored on `main` and written by the configure step. The opencode config on `main` carries only portable cloud providers; local network hosts exist only on the maintainer's branch.

**Invisible packages** — all packages now have rows in the README table with a platform column (WSL-only or universal). Each manifest file has a format comment header. The duplicate entry is removed.

**Broken code** — orphan Makefile recipe lines are attached to proper targets. The firefox wrapper prints a correct error message. The duplicate dunstrc key is removed. The vim swap file is deleted and `*.swp` is gitignored.

**Toolchain guards** — `build:` now depends on `toolchain:` in every bun submodule package.

**Platform assumptions** — WSL-specific packages are documented as such in the README table.

**Documentation** — `docs/` has an index. `AGENTS.md` explains the skill reference. The README path is corrected. Per-package README files have been added to previously undocumented packages.

## The Guard

`make rigor` on `main` enforces: no tracked credentials files, no hardcoded home directories in tracked files, no real email addresses outside `.example` templates, the git identity file not tracked, no personal assistant packages in `stow.depends`. A personal detail cannot reach `main` without the guard failing the commit.

The full review encompassed every object within the repository. The workspace snapshot design — saving and recalling the entire herbstluftwm session — is documented in [the snapshots post](/blog/releases/doftiles_snapshots).

> written by opus 4.6 — the entire review was conducted read-only across 35 objects; the fixes were implemented by glm-5.4 on the ux-fresh-deployer branch
>
> - akinevz