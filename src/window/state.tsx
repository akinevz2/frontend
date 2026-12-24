import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type ReactNode,
} from "react";
import {
  childWindows,
  descendantIds,
  flatten,
  lineage,
  type WindowNode,
} from "./model";
import { freshArrival, windowBookmark } from "@/lib/history";
import { CLIPPY_LINK } from "@/lib/clippy";
import {
  useRetained,
  useSignalHandler,
  useSignals,
  type SignalManifest,
} from "@/lib/signals";

export type PermalinkMode = "hash" | "post";

export type WindowFlags = {
  expanded?: boolean;
  minimized?: boolean;
  closed?: boolean;
  maximized?: boolean;
  /** Lesson hint summon (§7.2): a presentation SEPARATE from `expanded`
   * — the inline OK-button reveal of normal windows is unchanged
   * everywhere else. A summoned window floats in the lesson container
   * (its `position`, px offsets) instead of the page flow. */
  summoned?: boolean;
  /** The summoned window's px offsets in the lesson container's space,
   * applied as --dx/--dy custom properties (no re-render per move once
   * Phase 4's dragging lands) plus its z-order. */
  position?: { x: number; y: number; z: number };
  /** A summon restored from persistence mounts WITHOUT the slide-in
   * animation (§7.3: persisted hints re-summon without animation). */
  silentSummon?: boolean;
  /** The entrance path (§7.2, revised per the author): the start
   * offsets --sx/--sy the slide-in animates away — offscreen below,
   * crossing the bottom edge (mouse-offset when a mouse is present). */
  summonStart?: { sx: number; sy: number };
};

type State = Record<string, WindowFlags>;
type Action =
  | { type: "patch"; ids: string[]; flags: WindowFlags }
  | { type: "restore"; ids: string[] }
  | { type: "summon"; ids: string[] };

function reducer(state: State, action: Action): State {
  const next = { ...state };
  for (const id of action.ids) {
    next[id] =
      action.type === "restore"
        ? { ...next[id], minimized: false, closed: false }
        : action.type === "summon"
          ? // The FULL return: a parked window comes back open — a nested
            // section re-expands (restore alone would land it on its OK-row
            // title bar, "press a button to summon the window back").
            { ...next[id], closed: false, minimized: false, expanded: true }
          : { ...next[id], ...action.flags };
  }
  return next;
}

type WindowStore = {
  windows: WindowNode[];
  permalinkMode: PermalinkMode;
  /** Replaces close/minimise of top-level windows (e.g. "go back"). */
  onLeave: (() => void) | undefined;
  /** Records the window in the URL so returning to the page reveals it. */
  remember: (id: string) => void;
  flagsOf: (id: string) => WindowFlags;
  patch: (id: string, flags: WindowFlags) => void;
  expand: (id: string) => void;
  /** Un-minimises and re-opens a window together with its ancestors. */
  restore: (id: string) => void;
  /** The FULL return for a parked window: clears closed AND minimized
   * and re-expands the whole lineage — used by the chat's window
   * restoration (asking the agent, or the reply's links). */
  summon: (id: string) => void;
  /** "No windows showing": every top-level window is closed or a
   * minimized stub — the page's content is gone. Rides the roster so
   * the chat agent knows when link-mixing is allowed. */
  empty: boolean;
  parked: WindowNode[];
};

const Ctx = createContext<WindowStore | null>(null);

/** Seeds the store synchronously from the URL: if the location (or the
 * history entry's off-site bookmark — windowBookmark) names a target
 * window (?post=slug / #tree-index), it starts REVEALED — expanded
 * inline, never maximized — with its whole subtree expanded on the FIRST
 * render. Revealing inline needs every ancestor expanded too (a collapsed
 * parent never mounts the target, leaving nothing to scroll to), hence
 * the lineage. usePermalinkTarget's post-paint effect re-applies the
 * identical flags a frame later, and the pageSlide theme lands the page
 * on the element; seeding first keeps that first paint already expanded
 * instead of popping the section open after the fact. */
function initialFlags(roots: WindowNode[]): State {
  const windows = flatten(roots);
  const target = findTarget(windows);
  if (!target) return {};
  const state: State = {};
  // A FRESH permalink (a new tab from the Permalink button, typed,
  // shared): the landing IS the maximized view — the maximized view is
  // the section's own page. Seeded on the very first render, so no
  // un-maximized frame flashes. The view is a FRAMING, not a reveal:
  // no lineage seeding, no subtree seeding.
  if (freshArrival() && namedByUrl(target)) {
    // The maximized view IS the landing — but a nested section's
    // collapsed ancestors never mount it (a collapsed parent never
    // mounts its target), so the lineage opens with it: every ancestor
    // expanded, the target itself maximized. Without the lineage the
    // landing is an empty page for any target below the roots.
    for (const id of lineage(target.id)) {
      state[id] =
        id === target.id
          ? { maximized: true, minimized: false }
          : { expanded: true, minimized: false };
    }
    return state;
  }
  // A maximize push popped back (or forward) onto — its state bookmark
  // and URL name the same window: the framing return. Only the
  // target's lineage (self + ancestors) opens; the maximized view kept
  // the inner sections' flags and so does the landing (fixes the
  // configs Gallery: returning from the OK link does not unfold the
  // section's whole subtree).
  if (windowBookmark() === target.id && namedByUrl(target)) {
    for (const id of lineage(target.id))
      state[id] = { expanded: true, minimized: false };
    return state;
  }
  // The plain permalink / hash-free off-site return: the section comes
  // back with its whole subtree expanded (revealing inline needs every
  // ancestor expanded too — a collapsed parent never mounts the target).
  for (const id of lineage(target.id)) {
    state[id] = { expanded: true, minimized: false };
  }
  for (const id of descendantIds(windows, target.id)) {
    state[id] = { expanded: true, minimized: false };
  }
  return state;
}

export function WindowProvider({
  roots,
  permalinkMode = "hash",
  onLeave,
  children,
}: {
  roots: WindowNode[];
  permalinkMode?: PermalinkMode;
  onLeave?: (() => void) | undefined;
  children: ReactNode;
}) {
  const [state, dispatchReducer] = useReducer(reducer, [], () =>
    initialFlags(roots),
  );
  const windows = useMemo(() => flatten(roots), [roots]);
  const { dispatch } = useSignals();

  const store = useMemo<WindowStore>(() => {
    const flagsOf = (id: string) => state[id] ?? {};
    return {
      windows,
      permalinkMode,
      onLeave,
      remember: (id) => {
        // Any .window[id] on the page may bookmark its departure — not
        // only model nodes. Page-specific hand-rolled windows (the wow
        // download form) live OUTSIDE PageWindows' tree: their id is
        // nowhere in the model, but the browser back that returns to
        // this entry must still land on them (the pageSlide theme's
        // landing scroll resolves ANY id). Model nodes keep their
        // permalink URL form (?post= on the blog); unknown ones take
        // the current address hash-free.
        const node = windows.find((w) => w.id === id);
        dispatch("history:remember", {
          id,
          url: node
            ? bookmarkUrlFor(node, permalinkMode)
            : location.pathname + location.search,
        });
      },
      flagsOf,
      patch: (id, flags) =>
        dispatchReducer({ type: "patch", ids: [id], flags }),
      expand: (id) =>
        // Revealed content shows inline: a stale minimized flag on the
        // lineage (a window parked earlier by the minimize dismissal)
        // would leave the revealed target on its OK-row body — the
        // reveal un-minimizes what it expands.
        dispatchReducer({
          type: "patch",
          ids: lineage(id),
          flags: { expanded: true, minimized: false },
        }),
      restore: (id) => dispatchReducer({ type: "restore", ids: lineage(id) }),
      summon: (id) => dispatchReducer({ type: "summon", ids: lineage(id) }),
      parked: windows.filter((w) => {
        return state[w.id]?.closed;
      }),
      // "No windows showing": every TOP-LEVEL window is closed or a
      // minimized stub — the page's content is gone (a parked ancestor
      // hides its whole subtree regardless of the descendants' flags,
      // hence the depth-0 walk).
      empty: windows
        .filter((w) => w.depth === 0)
        .every((w) => state[w.id]?.closed || state[w.id]?.minimized),
    };
  }, [state, windows, permalinkMode, onLeave, dispatch]);

  // The parked-window roster is broadcast as a retained signal, not
  // held in a store: the publisher just DECLARES the snapshot it
  // currently holds — the library commits it post-render and restores
  // the seed on unmount — so Clippy's readers hold no state of their
  // own and this component manages no effect of its own. The snapshot
  // is memo'd on the store: a fresh object per flag change keeps the
  // refire frequency of the old whole-republish contract, and nothing
  // higher up the tree can disturb it.
  const roster = useMemo<SignalManifest["window:hidden"]>(
    () => ({
      items: store.parked.map((w) => ({ id: w.id, label: w.heading ?? w.id })),
      restore: store.restore,
      summon: store.summon,
      empty: store.empty,
    }),
    [store],
  );
  useRetained("window:hidden", roster);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useWindowStore(): WindowStore {
  const store = useContext(Ctx);
  if (!store) throw new Error("useWindowStore needs a WindowProvider");
  return store;
}

export const toSlug = (heading: string): string => {
  const dashed = heading
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-");
  // Leading/trailing dash trim by string walk — the anchored regexes
  // scan every start position on failure.
  let start = 0;
  let end = dashed.length;
  while (start < end && dashed[start] === "-") start++;
  while (end > start && dashed[end - 1] === "-") end--;
  return dashed.slice(start, end);
};

/** Query slugs address a window by heading on ANY page: ?post= is the
 * blog's canonical permalink form, ?section= its generic alias ("Track:
 * <title>" headings resolve as ?section=track-<title> under ?post= too).
 * A value no heading's slug answers is tried against the tree-index ids
 * (?section=0.2.95) — the only disambiguator when two sections share a
 * heading (duplicate track titles). The depth-0 root is excluded from
 * slug addressing: findTarget's slug lookup only dives under the root,
 * so emitting the slug for it generates a dead permalink from the very
 * rail that shows the button. */
export function permalinkFor(node: WindowNode, mode: PermalinkMode): string {
  const { origin, pathname } = window.location;
  if (mode === "post" && node.depth > 0 && node.heading) {
    return `${origin}${pathname}?post=${encodeURIComponent(toSlug(node.heading))}`;
  }
  return `${origin}${pathname}#${node.id}`;
}

/** The OFF-SITE bookmark's URL form: the page's own address WITHOUT a
 * per-section hash — the blog keeps its ?post= slug (that form IS the
 * section's permalink; no hash is involved), every other page keeps the
 * bare path with its query. The section id rides the entry's state
 * payload (history:remember's handler), so the departure the back
 * button returns to stays hash-free while still naming the window. */
function bookmarkUrlFor(node: WindowNode, mode: PermalinkMode): string {
  if (mode === "post" && node.depth > 0 && node.heading) {
    return `${location.pathname}?post=${encodeURIComponent(toSlug(node.heading))}`;
  }
  return location.pathname + location.search;
}

/** The window named by the URL — or by the history entry's BOOKMARK:
 * ?post=slug (the blog's permalink form; ?section= is the generic
 * alias, both resolve on any page).
 * #tree-index addresses any window by id, and the ?post/hash lookup
 * loses to nothing — the bookmark answers only when the URL names no
 * window at all, which is exactly the off-site departure's form (the
 * entry went out hash-free, its state carries the window that left).
 * ?post wins when both a slug and a hash are set (they could name
 * different windows); the hash is the fallback over the bookmark. */
function findTarget(windows: WindowNode[]) {
  const params = new URLSearchParams(location.search);
  const slug = params.get("post") ?? params.get("section");
  if (slug) {
    const post = windows.find(
      (w) => w.depth > 0 && w.heading && toSlug(w.heading) === slug,
    );
    if (post) return post;
    return windows.find((w) => w.depth > 0 && w.id === slug);
  }
  const hash = location.hash.slice(1);
  if (hash) return windows.find((w) => w.id === hash);
  return windows.find((w) => w.id === windowBookmark());
}

/** Whether the URL itself names the window (the hash or the blog's
 * ?post= slug) — as opposed to the off-site form, where ONLY the
 * entry's state bookmark carries the id. Used to tell the three
 * landing shapes apart: a fresh permalink, a maximize push popped
 * back/forward onto, and the hash-free off-site return. */
const namedByUrl = (target: WindowNode): boolean => {
  const slug =
    new URLSearchParams(location.search).get("post") ??
    new URLSearchParams(location.search).get("section");
  if (slug && target.depth > 0 && target.heading)
    return toSlug(target.heading) === slug || slug === target.id;
  return decodeURIComponent(location.hash.slice(1)) === target.id;
};

/** Confirms the window named by the URL, once per page load. The store is
 * already seeded synchronously with the target revealed (initialFlags) so
 * the FIRST paint shows it expanded with no late pop-open; this effect
 * only re-applies the identical confirmation through the reveal signal
 * (the store's handler performs the expansion — see useReveal). The
 * landing splits three ways, mirroring initialFlags's seeding:
 *
 * - Fresh permalink (the Permalink button's new tab, typed, shared) on
 *   a URL that names the window: the store already holds maximized:true
 *   — no reveal, no scroll (the maximized view IS the landing), and the
 *   arrival entry is ANCHORED to the permalink (mode "replace") so the
 *   mount carries the bookmark key: dismissals settle on it
 *   (stillOwnsEntry) and a refresh stays maximized.
 * - A maximize push popped back/forward/reload onto (its entry's state
 *   bookmark and the URL name the same window): the framing confirm —
 *   reveal "none", only the target's lineage was seeded, collapsed
 *   sections stay collapsed (the configs Gallery fix).
 * - The plain permalink / hash-free off-site return: the whole-subtree
 *   reveal (descendants "all"). */
export function usePermalinkTarget() {
  const { windows, permalinkMode } = useWindowStore();
  const { dispatch } = useSignals();
  useEffect(() => {
    const target = findTarget(windows);
    if (!target) return;
    if (freshArrival() && namedByUrl(target)) {
      dispatch("history:anchor", {
        id: target.id,
        url: permalinkFor(target, permalinkMode),
        mode: "replace",
      });
      return;
    }
    if (windowBookmark() === target.id && namedByUrl(target)) {
      // Framing only: the target itself, never its descendants.
      dispatch("window:reveal", { id: target.id, descendants: "none" });
      if (location.hash) return;
      const el = document.getElementById(target.id);
      if (el)
        window.scrollTo({
          top: el.getBoundingClientRect().top + window.scrollY,
        });
      return;
    }
    // The reveal (lineage + whole subtree) rides the signal bus: nothing
    // lifts and nothing scrolls here for hash arrivals — the pageSlide
    // theme lands the page.
    dispatch("window:reveal", { id: target.id, descendants: "all" });
    if (location.hash) return;
    // Plain instant scroll: hash arrivals ride the theme's smooth
    // landing; query-only ones land here, retail-instant.
    const el = document.getElementById(target.id);
    if (el)
      window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY });
  }, []);
}

/** The reveal COMMAND's store handler. Announced for any flow that opens
 * a window's content without lifting it — permalink confirms, same-path
 * returns, maximized-rail dismissals — this expands the target's lineage
 * first (a collapsed parent never mounts its target) and then either its
 * direct children or the whole subtree. It never touches maximized
 * flags: revealing is a framing-free expansion. Must subscribe BEFORE
 * any mount-time dispatcher (order inside Roots), so a confirm dispatch
 * is not missed on the first render. */
export function useReveal() {
  const { windows, expand, patch } = useWindowStore();
  useSignalHandler("window:reveal", ({ id, descendants }) => {
    expand(id);
    const node = windows.find((w) => w.id === id);
    const revealed =
      !node || descendants === "none"
        ? []
        : descendants === "all"
          ? descendantIds(windows, id)
          : childWindows(node).map((w) => w.id);
    for (const child of revealed)
      patch(child, { expanded: true, minimized: false });
  });
}

/** REPAIRS the same-path history return. Traversals that keep the route
 * (same pathname, hash/query-only entries — the blog's ?post= form)
 * never remount the page: the store still holds the flags it left with.
 * Every maximized window the traversal LEFT (its maximize push was
 * popped — the URL hash no longer names it) gets the minimize
 * dismissal through window:minimize: the browser back button out of the
 * maximized view plays the minimize click, slides the window off and
 * parks it — back out of a maximized section IS minimizing it. One
 * whose id the URL still names keeps the foreground (a stacked
 * window's entry is active again, or forward onto its push). The
 * URL's target — hash, ?post= slug or the off-site bookmark —
 * re-expands with its subtree, landing on the section instead of
 * re-showing the lifted window. The query-only landing happens here
 * too (only the store resolves ?post= to its element); hash landings
 * stay the pageSlide theme's scrollToHash. Cross-page returns (a
 * REMOUNTED route) don't need this — their fresh store confirms via
 * usePermalinkTarget. */
export function usePageReturn() {
  const { windows, flagsOf } = useWindowStore();
  const { dispatch } = useSignals();
  // The repair: maximized windows the address no longer names get the
  // minimize choreography; the URL's target — hash, ?post= slug or the
  // off-site bookmark — re-expands, landing on the section. The
  // query-only landing happens here too (only the store resolves
  // ?post= to its element); hash landings stay the pageSlide theme's
  // scrollToHash. Cross-page returns (a REMOUNTED route) don't need
  // this — their fresh store confirms via usePermalinkTarget.
  const repair = () => {
    const named = location.hash.slice(1);
    for (const w of windows) {
      if (!flagsOf(w.id).maximized || w.id === named) continue;
      dispatch("window:minimize", { id: w.id });
    }
    const target = findTarget(windows);
    if (!target) return;
    // The return landing mirrors the remount's: back onto a maximize
    // push (bookmark + URL name the same window) is a FRAMING — the
    // inner sections keep their flags, no subtree cascade (the configs
    // Gallery fix); every other return reveals the whole subtree.
    if (windowBookmark() === target.id && namedByUrl(target))
      dispatch("window:reveal", { id: target.id, descendants: "none" });
    else dispatch("window:reveal", { id: target.id, descendants: "all" });
    if (location.hash) return;
    const el = document.getElementById(target.id);
    if (el)
      window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY });
  };
  // History traversals AND same-path re-addresses (an in-site link
  // click pushing ?post= or #id without remounting the page) both
  // repair: the page holds the flags it left with either way.
  useSignalHandler("page:returned", repair);
  useSignalHandler("page:addressed", repair);
}

/** Links clicked inside a window remember it. An off-site same-tab
 * departure (a full document navigation) and an internal same-tab one
 * (the router's SPA push — "job search" → /resume) BOTH bookmark the
 * window into the entry they LEAVE, so the browser back lands on the
 * section revealed and scrolled to. The listener is capture-phase at
 * document level, so it runs BEFORE the <Link>'s own handler: the
 * bookmark is written while the current entry is still the page being
 * left — anything later (the router's pushState) has already made the
 * DESTINATION entry current. Modifier clicks and target=_blank leave
 * nothing behind (the leaving tab never leaves), and the Clippy
 * trigger link departs nowhere at all. */
export function useRememberLeave() {
  const { remember } = useWindowStore();
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const anchor = (event.target as Element).closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      // New tabs leave nothing behind and the Clippy trigger link
      // departs nowhere: a _blank tab restores the session entry's
      // state as it stands (a bookmark would double-apply), and the
      // Clippy link navigates to nowhere — its bookmark would be stale
      // on an entry that never left.
      if (
        anchor.target === "_blank" ||
        anchor.getAttribute("href") === CLIPPY_LINK
      )
        return;
      const id = anchor.closest<HTMLElement>(".window[id]")?.id;
      if (id) remember(id);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [remember]);
}
