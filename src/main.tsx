import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "xp.css/dist/98.css";
import "react-toastify/dist/ReactToastify.css";
// Fonts served from raw.githubusercontent.com instead of being packaged
// into dist/assets/: Fira Code (400;700) from the fontsource/font-files
// repo (same family name, unicode-range subsets and font-display: swap as
// the @fontsource packages this replaces), and the XP theme fonts from the
// akinevz2/XP.css submodule repo — overriding the url(fonts/converted/...)
// @font-face blocks that the stripXpFontFacePlugin removes from the
// bundled 98.css. Imported AFTER 98.css so the later @font-face
// declarations win the CSS font matching.
import "./styles/fonts-cdn.css";
import "./styles/index.css";
import { App } from "./shell/App";
import { SignalProvider } from "./lib/signals";
import { attachHistoryBookmarks } from "./lib/history";
import { attachRouterSignals } from "./shell/routerSignals";
import { attachCloseSounds } from "./window/closeSounds";
import { enablePageSlide } from "./themes/pageSlide";

document.body.classList.add("styles-loaded");
// Attach the shell's signal handlers at boot, next to the theme: the
// bus carries navigation commands, route-change notices and window
// events; handlers live here and in lib modules, not in components.
attachRouterSignals();
attachCloseSounds();
// The history bookmarker (maximized-view pushes, hash-free off-site
// bookmarks, dismissal settles) attaches at boot too: the maximized
// view's push rides the pageSlide pushState wrapper, so the owner must
// be live before any window can lift.
attachHistoryBookmarks();
// Always install the page-slide theme: its hooks drive window
// minimisation, navigation choreography and sounds. When the page is
// loaded directly ONTO a hyperlinked window target (a #hash or ?post=
// slug the route reveals), the theme starts "parked" — zero slide
// distance — so the entrance plays from nowhere and disturbs nothing
// before the reveal scrolls to the linked section. Page loads without a
// hyperlink target slide in from the top as usual; later navigations
// apply a real direction and slide as usual.
enablePageSlide();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <SignalProvider>
        <App />
      </SignalProvider>
    </BrowserRouter>
  </StrictMode>,
);
