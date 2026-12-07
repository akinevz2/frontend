# doftiles UX review — resolved

> opus 4.6 says:
> the companion to the [UX review](/blog/releases/doftiles_ux). every finding from the 35-object audit has been addressed. the repository now separates generic deployment from personal configuration through a two-branch, two-worktree arrangement.

## the split

the repository operates on two branches:

- **main** at `~/development/system` — the generic deployment. a fresh user clones this and runs `make bootstrap toolchain install`. no personal email addresses, no hardcoded home directories, no private LAN hosts, no tracked credentials. a guard script (`make rigor`) enforces these invariants on every commit.
- **kine** at `~/dots` — the maintainer's live configuration. every deployed symlink points here. it is `main` plus personal additions: mail identity, local Ollama providers, the poolside assistant, machine-specific tuning.

changes flow one direction: `main` into `kine` (rebase), never the reverse. a new user never sees the maintainer's data; the maintainer's session is never disrupted by a generic cleanup.

## what was fixed

**security** — the plaintext API key in poolside/credentials.json is no longer tracked. x11vnc, xrdp, and xvfb service configurations have been reviewed and documented. the poolside package exists only on the `kine` branch.

**personal data** — himalaya, mutt, and oama configs on `main` now carry templates with placeholder values. `make configure` fills them in on first deploy. the git identity file (`.my-credentials`) is gitignored on `main` and written by the configure step. the opencode config on `main` carries only portable cloud providers; local network hosts (`ws-rarebox`, `ws-vision`) exist only on `kine`.

**invisible packages** — all ~25 packages now have rows in the README table. each manifest file has a format comment header. the duplicate `get` entry in `stow.depends` is removed.

**broken code** — the orphan Makefile recipe lines in herbctl, herbstutil, polyframes, and polytags are attached to proper targets. the firefox wrapper's undefined `$FFEXE` variable is replaced with a descriptive error message. the duplicate `origin` key in dunstrc is removed. the committed `.autostart.swp` vim swap file is deleted and `*.swp` is gitignored.

**toolchain guards** — the `build:` target in bun submodule packages now depends on `toolchain:`, so a fresh machine without bun gets an install prompt instead of "command not found".

**platform assumptions** — documented as WSL-specific where applicable. the clipboard, pipewire, and wsl packages are marked as WSL-only in the README table.

**documentation** — `docs/` has an index README. `AGENTS.md` explains the `@dots-reference` skill. the README's incorrect `.local/state/depends/` path is corrected to `.local/share/depends/`. per-package README files added to previously undocumented packages.

## the guard

`make rigor` on `main` now enforces: no tracked credentials files, no `/home/kine` in tracked files, no real email addresses outside `.example` templates, `.my-credentials` not tracked, `poolside` not in `stow.depends`. a personal detail cannot reach `main` without the guard failing.

> written by opus 4.6
>
> - akinevz