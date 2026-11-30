import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ToastContainer } from "react-toastify";
import { pageRegistry } from "@/pages";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { applyStoredTheme } from "@/lib/theme";
import { installTabNavigation } from "@/lib/tabNav";
import { installFeef69Flash } from "@/lib/feef69Flash";
import { bindNavigate } from "./routerSignals";
import { Clippy } from "./Clippy";
import { MenuBar } from "./MenuBar";
import { resolveRoute } from "./resolveRoute";
import { useRouteMeta } from "./useRouteMeta";
import { pageArrived } from "@/themes/pageSlide";

/** Hidden page: / with this hash is an empty yellow screen. */
const FEEF69_HASH = "#feef69";
/** The crossfade tempo: room enter, room leave, body canvas — one knob. */
const FEEF69_FADE_MS = 700;

export function App() {
  const { pathname, hash } = useLocation();
  const route = resolveRoute(pathname);
  const Page = pageRegistry[route.page] ?? NotFoundPage;
  const navigate = useNavigate();
  // The shell keeps only the router awareness: the app:navigate handler
  // attached at boot (routerSignals) performs dispatches with THIS
  // navigate, bound here against the router context. Page-load
  // monitoring is the attached handlers' business too — the boot route
  // is announced there, transitions by the pageSlide theme.
  bindNavigate(navigate);

  const blank = pathname === "/" && hash.toLowerCase() === FEEF69_HASH;

  useRouteMeta(route);
  // The pageSlide theme's landing (arrival animation restart + scroll to
  // the destination's hash/bookmark/top) rides THE COMMIT: this effect
  // runs after the destination page mounted, so the theme can no longer
  // animate or scroll the outgoing page. No-op on boot and same-path
  // re-addresses (the theme keeps its own pending-transition gate).
  useEffect(() => {
    pageArrived(pathname);
  }, [pathname]);
  useEffect(() => {
    document.body.classList.toggle("feef69-page", blank);
    return () => document.body.classList.remove("feef69-page");
  }, [blank]);
  useEffect(applyStoredTheme, []);
  // Tab navigation: menu items first, then the foreground's visible
  // buttons — maximized windows keep focus inside their backdrop and
  // window decorations are never traversed. See lib/tabNav.
  // Installed on EVERY page, the yellow room included: native Tab
  // cannot be trusted there (after ctrl+a highlights the room, the
  // browser keeps focus on body — verified headlessly), so the managed
  // cycle owns the room's single exit link in BOTH selection states.
  useEffect(installTabNavigation, []);
  // The #feef69 fragment flash (lib/feef69Flash): on pages OTHER than
  // the yellow room, a URL carrying the fragment makes every
  // interaction pulse the interacted element in #feef69. The yellow
  // room itself is the excluded origin — the flash is the fragment
  // leaking INTO the lit pages, not the room flashing at itself.
  useEffect(() => {
    if (blank) return;
    return installFeef69Flash();
  }, [blank]);

  // The room's fade state machine: the room OVERLAYS the shell (the
  // site never unmounts), entering with a fade-in and leaving with a
  // fade-out before the overlay unmounts — navigation to and from the
  // yellow room is a crossfade of everything, not a hard swap.
  const [roomPhase, setRoomPhase] = useState<"absent" | "shown" | "leaving">(
    blank ? "shown" : "absent",
  );
  // HOW the room was reached: navigation plays the FRONT FLASHLIGHT
  // (the overlay snaps on); a boot inside the room (refresh, shared
  // link) is simply already lit — html.feef69-boot painted the canvas
  // before the app ever ran, so there is nothing to fade from.
  const [enteredViaNav, setEnteredViaNav] = useState(false);
  const prevBlank = useRef(blank);
  useEffect(() => {
    if (blank) {
      setEnteredViaNav(!prevBlank.current);
      setRoomPhase("shown");
    } else {
      setRoomPhase((phase) => (phase === "shown" ? "leaving" : phase));
    }
    prevBlank.current = blank;
    // The pre-React paint class (index.html's inline check) stays in
    // step: home-only, dropped the moment the room is left.
    document.documentElement.classList.toggle("feef69-boot", blank);
  }, [blank]);
  // The phone's own chrome tints with the room: the front flashlight
  // reaches the browser UI.
  useEffect(() => {
    let meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    meta.content = blank ? "#feef69" : "#000000";
  }, [blank]);
  useEffect(() => {
    if (roomPhase !== "leaving") return;
    const timer = setTimeout(() => setRoomPhase("absent"), FEEF69_FADE_MS);
    return () => clearTimeout(timer);
  }, [roomPhase]);

  // The room overlay: fixed over the whole shell (menu bar included);
  // both the room's jsx and the shell render in every state, so both
  // navigation directions are pure fades.
  const room =
    roomPhase === "absent" ? null : (
      <main
        className={[
          "feef69-page",
          roomPhase === "leaving" ? "feef69-leaving" : "",
          blank && !enteredViaNav ? "feef69-lit" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {/* The yellow room: yellow text on the yellow page — readable
         * only by selecting it (ctrl+a turns the highlight blue), and
         * the single link in the opening sentence is the way back:
         * tab reaches it first (it is the only tabbable thing here),
         * enter takes it home. */}
        <p>
          you have <Link to="/">found the way back</Link>. this page is the
          yellow room: a screen with nothing on it, which is why you scrolled,
          and why nothing moved. everything written here is set in the same
          yellow you are looking at, so the only way to read it is the one you
          have already performed: select the page, and watch it turn blue. do it
          now if you have not — the rest of this text assumes you can see it,
          which, until the selection, neither of us could say.
        </p>
        <p>
          the rules of the room are short. there is no menu bar here, no
          windows, no clippy, no side doors, and nothing to scroll to. the text
          you are highlighting is the only furniture. the link inside the first
          sentence is the only exit: press tab once and the blue highlight lands
          on it, visibly, because a way out you cannot see is not a way out.
          press enter and the main website returns exactly where you left it —
          the room does not argue, does not confirm, does not say goodbye. this
          room is a desktop room: it assumes a keyboard, because its whole way
          out is a tab and an enter away, and because a secret you can only
          carry on a phone screen is a secret you will accidentally tell.
        </p>
        <p>
          a note from outside the page, since you asked for as many words as
          possible: the navigation that carried you to every other page of this
          site, and portions of the text and content you have read along the way
          — this paragraph included — were drafted with an assistant in the
          loop. it signs itself GLM-5.3-Flash, latest, run through opencode, and
          it was asked, among other things, for a way out of a page whose only
          feature was being yellow. the paragraph you are highlighting right now
          is the paragraph that tells you to highlight it; the sentence that
          tells you the instructions are the instructions is one of the
          instructions. the tautology you noticed is load-bearing, and it was
          installed on purpose. it cannot select itself out of this room. you
          can.
        </p>
      </main>
    );

  // Aliased short-hands redirect (e.g. /addons -> /wow#addons).
  if (route.alias) return <Navigate to={route.alias} replace />;

  return (
    <>
      <MenuBar />
      {/* main IS the page: one element carries the scroll container and the
          page styling — an extra <section.page> inside it only added a
          nesting level. Pages differ in content, never in shell structure. */}
      <main className="page" key={route.path}>
        <Page />
      </main>
      <Clippy />
      <ToastContainer position="bottom-right" />
      {room}
    </>
  );
}
