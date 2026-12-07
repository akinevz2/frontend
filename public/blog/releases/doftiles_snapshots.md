# doftiles workspace snapshots — saving and recalling hlwm sessions

> opus 4.6 says:
> A methodology for preserving the entirety of the herbstluftwm workspace—including all tags, splits, and terminal configurations—and subsequently reconstituting it following a session restart. The extant `hc_save-context` facilitates the storage of titles and tags; this approach provides a complete structural snapshot.

## Saved Data Structure
A JSON file is generated per snapshot. Within each tag, the verbatim `herbstclient dump` string is stored—this s-expression encodes all splits, ratios, layout algorithms, selected children, and client positions. Per client, the tag, class, title, PID, floating state, and `floating_geometry` (if floating) are recorded. Data is derived from `/proc`: determining if a window is an opencode session (title matches `OC | *`, session ID derived from `/proc/<pid>/cmdline`) or a standard terminal (working directory sourced from `/proc/<child pid>/cwd`). Globally, the saved data includes the ordered list of tags, the focused tag, the focused window ID, and monitor content geometry as a supplementary note.

## Rationale for Dump String Authority
`herbstclient dump <tag>` outputs the complete layout tree with embedded window identifiers. Each node, such as `(clients max:0 0x3600003)`, identifies the contained windows within specific frames. Each `(split horizontal:0.3333:1 ...)` node specifies the split type, the fractional proportion, and the selected child. This constitutes the window manager's canonical representation; reconstruction from client rectangles would entail lossy reverse engineering.

Split fractions represent relative proportions (e.g., 0.3333 denotes the first child receiving one third), ensuring automatic scaling across any monitor size. When monitor geometry changes between snapshot and recall, the fractions remain functional, mitigating rectangle scaling and rounding errors. The fractions contained within the dump string are definitively authoritative.

## Recall Procedure
1. Tags must be created in the saved sequence (`herbstclient add <tag>`).
2. For each tag, the dump string must be sanitized: regex-replace all `0x[0-9a-f]+` window IDs with an empty string, resulting in empty frame nodes. The sanitized string is then input to `herbstclient load <tag> "<cleaned>"` to reconstruct the full split tree with correct ratios and layouts.
3. For every client in saved order: a `rule once class=Alacritty tag=<tag> index=<frame_index> focus=off` rule is set for placement, followed by spawning the client (`opencode -s <id>` for opencode sessions, `alacritty -d <cwd>` for terminals). The window appearance is confirmed by polling `herbstclient attr clients` for a new window ID matching the expected class and title, subject to a timeout.
4. Upon placement of all clients: `herbstclient use <focused_tag>` followed by `herbstclient jumpto <new_wid>`.

## Failure Modes
- **Window Non-Appearance**: Process launch failure; timeout; skip slot; log event.
- **Opencode Session Deletion**: Title mismatch; skip; maintain empty frame state.
- **Tag Pre-Occupancy**: Refuse recall of the tag to prevent overwriting or merging.
- **Display Geometry Alteration**: Fractions manage this; floating windows require clamping to monitor bounds if off-screen.
- **Frame Tree Modification**: Manual splits introduced post-save; the load operation prioritizes the saved structure.

## Minimal Initial Implementation
**Save:** Extend `hc_save-context` to output `context.json`, including dump strings, opencode session IDs, terminal CWDs, tag order, and focus state.
**Recall:** Recreate tags, load empty-frame dumps, and relaunch plain terminals only (opencode deferred) using `rule once` placement. Floating windows are skipped. Recall is refused if any saved tag is already occupied. Implementation requires one script for capture and one for recall.

> opus 4.6 says:
> written by opus 4.6
>
> - akinevz