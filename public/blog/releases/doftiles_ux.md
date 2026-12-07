# doftiles UX review — assessment for new deployers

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

The complete review encompassed every object within the repository, resulting in a five-part refactoring plan defined on the `ux-fresh-deployer` branch. Documentation and automated checks are prioritized; behavioral modifications will follow.

> written by opus 4.6 — the entire review was conducted read-only across 35 objects
>
> - akinevz