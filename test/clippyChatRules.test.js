import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_CHARS,
  MAX_HISTORY,
  asChatEvent,
  extractEvents,
  parseMarkers,
  sceneLine,
  smooth,
  stripMarkers,
  toPayload,
} from "../src/lib/clippyChatRules.ts";

test("smooth is the S-curve: pinned at the ends, slow-fast-slow between", () => {
  assert.equal(smooth(0), 0);
  assert.equal(smooth(1), 1);
  // Early: slower than linear (the floor of the curve).
  assert.ok(smooth(0.25) < 0.25);
  // Mid: exactly halfway (the smoothstep passes through the midpoint).
  assert.equal(smooth(0.5), 0.5);
  // Late: faster than linear (the steep climb toward the ceiling).
  assert.ok(smooth(0.75) > 0.75);
  // Out-of-range fractions clamp to the pinned ends.
  assert.equal(smooth(-2), 0);
  assert.equal(smooth(2), 1);
});

test("smooth rises monotonically across the ladder", () => {
  let previous = -1;
  for (let i = 0; i <= 20; i++) {
    const value = smooth(i / 20);
    assert.ok(value >= previous);
    previous = value;
  }
});

test("asChatEvent accepts only the three wire shapes", () => {
  assert.deepEqual(asChatEvent(JSON.parse('{"text":"It"}')), { text: "It" });
  assert.deepEqual(asChatEvent(JSON.parse('{"done":true,"reset":true}')), {
    done: true,
    reset: true,
  });
  // done without reset still parses; reset is simply false.
  assert.deepEqual(asChatEvent(JSON.parse('{"done":true}')), {
    done: true,
    reset: false,
  });
  assert.deepEqual(asChatEvent(JSON.parse('{"error":"x"}')), { error: "x" });
  // Anything else is noise.
  assert.equal(asChatEvent(JSON.parse('{"nope":1}')), null);
  assert.equal(asChatEvent("junk"), null);
  assert.equal(asChatEvent(null), null);
});

test("extractEvents splits complete lines and keeps the torn tail", () => {
  const first = extractEvents('{"text":"It"}\n{"text":" looks"}\n{"text":" lo');
  assert.deepEqual(first.events, [{ text: "It" }, { text: " looks" }]);
  assert.equal(first.rest, '{"text":" lo');
  // The next chunk finishes the torn line.
  const second = extractEvents(`${first.rest}ads"}\n`);
  assert.deepEqual(second.events, [{ text: " loads" }]);
  assert.equal(second.rest, "");
});

test("extractEvents drops foreign lines and skips blanks", () => {
  const { events, rest } = extractEvents(
    '\n{"text":"a"}\nnot json\n{"nope":1}\n\n{"done":true,"reset":false}\n',
  );
  assert.deepEqual(events, [{ text: "a" }, { done: true, reset: false }]);
  assert.equal(rest, "");
});

test("toPayload caps the history and truncates the new message", () => {
  const long = Array.from({ length: 30 }, (_, i) => ({
    role: "assistant",
    text: `t${i}`,
  }));
  const payload = toPayload(long, "x".repeat(MAX_CHARS + 5));
  assert.equal(payload.messages.length, MAX_HISTORY + 1);
  // The kept turns are the LAST ones (the freshest context survives).
  assert.equal(payload.messages[0].text, `t${30 - MAX_HISTORY}`);
  const last = payload.messages[payload.messages.length - 1];
  assert.equal(last.role, "user");
  assert.equal(last.text.length, MAX_CHARS);
  // The parked roster rides along (empty by default, capped when given)
  // and the page's emptiness rides as a boolean.
  assert.deepEqual(payload.parked, []);
  assert.equal(payload.pageEmpty, false);
  const parkedPayload = toPayload([], "hi", ["a".repeat(100), "b", 42], true);
  assert.equal(parkedPayload.parked.length, 2);
  assert.equal(parkedPayload.parked[0].length, 80);
  assert.equal(parkedPayload.pageEmpty, true);
});

test("sceneLine narrates the close in the bracket convention", () => {
  assert.equal(
    sceneLine("learning tree"),
    '[the visitor just closed the "learning tree" window — it went into Clippy\'s keep]',
  );
  assert.equal(
    sceneLine(undefined),
    "[the visitor just closed a window — it went into Clippy's keep]",
  );
});

test("stripMarkers hides both marker kinds from the visible reply", () => {
  assert.equal(
    stripMarkers("of course, one moment!\n\n[[restore: learning tree]]"),
    "of course, one moment!",
  );
  // Cleanup of the spacing the removal leaves behind.
  assert.equal(stripMarkers("here you go [[restore: blog]] ."), "here you go.");
  // A stream-cut partial marker never flashes.
  assert.equal(stripMarkers("one sec, [[restore: lear"), "one sec,");
  assert.equal(stripMarkers("no marker here"), "no marker here");
});

test("parseMarkers lists both kinds in order", () => {
  assert.deepEqual(
    parseMarkers(
      "pick one: [[restore: blog]] or [[open: /projects]] — [[restore: learning tree]]",
    ),
    [
      { type: "restore", value: "blog" },
      { type: "open", value: "/projects" },
      { type: "restore", value: "learning tree" },
    ],
  );
  // Empty and malformed markers are noise.
  assert.deepEqual(parseMarkers("[[restore: ]] [[what: x]]"), []);
  assert.deepEqual(parseMarkers("no markers"), []);
});
