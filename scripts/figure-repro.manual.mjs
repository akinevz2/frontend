// Manual client-render repro: the real Md pipeline + figure blockquote
// inside the real providers, rendered with react-dom/server. Run:
//   node --import tsx scripts/figure-repro.manual.mjs
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost:8086/",
  pretendToBeVisual: true,
});
for (const key of [
  "window",
  "document",
  "localStorage",
  "HTMLElement",
  "customElements",
  "getComputedStyle",
]) {
  try {
    globalThis[key] = dom.window[key];
  } catch {
    // node 22 owns some globals (navigator) — fall back to a getter.
    Object.defineProperty(globalThis, key, {
      configurable: true,
      get: () => dom.window[key],
    });
  }
}
globalThis.location = dom.window.location;
globalThis.history = dom.window.history;
dom.window.matchMedia =
  dom.window.matchMedia ??
  (() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));

const { renderToString } = await import("react-dom/server");
const { default: React } = await import("react");
const { MemoryRouter } = await import("react-router-dom");
const { SignalProvider } = await import("../src/lib/signals.tsx");
const { WindowProvider } = await import("../src/window/state.tsx");
const { Md } = await import("../src/lib/markdown.tsx");

const { readFileSync } = await import("node:fs");
const md = readFileSync(
  new URL("../public/blog/random/arm-cyberdeck.md", import.meta.url),
  "utf8",
);

const html = renderToString(
  React.createElement(
    MemoryRouter,
    null,
    React.createElement(
      SignalProvider,
      null,
      React.createElement(
        WindowProvider,
        { roots: [] },
        React.createElement(Md, null, md),
      ),
    ),
  ),
);

console.log(
  "== has figure window:",
  html.includes('data-theme="figure"') || html.includes("figure-load-hint"),
);
console.log("== has Load image:", html.includes("Load image"));
console.log("== has plain blockquote:", html.includes("<blockquote"));
console.log("== has raw img at top level:", /<img[^>]*radxa-cubie/.test(html));
console.log("== window id:", (html.match(/id="figure-[^"]*"/) || [null])[0]);
const i = html.indexOf("figure");
console.log(html.slice(Math.max(0, i - 200), i + 600));
