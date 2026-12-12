import { useEffect, useRef } from "react";
import { playMinimizeClick } from "@/lib/audio";
import { getClippyState } from "@/lib/clippy";
import { Md } from "@/lib/markdown";
import { useSignalHandler, useSignals } from "@/lib/signals";
import { CopyAddon } from "./CopyAddon";
import { BannerView, EmbedView } from "./Embed";
import { OkButton } from "./OkButton";
import { MaximizedWindow, useMaximizedController } from "./MaximizedWindow";
import { ResourceEmbed } from "./ResourceEmbed";
import { FigureImage } from "./FigureImage";
import { TitleBar } from "./TitleBar";
import type { WindowChild, WindowNode } from "./model";
import { permalinkFor, useWindowStore } from "./state";
import { refocusTrigger } from "./summonFocus";
import {
  beginSummonDrag,
  clampToBounds,
  isStackedLayout,
  keyStep,
  keyboardMove,
} from "./summonDrag";
import { raised } from "@/lib/learningStorage";
import { closeSound, dataTheme, forcesExpanded } from "./themes";
import { hasTheme } from "./model";

function Children({ items }: { items: WindowChild[] }) {
  return (
    <ul>
      {items.map((child, index) => {
        switch (child.kind) {
          case "text":
            return (
              <li key={index}>
                <Md>{child.lines.join("  \n")}</Md>
              </li>
            );
          case "embed":
            return (
              <li key={index}>
                <EmbedView embed={child.embed} />
              </li>
            );
          case "banner":
            return (
              <li key={index}>
                <BannerView banner={child.banner} />
              </li>
            );
          case "element":
            return <li key={index}>{child.element}</li>;
          case "window":
            return <Window key={child.node.id} node={child.node} />;
        }
      })}
    </ul>
  );
}

/** The second maximized rail button: opens the window's permalink in a new
 * tab, landing on its own section. */
function PermalinkButton({ node }: { node: WindowNode }) {
  const { permalinkMode } = useWindowStore();
  const onClick = () => {
    window.open(
      permalinkFor(node, permalinkMode),
      "_blank",
      "noopener,noreferrer",
    );
  };
  return <button onClick={onClick}>Permalink</button>;
}

/** The maximized rail's dismiss button for linked windows: Cancel closes
 * the fullscreen view without touching OK's link (the dialog OK/Cancel
 * pair — OK confirms through the link, Cancel backs out). */
function CancelButton({ onClose }: { onClose: () => void }) {
  return <button onClick={onClose}>Cancel</button>;
}

function Body({
  node,
  expanded,
  maximized,
}: {
  node: WindowNode;
  expanded: boolean;
  /** Fullscreen maximize layout: content first, OK/Permalink rail after. */
  maximized?: boolean | undefined;
}) {
  const { dispatch } = useSignals();
  // Linked windows keep their OK button even when forced open: OK lifts
  // the maximized view (the maximized OK is what follows the link — e.g.
  // the "npm package" stub windows).
  const showOk = Boolean(node.link) || (!expanded && !forcesExpanded(node));
  const copyable = Boolean(node.status && node.link?.startsWith("/addons/"));
  // Section figures (content held exactly one "> ![...]" line): the
  // section IS the printer — its prose shows pre-expand and OK prints
  // the image WITHOUT clobbering it: the children render in both
  // states, the same prose-then-figure order the SEO snapshot serves.
  // Markdown-file figure windows (the "figure" theme) keep their
  // dedicated prompt.
  const sectionFigure = Boolean(node.figure) && !hasTheme(node, "figure");
  const showContent = expanded || Boolean(node.link) || sectionFigure;
  const showHint =
    !expanded &&
    !node.link &&
    (hasTheme(node, "figure") || (sectionFigure && node.children.length === 0));

  const content = (
    <>
      {node.status && (
        <p className="addon-status">
          status: <em>{node.status}</em>
        </p>
      )}
      {/* The Load image prompt lives in the same ul > li gutter as every
       * section text — the alignment mismatch the boogie window exposed
       * is gone because both placeholders are the same DOM shape. */}
      {showHint && (
        <ul>
          <li>
            <p className="figure-load-hint">Load image</p>
          </li>
        </ul>
      )}
      {expanded && node.figure && (
        <ul>
          <li>
            <FigureImage src={node.figure.src} alt={node.figure.alt} />
          </li>
        </ul>
      )}
      {showContent && node.children.length > 0 && (
        <Children items={node.children} />
      )}
      {showContent && node.columns && node.columns.length > 0 && (
        <div
          className="columns"
          style={{ "--columns": node.columns.length } as React.CSSProperties}
        >
          {node.columns.map((group, column) => (
            <div className="columns-col" key={column}>
              <Children items={group} />
            </div>
          ))}
        </div>
      )}
      {expanded && node.embed && <ResourceEmbed src={node.embed} />}
    </>
  );

  // Maximized: the rail sits BELOW the content in normal flow — content on
  // top, then OK (+ Cancel for linked windows) + Permalink. Dialog rules:
  // OK keeps its native meaning — follow the link on linked windows,
  // minimize-and-reveal on link-less ones — while Cancel is the explicit
  // silent-dismiss affordance that leaves the link untouched. Both ride
  // the bus; the window's controller listens for its id.
  // margin-top: auto only pushes the rail to the bottom edge when the
  // window is taller than its content, so nothing scrolls beneath it.
  if (maximized) {
    return (
      <div className="maximized-content-col">
        {content}
        <div className="ok-row ok-row-bottom">
          <OkButton node={node} />
          {node.link && (
            <CancelButton
              onClose={() => dispatch("window:dismiss", { id: node.id })}
            />
          )}
          <PermalinkButton node={node} />
        </div>
      </div>
    );
  }

  if (copyable) {
    return (
      <div className="ok-row ok-row-bottom">
        {content}
        <CopyAddon src={node.link} text={node.copyText} />
      </div>
    );
  }

  if (showOk) {
    return (
      <div className="ok-row ok-row-bottom">
        {content}
        <OkButton node={node} />
      </div>
    );
  }

  return <>{content}</>;
}

export function Window({ node }: { node: WindowNode }) {
  const { windows, flagsOf, patch, onLeave } = useWindowStore();
  const { dispatch } = useSignals();
  const leaves = node.depth === 0 && onLeave;
  const flags = flagsOf(node.id);
  const maximized = Boolean(flags.maximized);
  // The summoned presentation (§7.2): separate from `expanded` — normal
  // windows' inline OK-button reveal is unchanged everywhere else.
  const summoned = Boolean(flags.summoned);
  const position = flags.position;
  const windowRef = useRef<HTMLDivElement | null>(null);
  // The experimental wobble plays ONCE per visit. Three attributes on
  // the root drive it (see the Experimental block in window.css):
  //   data-wobble-playing  the run has STARTED (first body contact);
  //                        the trigger rule keys off MARKER, not
  //                        :hover, so losing the hover mid-flight
  //                        never unmatches the rule - the animation
  //                        ALWAYS finishes, an accidental swipe does
  //                        not snip it, and it never restarts
  //   data-wobbled         the run FINISHED (armed on animationend)
  // Minimizing re-arms both (a fresh visit may identify again).
  // Rearm on outside contact lives in the effect below: pointer
  // touching anything outside the window sets data-wobbled, unless a
  // wobble is still running (arming would saturate the trigger and
  // cancel it mid-flight) - then the animationend arms instead.
  const experimental = hasTheme(node, "experimental");
  useEffect(() => {
    if (flags.minimized) {
      windowRef.current?.removeAttribute("data-wobbled");
      windowRef.current?.removeAttribute("data-wobble-playing");
    }
  }, [flags.minimized]);
  useEffect(() => {
    if (!experimental) return;
    const el = windowRef.current;
    if (!el) return;
    const finish = (animationEvent: AnimationEvent) => {
      // only the ROOT's own wobble arms the flag: a nested experimental
      // child's animationend must not saturate its ancestor early
      if (animationEvent.target !== el) return;
      el.removeAttribute("data-wobble-playing");
      el.setAttribute("data-wobbled", "");
    };
    const cancelRun = (animationEvent: AnimationEvent) => {
      if (animationEvent.target !== el) return;
      el.removeAttribute("data-wobble-playing");
    };
    const outside = (event: PointerEvent) => {
      if (event.composedPath().includes(el)) return;
      if (el.hasAttribute("data-wobble-playing")) {
        // still running: finish first (the animationend arms)
        if (el.getAnimations().length) return;
        // stale suppression (an ancestor held still by a nested
        // playing child never animates, so it never ends itself)
        el.removeAttribute("data-wobble-playing");
      }
      el.setAttribute("data-wobbled", "");
    };
    el.addEventListener("animationend", finish);
    el.addEventListener("animationcancel", cancelRun);
    document.addEventListener("pointerenter", outside, true);
    return () => {
      el.removeEventListener("animationend", finish);
      el.removeEventListener("animationcancel", cancelRun);
      document.removeEventListener("pointerenter", outside, true);
    };
  }, [experimental]);
  // Figure windows own their reveal: OK prints the sheet, and the page
  // then aims the fresh print at the top row (scroll-margin-top keeps
  // the menu bar clear) — expansion grows the document by the image's
  // full height, and without the aim the reader loses their place
  // (the scroll-up report). Re-aimed while the print grows, below. The
  // expansion expression repeats the `expanded` computation below
  // (hooks live above the closed/heading early-returns; hooks never
  // sit behind a conditional return).
  const figureTheme = hasTheme(node, "figure");
  const sectionFigure = Boolean(node.figure) && !figureTheme;
  const figureAim = figureTheme || sectionFigure;
  const figureExpanded =
    forcesExpanded(node) ||
    Boolean(flags.expanded || node.embed) ||
    maximized ||
    summoned;
  useEffect(() => {
    if (!figureAim || !figureExpanded || flags.minimized) return;
    let live = true;
    let timer = 0;
    // The aim: the window's top row (scroll-margin-top keeps the menu
    // bar clear). The document is still GROWING around a fresh figure —
    // the sheet is a short loading strip now and gains the image's full
    // height later — so one scroll aims at a document that is often too
    // short to scroll far enough, and the printed image then lands
    // below the fold. Re-aim on every tick while the print grows, only
    // when the window has drifted off its row (the browser's own
    // scroll anchoring does part of the work). The reader's own scroll
    // ends the aim: their place wins over the choreography.
    const aim = () => {
      const el = windowRef.current;
      if (!el) return;
      const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
      if (Math.abs(el.getBoundingClientRect().top - margin) > 4)
        el.scrollIntoView({ behavior: "instant", block: "start" });
    };
    const stop = () => {
      live = false;
      window.clearInterval(timer);
    };
    const raf = requestAnimationFrame(() => {
      if (!live) return;
      aim();
      timer = window.setInterval(() => live && aim(), 100);
      // the print (load + 1 s) is long over by then
      window.setTimeout(stop, 4000);
    });
    for (const event of ["wheel", "touchstart", "keydown"])
      window.addEventListener(event, stop, { passive: true });
    return () => {
      stop();
      cancelAnimationFrame(raf);
      for (const event of ["wheel", "touchstart", "keydown"])
        window.removeEventListener(event, stop);
    };
    // deps intentionally narrow: the aim fires on EXPANSION, not on
    // every flag churn (the exhaustive-deps rule isn't registered in
    // this eslint config — see the codebase's other effect sites).
  }, [figureAim, figureExpanded]);
  const maximizedCtl = useMaximizedController(
    node.id,
    patch,
    flagsOf,
    windowRef,
  );

  // The window's own commands (window:maximize | window:dismiss |
  // window:minimize): every gesture routes THROUGH the bus — the OK
  // middleware, the title-bar buttons, Escape, the backdrop click, the
  // traversal out of the maximized view (page:returned) all DISPATCH,
  // and these listeners perform. Every window listens, only the named
  // window acts; the component closure supplies the controller, the
  // leaves-fold and the live maximized flag.
  useSignalHandler("window:maximize", ({ id }) => {
    if (id === node.id && !maximized) maximizedCtl.maximize();
  });
  useSignalHandler("window:dismiss", ({ id, reveal }) => {
    if (id !== node.id) return;
    // reveal: the dismiss-and-reveal pair (rail OK/Cancel) restores the
    // framing AND expands the content inline; no reveal is the silent
    // restore it always was (✕, Escape, backdrop, title-bar Restore).
    if (reveal) maximizedCtl.dismissRevealed();
    else maximizedCtl.dismiss();
  });
  useSignalHandler("window:minimize", ({ id, park }) => {
    if (id !== node.id) return;
    if (maximized) {
      // The maximized dismissal plays the minimize click + slide-off;
      // park carries the button semantics: set only by the actual
      // minimize gestures (title-bar button, double-click) — the
      // section underneath is minimized with the overlay (a
      // window-manager minimize). Traversals and the rail OK leave it
      // unset and the section is restored as it stood.
      playMinimizeClick();
      maximizedCtl.dismissWithSlide(park);
      return;
    }
    if (leaves) {
      // Navigation is the fold here: pageSlide animates every departing
      // window (and plays the minimize click). Don't fold twice.
      leaves();
      return;
    }
    // Inline windows collapse to their title bar — silently, with no
    // depart animation (the minimize click and the slide-off belong to
    // the title-bar minimize on a maximized window, and to navigation).
    patch(node.id, { expanded: false, maximized: false });
  });

  useEffect(() => {
    if (!maximized) return;
    const onKey = (event: KeyboardEvent) => {
      // Escape restores silently (no sound, no slide) like every other
      // non-minimize exit — no other key does.
      if (event.key === "Escape")
        dispatch("window:dismiss", { id: node.id, reveal: false });
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [maximized, node.id, dispatch, maximizedCtl]);

  // A summoned hint's Escape (§7.2): closes the summon and returns
  // focus to the trigger link. Document-level capture like the
  // maximized view's, so it works wherever focus sits inside the
  // window. No history entries, nothing in the address bar.
  useEffect(() => {
    if (!summoned) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      patch(node.id, { summoned: false, silentSummon: false });
      refocusTrigger(node.id);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [summoned, node.id, patch]);

  // Focus moves into a summoned window on summon (§7.2); restored
  // hints re-summon silently and steal NO focus. Summoning an
  // already-summoned hint re-runs this (a fresh silentSummon:false
  // patch) — it focuses rather than duplicates.
  useEffect(() => {
    if (!summoned || flags.silentSummon) return;
    const id = requestAnimationFrame(() => windowRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [summoned, flags.silentSummon]);

  if (flags.closed) return null;

  // The clippy-hint dedup: a triggered hint renders NO flow window —
  // un-summoned it is the void its trigger summons from; the summon
  // mounts it floating and dismissal returns it here. A maximized
  // landing naming the hint still renders (a permalink is a door).
  if (node.summonOnly && !summoned && !maximized) return null;

  // Windows without a heading are plain groups of content, not windows.
  if (!node.heading && !node.embed) {
    return <Body node={node} expanded />;
  }

  /** Leaf windows — no nested sections and no embeds (embeds need the
   * maximized flex sizing for their iframe heights) — keep their natural
   * size when maximized: the dimmed backdrop highlights them instead of
   * the window ballooning to the viewport. */
  const leafWindow =
    !node.embed &&
    !node.children.some(
      (child) => child.kind === "window" || child.kind === "embed",
    ) &&
    !(node.columns ?? []).some((group) =>
      group.some((child) => child.kind === "window" || child.kind === "embed"),
    );

  // Maximizing expands the interior exactly like pressing OK — a maximized
  // window always shows its full content in the backdrop. A summoned hint
  // shows its content directly too (it IS the reveal — the reader asked
  // for it), without touching the OK machinery.
  const expanded =
    forcesExpanded(node) ||
    Boolean(flags.expanded || node.embed) ||
    maximized ||
    summoned;

  // Sounds stay pinned to the moments in the COMMAND handlers above:
  // the minimize click belongs to window:minimize (the title-bar
  // minimize AND the browser back out of the maximized view), the
  // crunchy kick to every ✕ press that stays on the page, and the
  // Click.ogg to the ✕ that navigates away — all ✕ sounds declared
  // through the bus (window:closed, rendered by closeSounds). Escape
  // and OK stay silent. The title-bar minimize itself owns NO
  // behaviour: it declares intent on the bus, the listener performs.
  const minimize = () => dispatch("window:minimize", { id: node.id });
  // The MINIMIZE BUTTON's intent: a window-manager minimize — on a
  // maximized window the park rides along, so the overlay AND the
  // section underneath both end up minimized. A double-click on the
  // title bar performs the same maximize/minimize toggle.
  const minimizeButton = () =>
    dispatch("window:minimize", { id: node.id, park: maximized });
  const titleBarDblClick = (event: React.MouseEvent) => {
    // Detached from the three buttons: a double-press on one of them is
    // two single gestures, never a toggle.
    if ((event.target as HTMLElement).closest("button")) return;
    if (maximized) {
      minimizeButton();
      return;
    }
    if (node.depth > 0) dispatch("window:maximize", { id: node.id });
  };

  const close = () => {
    // A summoned hint's ✕ DISMISSES the summon (§7.2): the hint returns
    // where it came from — the flow rendering for plain hints, the
    // summon-only void (the trigger re-summons it) for clippy-triggered
    // ones — and focus goes back to the trigger link. It never parks,
    // never plays the close sounds, and never touches the Clippy
    // easter egg's park flow.
    if (summoned) {
      patch(node.id, { summoned: false, silentSummon: false });
      refocusTrigger(node.id);
      return;
    }
    if (maximized) {
      // ✕ on a maximized window restores it into the page flow — the
      // press STAYS on the page (no navigation), so its sound is the
      // crunchy kick, declared through the bus like every close. The
      // dismissal itself is silent restore (no slide, no reveal),
      // declared through the bus too; the title-bar minimize keeps the
      // click + slide. No direct controller call left here.
      dispatch("window:closed", { id: node.id, sound: closeSound(false) });
      dispatch("window:dismiss", { id: node.id, reveal: false });
      return;
    }
    const funnyClose = hasTheme(node, "funny");
    // The close attempt rides the signal bus: handlers (Clippy) may
    // refuse it by calling refuse() before dispatch returns.
    let vetoed = false;
    dispatch("window:close", {
      id: node.id,
      heading: node.heading,
      refuse: () => {
        vetoed = true;
      },
    });
    // The outcome rides the bus with its sound DECLARED (closeSounds
    // renders what is declared): the navigating close — ✕ on a
    // leave-on-close page — clicks; every staying press (refusal,
    // collapse, Clippy park) kicks. This component plays nothing.
    const closes = !(funnyClose || vetoed);
    dispatch("window:closed", {
      id: node.id,
      sound: closeSound(closes && Boolean(leaves)),
    });
    if (!closes) return;
    // Easter egg: while Clippy is on screen, ✕ parks the window into
    // his keep instead of leaving the page — the AGENT gets notified of
    // the close either way (the queued scene rides the next chat
    // interaction). The visitor-facing offer pipe-up only exists once
    // the veto primed the keep ("haha it said no" happened first).
    // Never on leave-on-close pages (Projects), where ✕ means navigate.
    if (!leaves && getClippyState().visible) {
      patch(node.id, { closed: true });
      // This IS the successful close Clippy watched: it owns the outcome
      // and pipes up (clippy:hid — the offer bubble rides the bus).
      dispatch("clippy:hid", { id: node.id, heading: node.heading });
      return;
    }
    minimize();
    return;
  };

  // The summoned hint's drag + keyboard movement (§7.4). The title bar
  // is the only drag surface; pointermove writes --dx/--dy directly
  // (no re-render), the store sees raise-on-pointerdown and the final
  // position on drop. Keyboard moves go through the store; both are
  // disabled in the stacked layout.
  const raiseSummoned = () => {
    const existing = windows
      .filter((w) => flagsOf(w.id).summoned)
      .map((w) => {
        const p = flagsOf(w.id).position;
        return { id: w.id, x: p?.x ?? 0, y: p?.y ?? 0, z: p?.z ?? 1 };
      });
    const { top } = raised(existing, node.id);
    const p = flagsOf(node.id).position;
    patch(node.id, { position: { x: p?.x ?? 0, y: p?.y ?? 0, z: top } });
  };

  const dragPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const element = windowRef.current;
    if (!summoned || !element) return;
    beginSummonDrag({
      event,
      element,
      onRaise: raiseSummoned,
      onDrop: ({ x, y }) => {
        const p = flagsOf(node.id).position;
        patch(node.id, { position: { x, y, z: p?.z ?? 1 } });
      },
    });
  };

  const dragKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!summoned) return;
    const step = keyStep(event.key, event.shiftKey);
    if (step === undefined) return; // Escape and the rest: not ours
    if (isStackedLayout()) return; // stacked: movement disabled (§7.4)
    event.preventDefault();
    event.stopPropagation();
    const p = flagsOf(node.id).position ?? { x: 0, y: 0, z: 1 };
    let next = keyboardMove(p, step);
    if (windowRef.current)
      next = { ...next, ...clampToBounds(next.x, next.y, windowRef.current) };
    patch(node.id, { position: next });
  };

  const window_ = (
    <div
      ref={windowRef}
      id={maximized ? undefined : node.id}
      className={[
        "window",
        maximized && "maximized",
        maximized && leafWindow && "content-size",
        summoned && "summoned",
        flags.silentSummon && "summon-restore",
        node.className,
      ]
        .filter(Boolean)
        .join(" ")}
      data-theme={dataTheme(node)}
      {...(node.kind ? { "data-kind": node.kind } : {})}
      {...(summoned
        ? {
            // The summoned presentation (§7.2): a non-modal dialog with
            // its title as the accessible name, focused on summon, at
            // its viewport-space offsets via --dx/--dy (Phase 4's
            // dragging rewrites exactly these two; position is FIXED —
            // the roaming space is the viewport, revised per the
            // author from the plan's lesson-container space). The
            // entrance path rides --sx/--sy (offscreen below, crossing
            // the bottom edge — mouse-offset when a mouse is present).
            role: "dialog",
            "aria-labelledby": `${node.id}-title`,
            tabIndex: -1,
            style: {
              ...(position
                ? {
                    "--dx": `${position.x}px`,
                    "--dy": `${position.y}px`,
                    zIndex: position.z,
                  }
                : {}),
              ...(flags.summonStart
                ? {
                    "--sx": `${flags.summonStart.sx}px`,
                    "--sy": `${flags.summonStart.sy}px`,
                  }
                : {}),
            } as React.CSSProperties,
          }
        : {})}
      onPointerEnter={
        hasTheme(node, "experimental")
          ? () => {
              const el = windowRef.current;
              if (!el) return;
              // TOUCHING THE WINDOW - anywhere (title bar, controls,
              // frame, body) - starts the run: a marker, not a
              // hover-keyed rule - see the css note. Losing the hover
              // mid-run never unmatches the trigger, so the cursor
              // roaming across the window never restarts the wobble
              // before it finishes. LEAVING the window and entering
              // again is a fresh visit: data-wobbled (the finished
              // marker, set on animationend or on outside contact) is
              // cleared on every re-entry, so the next touch replays.
              if (el.hasAttribute("data-wobble-playing")) {
                return;
              }
              el.removeAttribute("data-wobbled");
              el.setAttribute("data-wobble-playing", "");
            }
          : undefined
      }
    >
      <TitleBar
        node={node}
        maximized={maximized}
        summoned={summoned}
        onDragPointerDown={dragPointerDown}
        onDragKeyDown={dragKeyDown}
        onMinimize={minimizeButton}
        onMaximize={() => {
          if (!maximized) {
            maximizedCtl.maximize();
            return;
          }
          // Restore button: instant dismiss (silent, no slide) + hash
          // hand-off.
          maximizedCtl.dismiss();
        }}
        onClose={close}
        onDoubleClick={titleBarDblClick}
      />
      {flags.minimized ? (
        // Minimized windows keep an OK row as their only interior
        // affordance: pressing it restores and reveals the window.
        <div className="window-body window-minimized-body">
          <div className="ok-row ok-row-bottom">
            <button
              onClick={() => {
                patch(node.id, { minimized: false, expanded: true });
                requestAnimationFrame(() =>
                  windowRef.current?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  }),
                );
              }}
            >
              OK
            </button>
          </div>
        </div>
      ) : (
        <div
          className={`window-body${maximized ? " maximized-window-body" : ""}`}
        >
          <Body
            node={node}
            expanded={expanded}
            maximized={maximized}
            // OK on the maximized rail rides the bus: a linked window
            // navigates its link (the middleware passes through), a
            // link-less one minimizes (the choreography rides
            // window:minimize) and reveals (window:reveal) — the
            // controllers listening under this node's id perform both,
            // so no callback threads through the tree.
          />
        </div>
      )}
    </div>
  );

  // The maximized chrome wraps the window in EVERY state: the window
  // element stays in the last, stable child slot so its DOM identity
  // survives maximize/dismiss round-trips, while the dimmed layer and
  // the reserved flow slot appear only while lifted.
  return (
    <MaximizedWindow
      maximized={maximized}
      controller={maximizedCtl}
      nodeId={node.id}
      onOutsideClick={maximizedCtl.dismiss}
      windowEl={window_}
    />
  );
}
