/** Pure rules of the Clippy chat wire + friction (no DOM, no fetch) —
 * kept separate so they are testable (test/clippyChatRules.test.js). */

/** The Bedrock-backed Clippy endpoint: a Lambda Function URL streaming
 * newline-delimited JSON. CORS on the AWS side names this site's origins
 * (production + the two localhost preview ports). */
export const CLIPPY_CHAT_URL =
  "https://mpt37sjxajhezkolyzvpuml7hq0kjzfu.lambda-url.eu-west-2.on.aws/";

/** History caps mirrored from the lambda's own sanitizer: the client
 * sends the full conversation every time (Clippy is ephemeral), bounded
 * the same way the backend would trim it. */
export const MAX_HISTORY = 24;
export const MAX_CHARS = 2000;

/** The S-curve of the friction ladder (a smoothstep): 0 at rest, 1 at
 * the limit, slow-fast-slow between — the same curve the lambda maps
 * artificial latency and stall counts onto, mirrored here for the tests
 * and any client-side display of "how hooped am I". */
export const smooth = (fraction: number): number => {
  const f = Math.min(1, Math.max(0, fraction));
  return f * f * (3 - 2 * f);
};

/** One streamed line of the wire protocol, validated. */
export type ChatEvent = {
  text?: string;
  done?: boolean;
  reset?: boolean;
  error?: string;
};

/** Accepts only the three event shapes the protocol defines; anything
 * else (a foreign or corrupt line) is noise. */
export const asChatEvent = (value: unknown): ChatEvent | null => {
  if (typeof value !== "object" || value === null) return null;
  const event = value as Record<string, unknown>;
  if (typeof event.text === "string") return { text: event.text };
  if (event.done === true) return { done: true, reset: event.reset === true };
  if (typeof event.error === "string") return { error: event.error };
  return null;
};

/** Pulls every COMPLETE ndjson line out of the accumulated buffer and
 * returns the events plus the torn tail for the next chunk to finish. */
export const extractEvents = (
  buffer: string,
): { events: ChatEvent[]; rest: string } => {
  const events: ChatEvent[] = [];
  let start = 0;
  for (;;) {
    const newline = buffer.indexOf("\n", start);
    if (newline < 0) break;
    const line = buffer.slice(start, newline);
    start = newline + 1;
    if (!line.trim()) continue;
    try {
      const event = asChatEvent(JSON.parse(line));
      if (event) events.push(event);
    } catch {
      // A line that never parses is dropped; the stream continues.
    }
  }
  return { events, rest: buffer.slice(start) };
};

/** A turn as the backend sees it: clippy's replies ride as "assistant". */
export type WireTurn = { role: "user" | "assistant"; text: string };

/** The request payload for one turn: capped history + the new message,
 * both truncated the way the backend's sanitizer would — plus the parked
 * roster and the page's emptiness, so the agent knows which windows it
 * may hand back and when link-mixing is allowed. */
export const toPayload = (
  history: WireTurn[],
  text: string,
  parked: string[] = [],
  pageEmpty = false,
) => ({
  messages: [
    ...history.slice(-MAX_HISTORY),
    { role: "user" as const, text: text.slice(0, MAX_CHARS) },
  ],
  parked: parked
    .filter((label): label is string => typeof label === "string")
    .map((label) => label.slice(0, 80))
    .slice(0, 24),
  pageEmpty,
});

/** The bracket scene line a closed window narrates (the system prompt's
 * scene-event convention: brackets = something that happened on the
 * desktop, not the visitor speaking). Only ACTUAL closes narrate — the
 * refused ✕ (the canned veto) stays an agent-free moment. */
export const sceneLine = (heading?: string): string =>
  heading
    ? `[the visitor just closed the "${heading}" window — it went into Clippy's keep]`
    : "[the visitor just closed a window — it went into Clippy's keep]";

/** The agent's machine markers, parsed from a completed reply:
 * `[[restore: <label>]]` returns a parked window, `[[open: /path]]`
 * points at a site page. The client strips the markers from the visible
 * reply and honors each one in order. */
export const MARKER_RE = /\[\[(restore|open):([^\]]*)\]\]/g;

/** An UNTERMINATED marker (the stream cut mid-marker) — stripped during
 * streaming so a partial "[[restore: lear" never flashes. */
const PARTIAL_MARKER_RE = /\[\[(?:restore|open)?:?[^\]]*$/;

export type ChatMarker = { type: "restore" | "open"; value: string };

/** The reply's markers, in order. */
export const parseMarkers = (text: string): ChatMarker[] =>
  [...text.matchAll(MARKER_RE)]
    .map((m) => ({
      type: m[1] as ChatMarker["type"],
      value: (m[2] ?? "").trim(),
    }))
    .filter((marker) => marker.value.length > 0);

/** The reply text with every marker removed (complete ones and the
 * streaming tail of an in-flight one), plus the spacing cleanup. */
export const stripMarkers = (text: string): string =>
  text
    .replace(MARKER_RE, "")
    .replace(PARTIAL_MARKER_RE, "")
    .replace(/\s+([,.!?;:])/g, "$1")
    .trimEnd();
