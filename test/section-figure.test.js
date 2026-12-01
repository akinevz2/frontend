/** The section figure's render contract (model.ts): a section whose
 * content holds exactly one "> ![alt](src)" line is a PRINTER — but its
 * prose is never the price. The text children render pre- AND
 * post-expansion; OK prints the image BESIDE them (the same
 * prose-then-figure order the SEO snapshot serves). The clobber — the
 * image replacing the prose on OK — is the regression this pins. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import React, { useEffect, useRef, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { PageWindows } from "../src/window/index.ts";
import { useWindowStore } from "../src/window/state.tsx";
import { SignalProvider } from "../src/lib/signals.tsx";

const dom = new JSDOM(
  "<!doctype html><html><body><div id='root'></div></body></html>",
  { url: "https://akinevz.com/blog/random/x", pretendToBeVisual: true },
);
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Element = dom.window.Element;
globalThis.Image = dom.window.Image;
globalThis.sessionStorage = dom.window.sessionStorage;
globalThis.location = dom.window.location;
globalThis.history = dom.window.history;
globalThis.History = dom.window.History;
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(
  dom.window,
);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(
  dom.window,
);

const PROSE =
  "To speak with a Transatlantic accent, blend crisp British consonants with open American vowels.";
const SECTION = {
  heading: "Guide for Accents",
  content: [PROSE, "> ![Guide for Accents](/images/transatlantic.png)"],
};

/** Seeds the expansion flag the OK press would (the store is the single
 * source both states read). Mount-once: a patch re-render would renew
 * `patch`'s identity and re-run an id-tracked effect forever. */
function Expand({ id, children }) {
  const { patch } = useWindowStore();
  const once = useRef(patch);
  useEffect(() => {
    once.current(id, { expanded: true });
  }, [id]);
  return children;
}

test("a section figure prints beside its prose — never instead of it", async () => {
  const container = dom.window.document.getElementById("root");
  const root = createRoot(container);
  const waitFor = async (what, probe) => {
    for (let i = 0; i < 100; i++) {
      const value = probe();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(false, `timed out waiting for ${what}`);
  };

  // Pre-expand: the prose shows, the figure does not. PageWindows owns
  // the store (it mounts its own WindowProvider), so the Expand rider
  // goes through its children slot — the same mount path LessonSummon
  // uses — or the patch lands on the WRONG store.
  root.render(h(SignalProvider, null, h(PageWindows, { content: SECTION })));
  const windowBody = await waitFor("the section window", () =>
    container.querySelector(".window"),
  );
  assert.ok(
    windowBody.textContent.includes(PROSE),
    "the prose is the pre-expand body",
  );
  assert.equal(
    container.querySelector(".figure-load-strip"),
    null,
    "the figure stays behind OK pre-expand",
  );

  // Expand: the image prints — and the prose is STILL there. The
  // clobber (children swapped for the figure) is the regression.
  root.render(
    h(
      SignalProvider,
      null,
      h(PageWindows, { content: SECTION }, h(Expand, { id: "0" })),
    ),
  );
  await waitFor("the printed figure", () =>
    container.querySelector(".figure-load-strip"),
  );
  assert.ok(
    container.querySelector(".window").textContent.includes(PROSE),
    "the prose survives the expansion — the figure prints beside it",
  );

  root.unmount();
});
