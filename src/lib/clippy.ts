import { playLayeredAudio } from "./audio";
import { dispatchSignal, onSignal } from "./signals";
import {
  closeClippyChat,
  getClippyChatBusy,
  queueClosedScene,
  reactToClosedNow,
} from "./clippyChat";
import {
  advanceWord,
  blipRollMs,
  CLIPPY_WORD,
  createBurstCounter,
  FADE_MS,
  SUMMON_MS,
} from "./clippyRules";

export const CLIPPY_LINK = `#${CLIPPY_WORD}`;

const SESSION_KEY = "kroflmao_ui_var";
const SUMMON_AUDIO = "/yooh.mp3";
const CLICK_AUDIO = "/tada.wav";
const PAYOFF_URL = "/lol.jpg";

const BUBBLE_MS = 8_000;

export type ClippyState = {
  visible: boolean;
  bubble: boolean;
  saysNo: boolean;
  /** The unhide list is shown instead of a bubble (masks it completely). */
  listOpen: boolean;
  /** The bubble carries the post-park offer ("oh where did that go?").
   * Independent of saysNo: neither flag outlives its bubble. */
  offering: boolean;
  /** The priming for the keep flow: the veto ("haha it said no") has
   * fired at least once this session. Un-primed parks get the agent's
   * streamed reaction instead of the canned offer. */
  primed: boolean;
  /** The agent is SPEAKING into the bubble (the un-primed park
   * reaction streams here on clippy:scene). The bubble renders the
   * streamed line instead of any canned text. */
  speaking: boolean;
  /** The agent's streamed words so far ("" = still opening). */
  agentLine?: string | undefined;
};

const storedVisible = () =>
  typeof sessionStorage !== "undefined" &&
  sessionStorage.getItem(SESSION_KEY) === "1";

const PRIMED_KEY = "kroflmao_ui_primed";
const storedPrimed = () =>
  typeof sessionStorage !== "undefined" &&
  sessionStorage.getItem(PRIMED_KEY) === "1";

let state: ClippyState = {
  visible: storedVisible(),
  bubble: false,
  saysNo: false,
  listOpen: false,
  offering: false,
  primed: storedPrimed(),
  speaking: false,
};
const listeners = new Set<() => void>();
const set = (patch: Partial<ClippyState>) => {
  state = { ...state, ...patch };
  sessionStorage.setItem(SESSION_KEY, state.visible ? "1" : "0");
  sessionStorage.setItem(PRIMED_KEY, state.primed ? "1" : "0");
  listeners.forEach((l) => l());
};

export const subscribeClippy = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const getClippyState = () => state;

let audio: HTMLAudioElement | undefined;
const getAudio = () => (audio ??= new Audio(SUMMON_AUDIO));

let fullTail = false;
let wordProgress = 0;
let activeMs = 0;
let blipStart = 0;
let blipTimer: ReturnType<typeof setTimeout> | undefined;
let fadeTimer: ReturnType<typeof setInterval> | undefined;
let bubbleTimer: ReturnType<typeof setTimeout> | undefined;

const play = (volume: number) => {
  const a = getAudio();
  if (a.paused) a.currentTime = 0;
  a.volume = Math.min(1, Math.max(0, volume));
  void a.play().catch(() => undefined);
};

const silence = () => {
  if (fullTail) return;
  const a = getAudio();
  a.pause();
  a.currentTime = 0;
  a.volume = 0;
};

const clearBlip = () => {
  clearTimeout(blipTimer);
  clearInterval(fadeTimer);
  blipTimer = fadeTimer = undefined;
};

/** The summon payoff: /lol.jpg as a SCREEN EFFECT — no new tab. The
 * sheet flashes in transparent at the page centre, pulses a couple of
 * beats, then slowly fades away. The layer never takes a pointer
 * (pointer-events: none in css), so the page stays interactable the
 * whole time; the sheet preloads so a cold cache doesn't flash an
 * empty frame. */
let payoffPreload: HTMLImageElement | undefined;
const flashPayoff = () => {
  const img = (payoffPreload ??= new Image());
  img.src = PAYOFF_URL;
  const show = () => {
    if (document.querySelector(".lol-flash")) return;
    const layer = document.createElement("div");
    layer.className = "lol-flash";
    layer.setAttribute("aria-hidden", "true");
    const pic = document.createElement("img");
    pic.src = PAYOFF_URL;
    pic.alt = "";
    layer.appendChild(pic);
    document.body.appendChild(layer);
    layer.addEventListener("animationend", (event) => {
      if (event.target === pic) layer.remove();
    });
  };
  if (img.complete && img.naturalWidth > 0) {
    show();
    return;
  }
  img.onload = () => show();
  // a missing sheet is just no flash — the summon still stands
  img.onerror = () => undefined;
};

const summon = () => {
  clearBlip();
  wordProgress = 0;
  activeMs = 0;
  blipStart = 0;
  set({ visible: true });
  const a = getAudio();
  if (a.paused) a.currentTime = 0;
  a.volume = 1;
  fullTail = true;
  void a.play().catch(() => undefined);
  // The payoff takes the stage: any MAXIMIZED window steps down
  // (silent restore — no close sounds fighting the summon audio).
  // The maximized ladder raises the whole page above body-level
  // content while a backdrop exists, and the lol-flash is a body-level
  // layer: summoned from inside a maximized view (the #fuckingclippy
  // permalink path) the payoff would render buried behind it.
  for (const shell of [
    ...document.querySelectorAll<HTMLElement>(
      ".maximized-backdrop[data-window-id]",
    ),
  ].reverse()) {
    const id = shell.getAttribute("data-window-id");
    if (id) dispatchSignal("window:dismiss", { id, reveal: false });
  }
  flashPayoff();
};

/** A tap on the trigger link: a short blip that grows until the audio unlocks Clippy.
 * DEAD once the mascot is on screen: the easter egg fires once per
 * visibility (the session flag persists it), so a re-click — the
 * /contact trigger link included — replays nothing. */
export const onClippyTriggerClick = () => {
  if (state.visible) return;
  clearBlip();
  if (blipStart > 0) activeMs += Date.now() - blipStart;
  if (activeMs >= SUMMON_MS) return summon();

  blipStart = Date.now();
  play(activeMs / SUMMON_MS);
  blipTimer = setTimeout(() => {
    const a = getAudio();
    const started = Date.now();
    const from = a.volume;
    fadeTimer = setInterval(() => {
      const progress = Math.min(1, (Date.now() - started) / FADE_MS);
      a.volume = from * (1 - progress);
      if (progress < 1) return;
      clearBlip();
      activeMs = 0;
      blipStart = 0;
      a.pause();
      a.currentTime = 0;
      a.volume = 0;
      fullTail = false;
    }, 30);
  }, blipRollMs(activeMs));
};

const hint = () => {
  clearTimeout(bubbleTimer);
  // The hint is the priority UI: dismiss the unhide list and the chat
  // panel in the same atomically-committed state update so neither can
  // mask the bubble (the stray "haha it said no"/hiding interplay of the
  // flag mirrors).
  closeClippyChat();
  set({
    bubble: true,
    saysNo: false,
    offering: false,
    listOpen: false,
  });
  bubbleTimer = setTimeout(
    // saysNo dies with its bubble: a stale veto would otherwise turn every
    // later bubble into "haha it said no" (visible the moment another
    // bubble is unmasked, e.g. dismissing the reopen list).
    () =>
      set({
        bubble: false,
        saysNo: false,
        offering: false,
      }),
    BUBBLE_MS,
  );
};

/** The crunchy kick: a ✕ press while the hint bubble is displayed makes
 * Clippy refuse. listOpen lives in PUBLIC state now (single source of
 * truth — the old component-to-lib mirror was effect-synchronized and
 * could go stale, disarming the veto); the unhide list masks the bubble
 * completely, so no refusal may fire then. */
const onCrunchy = ({ refuse }: { refuse: () => void }) => {
  if (state.listOpen || !state.bubble || state.saysNo || state.offering) return;
  refuse();
  // The canned veto ALONE: "haha it said no" is instant and needs no
  // network — the refused ✕ is an agent-free moment. The agent's scene
  // reaction belongs to the window that actually closed (clippy:hid).
  // The veto is ALSO the priming: from here on, window closes park into
  // Clippy's keep (and the offer pipe-up exists to point that out).
  set({ saysNo: true, primed: true, speaking: false, agentLine: undefined });
};

/** The post-park handler: ✕ closed a window while Clippy was on screen,
 * so the window went into Clippy's keep. The closed window's heading
 * ALWAYS queues as a pending scene — the agent gets notified of the
 * close and reacts on the next interaction. The visitor-facing pipe-up
 * ("oh where did that go?..") exists only once the veto primed the keep
 * ("haha it said no" happened first); un-primed parks stay silent
 * keeps. The offer bubble follows the same lifecycle and priority
 * atomics as the hint's. */
const offer = ({ heading }: { heading?: string | undefined }) => {
  clearTimeout(bubbleTimer);
  // A further Clippy event took over: the chat panel yields (same
  // attention rule as the unhide list below).
  closeClippyChat();
  if (!state.primed) {
    // OUTSIDE the armed keep sequence: Clippy still responds — the
    // agent's reaction streams into the speech bubble right away (the
    // canned "oh where did that go?.." belongs to the primed keep,
    // which queues instead and reacts on the next interaction). A busy
    // wire defers to the queue and stays silent here.
    if (getClippyChatBusy()) {
      queueClosedScene(heading);
      return;
    }
    set({
      bubble: true,
      saysNo: false,
      offering: false,
      listOpen: false,
      speaking: true,
      agentLine: "",
    });
    reactToClosedNow(heading);
    bubbleTimer = setTimeout(
      () =>
        set({
          bubble: false,
          speaking: false,
          agentLine: undefined,
        }),
      BUBBLE_MS,
    );
    return;
  }
  queueClosedScene(heading);
  set({
    bubble: true,
    saysNo: false,
    offering: true,
    listOpen: false,
    speaking: false,
    agentLine: undefined,
  });
  bubbleTimer = setTimeout(
    () =>
      set({
        bubble: false,
        saysNo: false,
        offering: false,
        speaking: false,
        agentLine: undefined,
      }),
    BUBBLE_MS,
  );
};

const imageBurst = createBurstCounter();

/** A click on the Clippy image itself. */
export const onClippyClick = () => {
  fullTail = false;
  const a = getAudio();
  a.pause();
  a.currentTime = 0;
  a.volume = 0;
  playLayeredAudio(CLICK_AUDIO);
  if (imageBurst()) hint();
};

const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["input", "textarea", "select"].includes(target.tagName.toLowerCase()));

const onKeyDown = (event: KeyboardEvent) => {
  // Keyboard tracking is a TRIGGER: dead while the mascot is on
  // screen — typing the word again after the summon must not replay
  // the ramp or re-run the payoff.
  if (state.visible) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (isTypingTarget(event.target)) return;
  const key = event.key.toLowerCase();
  if (!/^[a-z]$/.test(key)) return;

  const step = advanceWord(wordProgress, key);
  wordProgress = step.progress;
  if (step.done) return summon();
  if (wordProgress > 0) play(wordProgress / CLIPPY_WORD.length);
  else silence();
};

const onAudioEnded = () => {
  fullTail = false;
  const a = getAudio();
  a.currentTime = 0;
  a.volume = 0;
};

// A close attempt while the bubble is actually displayed makes Clippy
// refuse. listOpen lives in PUBLIC state now (single source of truth — the
// old component-to-lib mirror was effect-synchronized and could go stale,
// disarming the veto); the unhide list masks the bubble completely, so no
// refusal may fire then.
export const toggleClippyList = () => {
  if (state.listOpen) {
    set({ listOpen: false });
    return;
  }
  // Opening the list dismisses any speech bubble — including the "haha it
  // said no" veto state — so the reopen list owns the attention; pending
  // bubble timers are cancelled alongside (the chat panel yields too).
  clearTimeout(bubbleTimer);
  closeClippyChat();
  set({
    listOpen: true,
    bubble: false,
    saysNo: false,
    offering: false,
  });
};

/** Attaches the global listeners; returns the detach function. */
export function attachClippy(): () => void {
  window.addEventListener("keydown", onKeyDown);
  const offWindowClose = onSignal("window:close", onCrunchy);
  const offHid = onSignal("clippy:hid", offer);
  const offScene = onSignal("clippy:scene", ({ line }) => {
    set({ agentLine: line });
  });
  getAudio().addEventListener("ended", onAudioEnded);
  return () => {
    window.removeEventListener("keydown", onKeyDown);
    offWindowClose();
    offHid();
    offScene();
    getAudio().removeEventListener("ended", onAudioEnded);
    clearBlip();
    activeMs = 0;
    blipStart = 0;
    fullTail = false;
    silence();
  };
}
