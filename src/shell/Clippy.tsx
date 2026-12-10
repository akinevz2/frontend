import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  attachClippy,
  getClippyState,
  onClippyClick,
  subscribeClippy,
} from "@/lib/clippy";
import {
  attachForgetBoundary,
  closeClippyChat,
  getClippyChatState,
  openPath,
  restoreByLabel,
  sendClippyChat,
  subscribeClippyChat,
  syncParked,
  toggleClippyChat,
} from "@/lib/clippyChat";
import { ChatMarkdown } from "@/lib/chatMarkdown";
import { useSignalValue } from "@/lib/signals";

type Corner = "tl" | "tr" | "bl" | "br";

/** Where Clippy sits; mirrors the four screen corners. */
const CORNERS: Corner[] = ["tl", "tr", "bl", "br"];

/** A tap below this distance counts as a click, above it as a drag. */
const DRAG_THRESHOLD_PX = 6;
/** How long the arrival bob plays after Clippy repositions. */
const ARRIVE_MS = 600;
/** How long the startle shake plays after a right-click jolt. */
const JOLT_MS = 420;

/** Hidden mascot; summoning logic lives in lib/clippy. Draggable & snappy. */
export function Clippy() {
  const { visible, bubble, saysNo, offering, listOpen, speaking, agentLine } =
    useSyncExternalStore(subscribeClippy, getClippyState);
  // The chat panel is its own retained store (lib/clippyChat): the panel
  // masks the bubbles entirely, the way the unhide list does.
  const chat = useSyncExternalStore(subscribeClippyChat, getClippyChatState);
  // The parked-window roster is a retained signal: Clippy reads its
  // snapshot at render time (the bus keeps the last one) and manages
  // no bridge of its own.
  const hidden = useSignalValue("window:hidden");
  useEffect(attachClippy, []);
  // The forget boundary: the page's blur/focus transitions carry the
  // deferred clear (see lib/clippyChat).
  useEffect(attachForgetBoundary, []);
  // The parked roster rides every chat request (so the agent knows what
  // it may hand back) and the reply markers match against it — sync it
  // from the window system's retained snapshot on every change.
  useEffect(() => {
    syncParked(hidden.items, hidden.summon, hidden.empty);
  }, [hidden]);

  // The panel's links row: the last agent reply's own markers first
  // (restore + open, in the agent's order); with none, the parked
  // roster itself. Every restore here is the FULL return (summon).
  const lastReply = chat.messages[chat.messages.length - 1];
  const showLinks = !chat.busy && lastReply?.role === "clippy";
  const replyMarkers = showLinks ? (lastReply?.markers ?? []) : [];
  // The reader owns the offset: the exchange pins to the bottom only
  // while they ARE at the bottom — scrolling up mid-reply is respected
  // and no delta yanks them back down. Sending a message always snaps
  // back down (their own turn), and a freshly opened panel starts
  // pinned.
  const chatListRef = useRef<HTMLUListElement>(null);
  const pinned = useRef(true);
  const onListScroll = () => {
    const list = chatListRef.current;
    if (!list) return;
    pinned.current =
      list.scrollHeight - list.scrollTop - list.clientHeight < 24;
  };
  useEffect(() => {
    const list = chatListRef.current;
    if (!list) return;
    const last = chat.messages[chat.messages.length - 1];
    if (pinned.current || last?.role === "user")
      list.scrollTop = list.scrollHeight;
  }, [chat.messages, chat.busy]);
  useEffect(() => {
    if (chat.open) pinned.current = true;
  }, [chat.open]);

  const containerRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    /** Pointer offset inside the mascot at grab time. */
    dx: number;
    dy: number;
    /** Grab point, for the click-vs-drag threshold. */
    cx: number;
    cy: number;
    moved: boolean;
  } | null>(null);
  /** Swallowed so a drag release doesn't also fire the click action. */
  const suppressClick = useRef(false);
  /** The menu-bar drop target currently under the dragged mascot. */
  const armed = useRef<HTMLElement | null>(null);
  const [corner, setCorner] = useState<Corner>("br");
  /** True while the arrival bob (rise + fade) plays. */
  const [arriving, setArriving] = useState(false);
  /** True while the right-click startle shake plays. */
  const [jolting, setJolting] = useState(false);

  const arriveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const joltTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const arrive = () => {
    setArriving(true);
    clearTimeout(arriveTimer.current);
    arriveTimer.current = setTimeout(() => setArriving(false), ARRIVE_MS);
  };
  // Play the arrival bob on initial mount and whenever the mascot is
  // re-summoned; unmounting must not leave either timer dangling.
  useEffect(() => {
    if (visible) arrive();
    return () => {
      clearTimeout(arriveTimer.current);
      clearTimeout(joltTimer.current);
    };
  }, [visible]);

  /** Frees the container for left/top dragging. No style is touched here:
   * a plain click (including one on the open window list) must not freeze
   * the mascot at stale absolute coordinates. */
  const grab = (event: React.PointerEvent<HTMLImageElement>) => {
    const el = containerRef.current;
    if (!el) return;
    // Capture on the image itself (it owns the move/up handlers); capture
    // on the container would retarget the stream away from them.
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = el.getBoundingClientRect();
    drag.current = {
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
      cx: event.clientX,
      cy: event.clientY,
      moved: false,
    };
  };

  /** Swallows the previous armed state and highlights the new one. */
  const setArmed = (next: HTMLElement | null) => {
    if (armed.current === next) return;
    armed.current?.classList.remove("clippy-drop-active");
    next?.classList.add("clippy-drop-active");
    armed.current = next;
  };

  /** Right-click: the context menu is dismissed and Clippy JOLTS —
   * startled, he darts to the diagonally-opposite corner (the farthest
   * jump the screen offers) and does a little skid-to-a-halt shake on
   * arrival. The open chat hides with the jolt: a startled assistant
   * takes his conversation with him. Desktop gesture: the contextmenu
   * event only fires there (a long-press on touch gets the same
   * dismissal, which is fine). */
  const jolt = (event: React.MouseEvent<HTMLImageElement>) => {
    event.preventDefault();
    closeClippyChat();
    const opposite: Record<Corner, Corner> = {
      tl: "br",
      tr: "bl",
      bl: "tr",
      br: "tl",
    };
    setCorner(opposite[corner]);
    setJolting(true);
    clearTimeout(joltTimer.current);
    joltTimer.current = setTimeout(() => setJolting(false), JOLT_MS);
  };

  /** The menu-bar item with a drop-target action under the pointer, or
   * null. elementsFromPoint (plural): the captured clippy image sits on
   * top of the stack over the menu item — the search walks PAST it to
   * the link underneath. */
  const dropTargetAt = (x: number, y: number): HTMLElement | null => {
    for (const el of document.elementsFromPoint(x, y)) {
      if (!(el instanceof HTMLElement)) continue;
      const target = el.closest<HTMLElement>("[data-clippy-drop-target]");
      if (target) return target;
    }
    return null;
  };

  const follow = (event: React.PointerEvent<HTMLImageElement>) => {
    const dragState = drag.current;
    const el = containerRef.current;
    if (!dragState || !el) return;
    // If the pointerup somehow slipped through capture (retargeting hiccups
    // etc.), a buttonless move must not keep dragging the mascot along.
    if (event.pointerType === "mouse" && event.buttons === 0) {
      release();
      return;
    }
    if (!dragState.moved) {
      if (
        Math.hypot(event.clientX - dragState.cx, event.clientY - dragState.cy) >
        DRAG_THRESHOLD_PX
      ) {
        // Crossing the threshold starts the actual drag: NOW the
        // corner-anchored styles become inline absolute coordinates, so
        // the free-drag box matches where the user grabbed.
        const rect = el.getBoundingClientRect();
        dragState.dx = event.clientX - rect.left;
        dragState.dy = event.clientY - rect.top;
        Object.assign(el.style, {
          left: `${rect.left}px`,
          top: `${rect.top}px`,
          right: "auto",
          bottom: "auto",
        });
        dragState.moved = true;
      }
      return;
    }
    const clampedX = Math.min(
      Math.max(0, event.clientX - dragState.dx),
      window.innerWidth - el.offsetWidth,
    );
    const clampedY = Math.min(
      Math.max(0, event.clientY - dragState.dy),
      window.innerHeight - el.offsetHeight,
    );
    el.style.left = `${clampedX}px`;
    el.style.top = `${clampedY}px`;
    // While dragged, arm the menu-bar drop target under the pointer —
    // the highlight is the "you can let go here" affordance.
    setArmed(dropTargetAt(event.clientX, event.clientY));
  };

  const release = (event?: React.PointerEvent<HTMLImageElement>) => {
    const dragState = drag.current;
    const el = containerRef.current;
    const target = event ? dropTargetAt(event.clientX, event.clientY) : null;
    setArmed(null);
    if (!dragState || !el) return;
    drag.current = null;
    const rect = el.getBoundingClientRect();

    if (dragState.moved) {
      // Drag release: a drop-target menu item WINS over the corner snap.
      // reload-path = the reboot gag — a full document load of the
      // CURRENT page path (the SPA never reloads it on its own).
      if (target?.dataset.clippyDropTarget === "reload-path") {
        suppressClick.current = true;
        // The reboot aims at THE PREVIEW BOX — always localhost:8086,
        // never the site's own origin: the gag is "Clippy reboots the
        // page into the dev preview", wherever you dropped him from.
        window.location.assign(
          `http://localhost:8086${window.location.pathname}`,
        );
        return;
      }
      if (target?.dataset.clippyDropTarget === "render") {
        suppressClick.current = true;
        // Home is where the host is: the site lives on render.com.
        window.location.assign("https://render.com");
        return;
      }
      // Otherwise bob into the nearest of the four screen corners.
      suppressClick.current = true;
      snapToNearest(rect, el);
      arrive();
    }
  };

  /** Clears the free-drag inline box and commits the nearest corner. */
  const snapToNearest = (rect: DOMRect, el: HTMLElement) => {
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const cornerPoints: Record<Corner, [number, number]> = {
      tl: [0, 0],
      tr: [window.innerWidth, 0],
      bl: [0, window.innerHeight],
      br: [window.innerWidth, window.innerHeight],
    };
    const nearest = CORNERS.reduce((best, candidate) => {
      const [bx, by] = cornerPoints[best];
      const [cx, cy] = cornerPoints[candidate];
      return Math.hypot(cx - centerX, cy - centerY) <
        Math.hypot(bx - centerX, by - centerY)
        ? candidate
        : best;
    }, "br" as Corner);
    ["left", "top", "right", "bottom"].forEach((k) =>
      el.style.removeProperty(k),
    );
    setCorner(nearest);
  };

  if (!visible) return null;

  return (
    <div
      ref={containerRef}
      className={[
        "clippy",
        arriving && "clippy-arrive",
        jolting && "clippy-jolt",
      ]
        .filter(Boolean)
        .join(" ")}
      data-corner={corner}
    >
      {/* The chat panel masks everything the way the unhide list does:
          while it is open the bubbles wait their turn. */}
      {!listOpen && chat.open && (
        <div
          className={[
            "clippy-bubble",
            "clippy-chat-bubble",
            // The open grow: from the original sticker size to the
            // current mode's size, once per mount (each open).
            "clippy-chat-open",
            // The exit shrink: reverse of the grow, unmounting after it.
            chat.closing && "clippy-chat-closing",
            // The desktop is bare (every top-level window closed or a
            // minimized stub): the panel takes over — full-width and
            // capped at half the screen, anchored over the mascot —
            // until a window is restored and the class drops off.
            hidden.empty && "clippy-chat-full",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <ul
            ref={chatListRef}
            onScroll={onListScroll}
            className="clippy-chat"
            aria-label="Chat with Clippy"
          >
            {chat.messages.map((message, index) => {
              const isLast = index === chat.messages.length - 1;
              // Hyperlinks TRAIL the agent's reply — its own markers
              // (restore + open, in its order), or the parked roster when
              // it named none. Every restore is the FULL return (summon).
              const trailing: Array<{
                type: "restore" | "open";
                value: string;
                id?: string | undefined;
              }> =
                showLinks && isLast && message.role === "clippy"
                  ? replyMarkers.length > 0
                    ? replyMarkers.map(
                        (
                          m,
                        ): {
                          type: "restore" | "open";
                          value: string;
                          id?: string | undefined;
                        } => ({ type: m.type, value: m.value, id: undefined }),
                      )
                    : hidden.items.map((w) => ({
                        type: "restore" as const,
                        value: w.label,
                        id: w.id,
                      }))
                  : [];
              return (
                <li
                  key={index}
                  className={
                    message.role === "user"
                      ? "clippy-chat-user"
                      : "clippy-chat-clippy"
                  }
                >
                  {message.text ? (
                    <ChatMarkdown>{message.text}</ChatMarkdown>
                  ) : chat.busy && isLast ? (
                    "…"
                  ) : (
                    ""
                  )}
                  {trailing.length > 0 && (
                    <span className="clippy-chat-links">
                      {trailing.map((link, linkIndex) =>
                        link.type === "open" ? (
                          <a
                            key={linkIndex}
                            href={link.value}
                            onClick={(event) => {
                              event.preventDefault();
                              openPath(link.value);
                            }}
                          >
                            {link.value.replace(/^\//, "")}
                          </a>
                        ) : (
                          <a
                            key={linkIndex}
                            href="#"
                            onClick={(event) => {
                              event.preventDefault();
                              if (link.id) hidden.summon(link.id);
                              else restoreByLabel(link.value);
                              // Restoring through the dialog collapses
                              // the chat — the same closeClippyChat the
                              // right-click jolt uses.
                              closeClippyChat();
                            }}
                          >
                            {link.value}
                          </a>
                        ),
                      )}
                    </span>
                  )}
                </li>
              );
            })}
            {chat.messages.length === 0 && (
              <li className="clippy-chat-clippy">hi! how may I help? 👀</li>
            )}
          </ul>
          <form
            className="clippy-chat-form"
            onSubmit={(event) => {
              event.preventDefault();
              const input = event.currentTarget.elements.namedItem(
                "clippy-chat-input",
              ) as HTMLInputElement | null;
              if (!input) return;
              void sendClippyChat(input.value);
              input.value = "";
            }}
          >
            <input
              name="clippy-chat-input"
              autoComplete="off"
              disabled={chat.busy}
              aria-label="Message Clippy"
            />
            <button type="submit" disabled={chat.busy}>
              OK
            </button>
          </form>
        </div>
      )}
      {listOpen && hidden.items.length > 0 && (
        // The bubble is a wrapper carrying the speech-tail chrome; the list
        // scrolls INSIDE it, so the ::after tail stays outside the scroll
        // box (it would otherwise register as horizontal overflow and its
        // scrollbar would eat the row padding) and matches the "haha no"
        // hint bubble's design.
        <div className="clippy-bubble clippy-unhide-bubble">
          <ul className="clippy-unhide" aria-label="Hidden windows">
            {hidden.items.map((w) => (
              <li key={w.id}>
                <button onClick={() => hidden.restore(w.id)}>{w.label}</button>
              </li>
            ))}
            {hidden.items.length > 1 && (
              <li>
                {/* One click to spring everything back — the Clippy easter
                    egg's grand finale. */}
                <button
                  onClick={() =>
                    hidden.items.forEach((w) => hidden.restore(w.id))
                  }
                >
                  All
                </button>
              </li>
            )}
          </ul>
        </div>
      )}
      {!listOpen && !chat.open && bubble && (
        // ONE bubble at a time, by construction: every lib/clippy state
        // transition clears its sibling flags in the SAME committed set()
        // (offer clears saysNo, the veto clears nothing else, the hint
        // clears offering, the list masks the bubble outright) — so the
        // precedence here never renders two texts side by side.
        <div className="clippy-bubble" role="status">
          {saysNo ? (
            "haha it said no"
          ) : offering ? (
            "oh where did that go?.."
          ) : speaking ? (
            // The un-primed park reaction: the agent's streamed words
            // (empty while the wire opens — the typewriter starts).
            agentLine || "…"
          ) : (
            <>
              It looks like you're trying to close something. Try clicking one
              of the <strong>✕ close buttons</strong> on the page!
            </>
          )}
        </div>
      )}
      <img
        className="clippy-image"
        src="/Clippy.png"
        alt="Clippy"
        draggable={false}
        onPointerDown={grab}
        onPointerMove={follow}
        onPointerUp={release}
        onPointerCancel={release}
        onContextMenu={jolt}
        onClick={() => {
          if (suppressClick.current) {
            suppressClick.current = false;
            return;
          }
          // Clicking opens the chat panel — OPEN-ONLY, never a toggle:
          // rapid clicking must not be able to close it (the panel stays
          // until a further Clippy event — the burst hint, the park
          // offer — takes the attention back).
          //
          // With windows PARKED the click is a homecoming: the chat
          // opens (its pending scene = the agent's open-form commentary
          // on the missing window), the unhide list stays closed — the
          // panel's links row and ask-the-agent restoration supersede
          // it — and the burst hint stands down (no tada roll, no
          // "it looks like you're trying to close something": the
          // missing-window moment belongs to the agent). A speech
          // bubble showing keeps its moment: the hint bubble retires
          // via the veto ("haha it said no" on a ✕ press), not via
          // clicks, and the burst counter still counts every click.
          if (hidden.items.length > 0) {
            if (!chat.open) toggleClippyChat();
          } else {
            if (!bubble && !chat.open) toggleClippyChat();
            onClippyClick();
          }
        }}
      />
    </div>
  );
}
