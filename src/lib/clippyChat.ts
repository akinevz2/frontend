import {
  CLIPPY_CHAT_URL,
  MAX_CHARS,
  MAX_HISTORY,
  extractEvents,
  parseMarkers,
  sceneLine,
  stripMarkers,
  toPayload,
  type ChatMarker,
} from "./clippyChatRules";
import { dispatchSignal } from "./signals";

/** The chat store: the panel's state lives here (the component reads it
 * through useSyncExternalStore), while the veto-moment reactions ride
 * the signal bus back to lib/clippy — one direction of data per channel,
 * no import cycle. */

export type ChatMessage = {
  role: "user" | "clippy";
  text: string;
  /** The machine markers the reply carried (restore/open), parsed at
   * completion — the links row renders them, the visible text hides
   * them. */
  markers?: ChatMarker[];
};
export type ChatState = {
  open: boolean;
  /** A request is in flight (the send row disables meanwhile). */
  busy: boolean;
  /** The panel is playing its exit shrink (unmounts after it). */
  closing: boolean;
  messages: ChatMessage[];
};

let state: ChatState = {
  open: false,
  busy: false,
  closing: false,
  messages: [],
};
const listeners = new Set<() => void>();
const set = (patch: Partial<ChatState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export const subscribeClippyChat = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const getClippyChatState = () => state;
export const getClippyChatBusy = () => state.busy;

/* ── the forget boundary ────────────────────────────────────────────────
 * A reply carrying the token "forget" does NOT clear the chat: the
 * conversation — everything before the forget included — stays on
 * screen. The clear lands at the NEXT page-visibility boundary: the
 * PAGE leaves the visible view (tab switch, minimize, occlusion) and
 * comes back. Window blur/focus does NOT count — clicking another app
 * window while the site stays on screen is still viewing the page, and
 * an armed forget must not fire there. Until the boundary, the visitor
 * keeps reading the very conversation that was forgotten. */
let forgetArmed = false;
let pageLeft = false;

/** Arms the boundary clear when a reply says forget. The word is
 * RESERVED for the visitor's erase-ask: negated idioms ("don't forget
 * to DM", "never forget the handle") must not arm the boundary. */
const FORGET_RE =
  /(?<!\b(?:don't|do not|never|not|won't|will not|can't|cannot|no)\s+(?:\w+\s+){0,2})\bforget\b/i;
const armForget = (line: string) => {
  if (FORGET_RE.test(line)) forgetArmed = true;
};

/** The clear fires on RETURNING to a visible page after the page left
 * the visible view — never while the visitor is looking at it. */
export const attachForgetBoundary = (): (() => void) => {
  const visibility = () => {
    if (document.hidden) {
      pageLeft = true;
      return;
    }
    if (!forgetArmed || !pageLeft) return;
    forgetArmed = false;
    pageLeft = false;
    history = [];
    set({ messages: [] });
  };
  document.addEventListener("visibilitychange", visibility);
  return () => document.removeEventListener("visibilitychange", visibility);
};

/** The conversation the backend sees — clippy's turns ride as
 * "assistant". Clippy is ephemeral: this dies with the page, exactly
 * like his office 97 memory. */
let history: { role: "user" | "assistant"; text: string }[] = [];

/** The parked-window roster, synced from the window system's retained
 * signal (Clippy.tsx syncs on every roster snapshot). The roster rides
 * every request so the agent knows what it may hand back; markers in a
 * reply are matched against it; and the page's emptiness tells the
 * agent when it may mix restoration links with page links. */
let parkedItems: { id: string; label: string }[] = [];
let summonById: (id: string) => void = () => undefined;
let pageEmpty = false;

export const syncParked = (
  items: ReadonlyArray<{ id: string; label: string }>,
  summon: (id: string) => void,
  empty: boolean,
) => {
  parkedItems = items.map(({ id, label }) => ({ id, label }));
  summonById = summon;
  pageEmpty = empty;
};

/** Matches a marker's label against the parked roster: exact
 * (case-insensitive) first, then containment either way — the agent is
 * told to copy labels exactly, but a paraphrase still finds its window. */
const pickRestore = (label: string): string | undefined => {
  const want = label.toLowerCase();
  if (!want) return undefined;
  const exact = parkedItems.find((p) => p.label.toLowerCase() === want);
  if (exact) return exact.id;
  const partial = parkedItems.find(
    (p) =>
      p.label.toLowerCase().includes(want) ||
      want.includes(p.label.toLowerCase()),
  );
  return partial?.id;
};

/** Honors a reply's markers in order: restore markers summon their
 * parked window (the FULL return), open markers navigate the SPA. */
const honorMarkers = (line: string) => {
  for (const marker of parseMarkers(line)) {
    if (marker.type === "open") {
      openPath(marker.value);
    } else {
      restoreByLabel(marker.value);
    }
  }
};

/** A restore link's click handler: the label matches the parked roster
 * (exact case-insensitive, then containment) and the window gets the
 * FULL return — open, un-minimized, lineage re-expanded. */
export const restoreByLabel = (label: string) => {
  const id = pickRestore(label);
  if (id) summonById(id);
};

/** An open link's click handler: only real site paths navigate (the
 * agent is told to use them; a hallucinated URL must not). */
export const openPath = (path: string) => {
  if (path.startsWith("/")) dispatchSignal("app:navigate", { to: path });
};

/** A window ACTUALLY closed while Clippy was watching (the park): the
 * canned offer bubble ("oh where did that go?..") is the whole park-time
 * show — NO backend call. The closed window's heading queues as a
 * pending scene instead, and flushes on the NEXT interaction with the
 * assistant: opening the panel streams the reaction as its opening
 * line, or the next sent message carries the scene in its payload so
 * the reply reacts first, then answers. The refused ✕ (the veto) never
 * queues anything — that moment stays canned. */
let pendingScenes: string[] = [];

export const queueClosedScene = (heading?: string) => {
  pendingScenes.push(sceneLine(heading));
  if (pendingScenes.length > 3) pendingScenes.shift();
};

/** The un-primed park: Clippy responds RIGHT AWAY — the agent's
 * reaction streams into the speech bubble on the clippy:scene signal
 * (the canned "oh where did that go?.." belongs to the primed keep,
 * which queues instead and reacts on the next interaction). The
 * exchange still remembers its turn, honors markers and the forget
 * arm; a busy wire defers to the queue. */
export const reactToClosedNow = (heading?: string) => {
  if (state.busy) {
    queueClosedScene(heading);
    return;
  }
  const scene = sceneLine(heading);
  set({ busy: true });
  void (async () => {
    try {
      let line = "";
      const reset = await exchange(
        toPayload(
          history,
          scene,
          parkedItems.map((p) => p.label),
          pageEmpty,
        ),
        (delta) => {
          line += delta;
          dispatchSignal("clippy:scene", { line: stripMarkers(line) });
        },
      );
      rememberTurn(scene, stripMarkers(line));
      honorMarkers(line);
      armForget(line);
      if (reset) history = [];
    } catch {
      // The bubble retires on its own timer; nothing to repair.
    } finally {
      set({ busy: false });
    }
  })();
};

/** The pending scenes flush into ONE exchange: the agent reacts to the
 * closed window(s) as the panel's opening line. Markers in the reaction
 * are honored like any reply. A failure leaves nothing to repair — the
 * canned offer already did the job. */
const flushPendingScene = async () => {
  const scene = pendingScenes.join("\n");
  pendingScenes = [];
  set({
    busy: true,
    messages: [...state.messages, { role: "clippy", text: "" }],
  });
  try {
    let line = "";
    const reset = await exchange(
      toPayload(
        history,
        scene,
        parkedItems.map((p) => p.label),
        pageEmpty,
      ),
      (delta) => {
        line += delta;
        set({
          messages: [
            ...state.messages.slice(0, -1),
            { role: "clippy", text: stripMarkers(line) },
          ],
        });
      },
    );
    rememberTurn(scene, stripMarkers(line));
    honorMarkers(line);
    armForget(line);
    const markers = parseMarkers(line);
    if (markers.length > 0)
      set({
        messages: [
          ...state.messages.slice(0, -1),
          { role: "clippy", text: stripMarkers(line), markers },
        ],
      });
    // The reset is a CONTEXT boundary only: the transcript stays.
    if (reset) history = [];
  } catch {
    // The canned offer already showed; nothing to repair.
  } finally {
    set({ busy: false });
  }
};

export const toggleClippyChat = () => {
  const open = !state.open;
  set({ open });
  // Opening the panel IS an interaction with the assistant: a pending
  // park scene reacts right here, as the panel's opening line.
  if (open && pendingScenes.length > 0 && !state.busy) void flushPendingScene();
};

/** A further Clippy event (the burst hint, the park offer, the unhide
 * list) takes the attention back: the panel yields. The click handler
 * never calls this — rapid clicking must not be able to close it. The
 * hide is animated: the panel shrinks back to the sticker box (the
 * reverse of the open grow) and unmounts after it. */
let closeTimer: ReturnType<typeof setTimeout> | undefined;
export const closeClippyChat = () => {
  if (!state.open || state.closing) return;
  clearTimeout(closeTimer);
  set({ closing: true });
  closeTimer = setTimeout(() => set({ open: false, closing: false }), 90);
};

const decoder = new TextDecoder();

/** Streams one exchange over the Function URL. Returns the final reset
 * flag; throws on transport failure or a wire {"error"} event. */
const exchange = async (
  payload: { messages: unknown },
  onDelta: (delta: string) => void,
): Promise<boolean> => {
  const response = await fetch(CLIPPY_CHAT_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // The friction jar rides on this: the lambda mints and verifies the
    // signed usage cookie over the cross-origin stream.
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!response.body) throw new Error("no stream");
  const reader = response.body.getReader();
  let buffer = "";
  let reset = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { events, rest } = extractEvents(buffer);
    buffer = rest;
    for (const event of events) {
      if (event.error) throw new Error(event.error);
      if (event.text) onDelta(event.text);
      if (event.done) reset = event.reset === true;
    }
  }
  return reset;
};

const rememberTurn = (userText: string, clippyText: string) => {
  history = [
    ...history,
    { role: "user" as const, text: userText },
    { role: "assistant" as const, text: clippyText },
  ].slice(-MAX_HISTORY);
};

export const sendClippyChat = async (raw: string) => {
  const text = raw.trim().slice(0, MAX_CHARS);
  if (!text || state.busy) return;
  // A pending park scene rides the visitor's message: the reply reacts
  // to the closed window first, then answers. The scene is narration —
  // it never shows as a visitor line, it just flavors this turn.
  const scenePrefix =
    pendingScenes.length > 0 ? `${pendingScenes.join("\n")}\n\n` : "";
  pendingScenes = [];
  set({
    busy: true,
    messages: [
      ...state.messages,
      { role: "user", text },
      { role: "clippy", text: "" },
    ],
  });
  try {
    let line = "";
    const reset = await exchange(
      toPayload(
        history,
        `${scenePrefix}${text}`,
        parkedItems.map((p) => p.label),
        pageEmpty,
      ),
      (delta) => {
        line += delta;
        // The markers are for the machine: the visible reply never
        // shows them (a stream-cut partial marker never flashes).
        set({
          messages: [
            ...state.messages.slice(0, -1),
            { role: "clippy", text: stripMarkers(line) },
          ],
        });
      },
    );
    rememberTurn(text, stripMarkers(line));
    honorMarkers(line);
    armForget(line);
    // The reply's markers ride the message: the links row renders them
    // (restore + open, in the agent's own order).
    const markers = parseMarkers(line);
    if (markers.length > 0)
      set({
        messages: [
          ...state.messages.slice(0, -1),
          { role: "clippy", text: stripMarkers(line), markers },
        ],
      });
    // The contact-funnel reply closes its own CONTEXT: the wire said
    // reset, so the agent loses access to the preceding turns on the
    // next request — the TRANSCRIPT stays on screen. The reset is a
    // context boundary, not a window wipe.
    if (reset) history = [];
  } catch (error) {
    // The turn failed: the panel shows why, and nothing is remembered —
    // a half-heard exchange is not a turn Clippy should hold onto.
    set({
      messages: [
        ...state.messages.slice(0, -1),
        {
          role: "clippy",
          text:
            error instanceof Error
              ? error.message
              : "clippy tripped over the wire",
        },
      ],
    });
  } finally {
    set({ busy: false });
  }
};
