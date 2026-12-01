import {
  applyTheme,
  clearThemeVariables,
  setTheme,
  type ThemeDefinition,
} from "lightdni-jssas-toggle";
import { playMinimizeClick } from "@/lib/audio";
import { windowBookmark } from "@/lib/history";
import { dispatchSignal } from "@/lib/signals";
import { scrollToId } from "@/lib/scrollTo";
import { resolveDirection, type Direction } from "./direction";
import "./pageSlide.css";

const CLASS = "theme-page-slide";
const ATTRIBUTE = "data-page-slide";
/** Held on <html> while a BACKGROUND-tab boot waits for the tab to be
 * seen (pageSlide.css hides main under it): the entrance must play on
 * the first visible frame, never against a hidden document. */
const BOOT_WAIT_CLASS = "page-slide-boot-wait";
/** Two-part, ONE motion: the fold plays DURING the glide (zero delay -
 * the squish happens while the page moves downwards). XP minimise,
 * corrected: the fold's ORIGIN is the title bar - the body squashes
 * UPWARDS into it - while the title bar itself travels LINEARLY down to
 * the taskbar line; the old bottom-anchored fold squashed downwards
 * and, on a bottom-scrolled page, had no travel at all (its anchor
 * already sat on the viewport's bottom edge).
 *
 * The two beats hold INDEPENDENT paces by design:
 * - the squish normalises long and short pages: whatever the page's
 *   length, its body collapses into the title bar over a fall whose
 *   duration is fall-distance / (2x the glide's pace) - the page's
 *   LENGTH never enters the timing - and the squish runs FASTER than
 *   the glide: the window folds up into its title bar while the page
 *   is still part-way through its slide;
 * - the glide runs on the SAME duration scale as the entrance
 *   (arrivalDuration): exit and arrival take the same time on every
 *   page, so the choreography reads as one symmetric beat instead of
 *   a jarring near-instant vanish. */
const FOLD_MS = 200;
/* TWICE the old pace: the speed doubled (3.1 -> 6.2px/ms) and the
 * clamps halved with it (520-880 -> 260-440ms), so the distance-aware
 * scaling survives intact - the arrival is just twice as fast at
 * every page size. */
const ARRIVAL_SPEED_PX_MS = 6.2;
const ARRIVAL_MIN_DURATION_MS = 260;
const ARRIVAL_MAX_DURATION_MS = 440;
/* The EXIT glide keeps the OLD, gentler pace (3.4px/ms, 480-820ms):
 * the doubled arrival pace read right, but the exit on the same scale
 * was over before it was perceivable - a squash-and-slide that fast
 * reads as a blink, not a minimise. */
const DROP_SPEED_PX_MS = 3.4;
const DROP_MIN_DURATION_MS = 480;
const DROP_MAX_DURATION_MS = 820;
const REMOVAL_MARGIN_MS = 200;
const arrivalDuration = (distancePx: number): number =>
  Math.round(
    Math.min(
      ARRIVAL_MAX_DURATION_MS,
      Math.max(ARRIVAL_MIN_DURATION_MS, distancePx / ARRIVAL_SPEED_PX_MS),
    ),
  );
const dropDuration = (distancePx: number): number =>
  Math.round(
    Math.min(
      DROP_MAX_DURATION_MS,
      Math.max(DROP_MIN_DURATION_MS, distancePx / DROP_SPEED_PX_MS),
    ),
  );
const VARIABLES = [
  "--ps-duration",
  "--ps-arrival-delay",
  "--ps-minimize",
  "--ps-drop-delay",
  "--ps-drop-dur",
  "--ps-drop-distance",
  "--ps-in-x",
  "--ps-in-y",
  "--ps-pad-from",
];

/** Where the new page starts, per direction. From above: the offset is
 * the page's OWN height plus a viewport - a bare -100vh only clears the
 * first viewport of a tall page, so its mid-page band (windows included)
 * sat inside the viewport at animation start. -100% (translate % = the
 * element's own height) puts the whole page above the screen; the extra
 * viewport is runway. */
const START: Record<Direction | "parked", [string, string]> = {
  right: ["100vw", "0"],
  left: ["-100vw", "0"],
  down: ["0", "calc(-100% - 100vh)"],
  // Initial load ONTO a hyperlinked window target: the theme is fully
  // installed (its class drives the minimize folds and navigation hooks)
  // but the entrance is zero-distance - nothing visibly moves while the
  // reveal scrolls to the linked section.
  parked: ["0", "0"],
};

/** The per-transition durations: the arrival's, its delay (the
 * entrance may not begin until the departing page's top has crossed
 * fully off-screen - the delay is the exit's whole glide), the drop's,
 * and the cascade tail (the drop may not begin until the last window's
 * fold has finished - the tail is that wait; zero: the squish plays
 * WHILE the page slides). */
interface SlideScale {
  arrivalMs: number;
  arrivalDelayMs: number;
  dropMs: number;
  tailMs: number;
}

const slide = (
  name: string,
  inX: string,
  inY: string,
  scale: SlideScale,
): ThemeDefinition => ({
  className: CLASS,
  attributes: { [ATTRIBUTE]: name },
  variables: {
    "--ps-duration": `${scale.arrivalMs}ms`,
    "--ps-arrival-delay": `${scale.arrivalDelayMs}ms`,
    "--ps-minimize": `${FOLD_MS}ms`,
    "--ps-drop-delay": `${scale.tailMs}ms`,
    "--ps-drop-dur": `${scale.dropMs}ms`,
    "--ps-in-x": inX,
    "--ps-in-y": inY,
  },
});

const themeFor = (
  name: Direction | "parked",
  scale: SlideScale,
): ThemeDefinition => slide(name, START[name][0], START[name][1], scale);

const root = () => document.documentElement;
const applyDirection = (themeName: Direction | "parked", scale: SlideScale) =>
  setTheme({
    themeName,
    themes: { [themeName]: themeFor(themeName, scale) },
    previousClassNames: [CLASS],
    persistence: "none",
    accessibility: { setColorScheme: false },
  });

const menuOrder = () =>
  [...document.querySelectorAll<HTMLAnchorElement>("nav [role=menuitem]")].map(
    (a) => new URL(a.href).pathname,
  );

/** Static copy of the outgoing page: windows minimise into their title bars,
 * then the whole page drops out of the bottom in one fast stroke. */
function leaveGhost(): SlideScale {
  root().style.removeProperty("--ps-pad-from");
  root().style.removeProperty("--ps-drop-distance");
  const main = document.querySelector("main");
  if (!main) {
    return {
      arrivalMs: ARRIVAL_MIN_DURATION_MS,
      arrivalDelayMs: 0,
      dropMs: 0,
      tailMs: 0,
    };
  }
  // Measure the LIVE layout first - the detached clone reports zero-size
  // boxes, which is what used to blank the placeholders and collapse
  // windows instantly. querySelectorAll order is stable across cloneNode.
  const liveMedias = [...main.querySelectorAll("iframe, audio, video")];
  const mediaBoxes = liveMedias.map((el) => el.getBoundingClientRect());

  const rect = main.getBoundingClientRect();
  // The drop distance is measured, not fixed: the ghost's TOP edge must
  // pass the viewport bottom, which is 100vh MINUS the old page's scroll
  // offset (rect.top goes negative as the page scrolls) - plus margin to
  // clear the folded sliver. A fixed 110vh left the ghost's tail on
  // screen whenever the old page was scrolled down.
  const exitDistance = window.innerHeight - rect.top + window.innerHeight * 0.1;
  root().style.setProperty(
    "--ps-drop-distance",
    `${Math.round(exitDistance)}px`,
  );
  // The exit's drop duration runs on the SAME duration scale as the
  // entrance (arrivalDuration): exit and arrival take the same time on
  // every page. It is set BEFORE the ghost attaches, so its animation
  // starts at its final timing; applyDirection re-states the same
  // values through the theme right after - a no-op on the running
  // animation. The fold beat (FOLD_MS) is a constant.
  const dropMs = dropDuration(exitDistance);
  root().style.setProperty("--ps-drop-dur", `${dropMs}ms`);
  root().style.setProperty("--ps-minimize", `${FOLD_MS}ms`);
  const ghost = main.cloneNode(true) as HTMLElement;
  ghost.classList.add("page-slide-ghost");
  Object.assign(ghost.style, {
    top: `${rect.top}px`,
    left: `${rect.left}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    minHeight: "0",
  });
  const pageEl = main.matches(".page")
    ? main
    : main.querySelector<HTMLElement>(".page");
  const ghostPage = ghost.matches(".page")
    ? ghost
    : ghost.querySelector<HTMLElement>(".page");
  if (pageEl && ghostPage) {
    // Page padding can depend on elements (debug bar) that unmount with the
    // route: freeze it on the ghost and ease the new page away from it.
    const padding = getComputedStyle(pageEl).paddingBottom;
    ghostPage.style.paddingBottom = padding;
    root().style.setProperty("--ps-pad-from", padding);
  }
  ghost.removeAttribute("id");
  ghost.querySelectorAll("iframe, audio, video").forEach((el, i) => {
    const box = mediaBoxes[i];
    if (!box) return;
    const live = liveMedias[i];
    const isIframe = live?.tagName === "IFRAME";
    const placeholder = document.createElement("div");
    // Media can't be cloned into the static ghost; placeholders only carry
    // the layout box, with the document-paper look for iframes.
    placeholder.className = isIframe
      ? "page-slide-placeholder page-slide-placeholder-frame"
      : "page-slide-placeholder";
    placeholder.style.cssText = `width:${box.width}px;height:${box.height}px`;
    // The MAINTAIN pass: a placeholder NEVER shows the bare page
    // background - the blank flash reported inside expanded sections
    // during the fall. It takes the owning window's paper (the section
    // keeps its surface); document frames that carry their own opaque
    // background (the white resume preview) keep it.
    const ownBg = live ? getComputedStyle(live).backgroundColor : "";
    const hasOwnBg =
      !!ownBg && ownBg !== "transparent" && ownBg !== "rgba(0, 0, 0, 0)";
    const owner = live?.closest(".window-body") ?? live?.closest(".window");
    const paper = owner ? getComputedStyle(owner).backgroundColor : "";
    const hasPaper =
      !!paper && paper !== "transparent" && paper !== "rgba(0, 0, 0, 0)";
    placeholder.style.backgroundColor = hasOwnBg
      ? (ownBg ?? "")
      : hasPaper
        ? (paper ?? "")
        : "";
    el.replaceWith(placeholder);
  });
  // THE EXIT: single-window pages keep the shrink - one window's XP
  // minimise (squash-and-fall to the taskbar line, distance-derived
  // speed, gravity) IS the page's exit story. MULTI-window pages exit
  // HOMOGENEOUSLY: no per-window fold at all - every differential beat
  // (staggered, simultaneous, raised, any of it) tore the exit apart
  // with revealed sections collapsing at different rates - the whole
  // page just slides out as one piece. The maximized wrapper swaps its
  // class to .maximized-backdrop while the window is lifted (the same
  // in-tree element), so the count must match BOTH states.
  const taskbarLine = window.innerHeight;
  const topLevel =
    ".page > .window, .page > .maximized-shell > .window, .page > .maximized-backdrop > .window";
  const liveWins = [...main.querySelectorAll<HTMLElement>(topLevel)];
  const flatExit = liveWins.length > 1;
  let tailMs = 0;
  if (flatExit) {
    ghost.classList.add("page-slide-ghost-flat");
  } else {
    const win = ghost.querySelector<HTMLElement>(topLevel);
    if (win) {
      const liveWin = liveWins[0];
      // XP minimise, origin at the TITLE BAR: the body squashes UPWARDS
      // into it, IN PLACE - the page's glide does all the falling.
      // The fall measurement (taskbar line minus the window's TOP
      // edge) still drives the fold's PACE below, so a bottom-scrolled
      // page folds at a real pace (the old bottom-anchored fall had
      // none there: its anchor already sat on the viewport's edge).
      const fall = Math.max(
        0,
        taskbarLine - (liveWin?.getBoundingClientRect().top ?? 0),
      );
      // The squish runs TWICE the glide's pace: the glide covers
      // exitDistance over dropMs, so twice its pace clears the fall in
      // half the glide's time (proportionally to the fall's share of
      // the exit) - the window folds up into its title bar faster than
      // the page slides down, the minimise beat completing while the
      // page is still part-way through its fall, at every page size
      // and scroll offset. FLOOR the duration: a window near the
      // viewport's bottom has a tiny fall, and the raw proportion
      // would degenerate towards 0ms (an instant, jarring flash) -
      // never fold faster than FOLD_FLOOR_MS.
      const FOLD_FLOOR_MS = 120;
      const foldMs = Math.max(
        FOLD_FLOOR_MS,
        Math.round((fall * dropMs) / (exitDistance * 2)),
      );
      // NO PER-WINDOW TRANSLATE: the squash happens IN PLACE (origin
      // top - the body rises into the title bar) and the page's glide
      // does ALL the falling. Translating the title bar its full
      // measured distance to the taskbar line inside the fold beat
      // (even glide-carry-corrected) reads as the window vanishing and
      // teleporting half a page down - the fold's scaleY collapse is
      // the motion; the translate is a jump. --page-fold-dy stays 0.
      win.style.setProperty("--page-fold-dy", "0px");
      win.style.setProperty("--ps-fold-delay", "0ms");
      // the fold duration inherits down the window's subtree, so its
      // children squash in the same beat
      win.style.setProperty("--ps-minimize", `${foldMs}ms`);
      // the fold plays DURING the glide - no tail wait
      tailMs = 0;
    }
  }
  root().style.setProperty("--ps-drop-delay", `${tailMs}ms`);
  const removalMs = tailMs + dropMs + REMOVAL_MARGIN_MS;
  document.body.appendChild(ghost);
  // Maximized overlays ride INSIDE the ghost now (they are in-tree), so
  // the dimmed layer and the maximized window fold and drop with the
  // page - no portal ride-out is needed on navigation.
  document.querySelectorAll<HTMLElement>("body > .debug-bar").forEach((bar) => {
    // A bar hidden by the maximized overlay rides nothing: cloning it
    // only paints a flash after the unlock (the folded ghost unparks
    // body:has while the ride is still alive).
    if (getComputedStyle(bar).display === "none") return;
    const leaving = bar.cloneNode(true) as HTMLElement;
    leaving.classList.add("page-slide-bar");
    // Layout rules key off this attribute; the clone must not keep them alive.
    delete leaving.dataset.debugBar;
    document.body.appendChild(leaving);
    // The live bar yields to the clone in the same frame - visibility,
    // not display, so the body padding rules keep reserving its row -
    // and the clone drops (and fades) with the page instead of the bar
    // blinking out at the route commit.
    bar.classList.add("page-slide-bar-hide");
    window.setTimeout(() => {
      leaving.remove();
      bar.classList.remove("page-slide-bar-hide");
    }, removalMs);
  });
  const remove = (event?: Event) => {
    // Child windows bubbling their minimise-end must NOT retire the ghost -
    // wait for the drop animation on the ghost itself, or the timeout.
    if (
      event &&
      !(
        event.target === ghost &&
        (event as AnimationEvent).animationName === "page-slide-drop"
      )
    )
      return;
    ghost.remove();
  };
  ghost.addEventListener("animationend", remove);
  window.setTimeout(() => remove(), removalMs);
  // The arrival's distance uses the OLD page's height as the estimate of
  // the new page's (the route has not rendered yet); both durations
  // derive from their own speeds. The ENTRANCE is held back until most
  // of the exit has played, but NOT the exit's whole glide - at the
  // old, gentler drop pace a full-glide wait reads as dead air between
  // the pages; 60% of it keeps the sequential read while the arrival
  // is already under way as the exit's tail clears the viewport.
  return {
    arrivalMs: arrivalDuration(rect.height + window.innerHeight),
    arrivalDelayMs: Math.round((tailMs + dropMs) * 0.6),
    dropMs,
    tailMs,
  };
}

let current = "";
let originalPushState: History["pushState"] | null = null;
let originalReplaceState: History["replaceState"] | null = null;
/** The transition whose destination page has NOT committed yet: the
 * pushState/popstate wrappers announce the transition BEFORE the router
 * re-renders, so the arrival animation and the landing scroll must wait
 * for the commit — the App shell's route effect performs both through
 * pageArrived(). Running them at transition time animated the OLD page
 * out of its start offset and snapped it to top mid-exit (the
 * wrong-page flash on heavy destinations like Projects). */
let pendingPath = "";
let pendingLanding: { hash: string; bookmark: string } | null = null;
/** Mutes the next transition's fold click: the navigating window X
 * (close) declares its own Click.ogg through the bus (closeSounds) - no
 * second click on top of the navigation fold. */
let clickSuppressed = false;

export function suppressNextSlideClick(): void {
  clickSuppressed = true;
}

/** On mobile screens the appearing page always slides straight down
 * (from above) - the side-by-side menu-order metaphor doesn't read on
 * a narrow, wrapped menu. Matches the layout.css 768px breakpoint. */
const isMobileLayout = () => window.matchMedia("(max-width: 768px)").matches;

function transition(to: string, hash: string): void {
  if (to === current) return;
  // The committed navigation rides the signal bus as a notice -
  // monitoring handlers subscribe; the choreography itself stays here.
  dispatchSignal("page:navigated", { from: current, to });
  if (clickSuppressed) clickSuppressed = false;
  else playMinimizeClick();
  // Scroll the DEPARTURE to the top of the page BEFORE the ghost is
  // captured: the exit choreography then plays with the departing
  // window's title bar in sight, the ghost pins to the container's
  // stable top (never a scroll-offset-derived negative top), and the
  // arriving page lands already at the top of the canvas. The reset is
  // instant - it is part of the departure, not an animation.
  window.scrollTo({ top: 0, behavior: "instant" });
  document.querySelector("main")?.scrollTo({ top: 0, behavior: "instant" });
  const direction = isMobileLayout()
    ? "down"
    : resolveDirection(current, to, menuOrder());
  const scale = leaveGhost();
  applyDirection(direction, scale);
  current = to;
  // The ARRIVAL (restart + landing scroll) waits for the ROUTE COMMIT:
  // the router's re-render happens after this pushState/popstate call
  // returns, so touching main here would animate and scroll the OLD
  // page (the wrong-page flash). pageArrived() performs both once the
  // App shell's route effect confirms the destination is mounted.
  pendingPath = to;
  // A hash-free navigation lands at the TOP (pageArrived resets the
  // window + the main container): the departing entry's window bookmark
  // must NOT steer the new page's landing — its section id does not
  // exist on the destination, the scroll silently no-ops, and the page
  // keeps the departing offset. The bookmark landing stays where it
  // belongs: the history TRAVERSALS (popstate reads the entry's own
  // state — the maximized-permalink returns).
  pendingLanding = { hash, bookmark: "" };
}

/** The destination page COMMITTED (App's route effect). Restarts the
 * arrival animation on the now-current content and performs the
 * landing scroll — hash target, off-site bookmark, or a plain top
 * reset for hash-free destinations. No-op when the commit does not
 * belong to a pending transition (boot, same-path re-addresses). */
export function pageArrived(pathname: string): void {
  if (pendingPath !== pathname) return;
  pendingPath = "";
  const landing = pendingLanding;
  pendingLanding = null;
  restartArrival();
  if (landing?.hash) scrollToHash(landing.hash);
  else if (landing?.bookmark) scrollToId(landing.bookmark);
  // the plain landing: the reset rides restartArrival (the scroll resets
  // at the arrival restart, never mid-exit)
}

/** Restart the just-applied destination slide so it runs in step with the
 * exit choreography (fold + drop happen while the page slides in). The
 * forced style flush between "none" and "" is REQUIRED: without it both
 * writes resolve in one style pass, the CSS animation never restarts, and
 * a same-direction navigation (every mobile move - mobile is always
 * "down") pops the new page in with no slide at all. */
function restartArrival(): void {
  const main = document.querySelector("main");
  if (!main) return;
  main.style.animation = "none";
  void main.offsetWidth;
  main.style.animation = "";
  // The page element is main itself in the normalized shell (main.page):
  // a nested .page resets separately, in whatever shape the document has.
  const page = main.matches(".page")
    ? null
    : main.querySelector<HTMLElement>(".page");
  if (page) {
    page.style.animation = "none";
    void page.offsetWidth;
    page.style.animation = "";
  }
  // The landing reset rides the ARRIVAL restart: main's scroll resets
  // only once the arrival animation has restarted — the exit animation
  // owns main until then (a reset mid-exit broke the departing drop).
  window.scrollTo({ top: 0 });
  main.scrollTo({ top: 0 });
}

const onPopState = () => {
  const arrival = { path: location.pathname, hash: location.hash };
  if (location.pathname === current) {
    // Same-page history traversal only moves the shape of the URL:
    // bring the hyperlinked element into view (inside its scrolling
    // window) - and announce the RETURN, so holders of pre-departure
    // state (the window store, same-path traversals never remount) can
    // repair themselves.
    if (location.hash) scrollToHash(location.hash);
    // A hash-free bookmarked destination names its section in STATE:
    // the same landing rule.
    else scrollToId(windowBookmark() ?? "");
    dispatchSignal("page:returned", arrival);
    return;
  }
  transition(location.pathname, location.hash);
  // The landing scroll rides the COMMIT now (pageArrived, App's route
  // effect) — a hash or off-site bookmark was recorded into the pending
  // landing by transition(); scrolling here would aim the OLD page.
  dispatchSignal("page:returned", arrival);
};

/** Scrolls the hash element into view - the aim implementation lives in
 * @/lib/scrollTo, shared with the window system's dismissal landings. */
function scrollToHash(hash: string, attempts = 12): void {
  const id = decodeURIComponent(hash.slice(1));
  scrollToId(id, attempts);
}

/**
 * Adds the sliding page transition as a lightdni-jssas-toggle theme: the
 * initial load slides in from the top; later navigations (links, history
 * traversal) slide the old page out and the new one in from the opposite
 * edge, towards the side the destination sits on in the menu.
 */
export function enablePageSlide(): void {
  if (originalPushState || typeof document === "undefined") return;
  current = location.pathname;
  // Initial load ONTO a hyperlinked window target (#hash or a blog
  // ?post= the route reveals): install the theme "parked" so the
  // entrance slide plays from nowhere, then land the page on the target
  // - the return-to-page choreography (the reveal is the window store's,
  // the landing scroll is this theme's, like every hash navigation).
  // Minimize folds / navigation hooks stay functional. Plain loads slide
  // in from the top as before.
  const linkedWindowTarget =
    !!location.hash ||
    new URLSearchParams(location.search).has("post") ||
    // A returned-to entry may name its section in STATE alone (the
    // off-site bookmark is hash-free by design): that arrival is a
    // landing on a target too - parked, reveal + scroll, nothing moves.
    !!windowBookmark();
  // The boot scale measures the landing page (main exists by now): the
  // initial plain load slides in from above at the same speed every
  // navigation uses.
  const bootMain = document.querySelector("main");
  const bootScale: SlideScale = {
    arrivalMs: arrivalDuration(
      (bootMain?.getBoundingClientRect().height ?? window.innerHeight) +
        window.innerHeight,
    ),
    arrivalDelayMs: 0,
    dropMs: arrivalDuration(window.innerHeight * 1.1),
    tailMs: 0,
  };
  // A BACKGROUND tab (middle-clicked link, memory-saver deferral) must
  // not spend the entrance while nobody watches: the app boots within
  // the first second, the whole arrival (260-440ms) plays against a
  // hidden document, and the user switching over later finds the
  // settled page - no motion, and whatever stale compositor frame the
  // hidden run left (the bare canvas band where the page was mid-slide
  // reads as a dark artifact at the top). So a hidden plain boot parks
  // the theme (hooks and folds live, entrance disabled) and holds main
  // unpainted under BOOT_WAIT_CLASS; the FIRST visibilitychange plays
  // the entrance then - the arrival is seen, not missed. Foreground
  // loads (the tab is visible from the start) take the plain "down"
  // boot unchanged, and hyperlinked window targets were already parked
  // (no entrance to miss).
  const bootDirection: Direction | "parked" = linkedWindowTarget
    ? "parked"
    : "down";
  if (bootDirection === "down" && document.visibilityState === "hidden") {
    applyDirection("parked", bootScale);
    root().classList.add(BOOT_WAIT_CLASS);
    const playEntrance = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", playEntrance);
      // One task: unhide main and start the arrival together, so main's
      // FIRST painted frame is the animation's own from-state (off-screen
      // top) - never a painted page that then yanks off-screen.
      root().classList.remove(BOOT_WAIT_CLASS);
      applyDirection("down", bootScale);
    };
    document.addEventListener("visibilitychange", playEntrance);
    return;
  }
  applyDirection(bootDirection, bootScale);
  if (linkedWindowTarget) {
    if (location.hash) scrollToHash(location.hash);
    // A hash-free bookmarked target (the off-site return's form): the
    // entry names its section in STATE alone - land on it the same way
    // the hash form lands.
    else scrollToId(windowBookmark() ?? "");
  }

  const original = history.pushState.bind(history);
  originalPushState = history.pushState;
  /** Set inside the pushState wrapper when a same-path commit
   * re-addresses the content: the announcement dispatches only after
   * the original pushState has committed, so repair handlers read the
   * NEW address. */
  let samePathReaddress = false;
  history.pushState = (data, unused, url) => {
    if (url != null) {
      const target = new URL(url, location.href);
      if (target.pathname !== current) {
        transition(target.pathname, target.hash);
        // The hash landing waits for the commit (pageArrived).
      } else if (
        (data as { window?: unknown } | null)?.window == null &&
        (target.search !== location.search || target.hash !== location.hash)
      ) {
        // Same-path CONTENT re-address: the router pushed a query or
        // hash that names a new target (?post=, #id) - announced AFTER
        // the commit below, so the repair reads the new address. The
        // window system's own anchor pushes carry the state bookmark
        // and stay silent (they are UI entries, not content addresses).
        samePathReaddress = true;
      }
      // Pure same-path pushes without a re-address stay silent: they
      // are UI history entries, NOT page arrivals - no landing scroll
      // exists for them. Hash landings for real arrivals come from the
      // boot branch, the popstate branches and hashchange.
    }
    original(data, unused, url);
    if (samePathReaddress) {
      samePathReaddress = false;
      dispatchSignal("page:addressed", {
        path: location.pathname,
        hash: location.hash,
      });
    }
  };
  // The ALIAS re-land: a shorthand path (/addons) boots as its own
  // document and the router commits the destination (<Navigate
  // to="/wow#addons" replace>) with a replaceState - the only
  // path-changing commit the pushState wrapper cannot see. It is not a
  // traversal (nothing announces it; the fresh-arrival gate decides the
  // store's landing by the referrer alone) - but the page must still be
  // LANDED on the destination's hash element like every boot: aim the
  // scroll at it (the retrying scrollToId absorbs the remount delay),
  // and take over `current` so later pushes compare against the true
  // destination path. Same-path replaceStates (the window system's
  // bookmark writes) stay silent.
  // Assigned to the MODULE variable (not a local const): disablePageSlide
  // restores the binding from there — a local const shadowed it and the
  // wrapper could never be uninstalled.
  originalReplaceState = history.replaceState.bind(history);
  const boundReplaceState = originalReplaceState as History["replaceState"];
  history.replaceState = (data, unused, url) => {
    if (url != null) {
      const target = new URL(url, location.href);
      if (target.pathname !== current) {
        current = target.pathname;
        if (target.hash) scrollToHash(target.hash);
        else scrollToId(windowBookmark() ?? "");
      }
    }
    boundReplaceState(data, unused, url);
  };
  // Same-page hyperlinks to hash elements change the hash natively.
  window.addEventListener("hashchange", (event) =>
    scrollToHash(new URL(event.newURL).hash),
  );
  window.addEventListener("popstate", onPopState);
}

/** Removes the theme, its variables and every hook installed by enable. */
export function disablePageSlide(): void {
  if (!originalPushState) return;
  history.pushState = originalPushState;
  originalPushState = null;
  if (originalReplaceState) history.replaceState = originalReplaceState;
  originalReplaceState = null;
  window.removeEventListener("popstate", onPopState);
  applyTheme({}, { previousClassNames: [CLASS] });
  clearThemeVariables(VARIABLES);
  root().removeAttribute(ATTRIBUTE);
  document
    .querySelectorAll(".page-slide-ghost, .page-slide-bar")
    .forEach((el) => el.remove());
}
