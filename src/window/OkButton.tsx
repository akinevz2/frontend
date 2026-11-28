import { useSignals } from "@/lib/signals";
import { hasContent, type WindowNode } from "./model";
import { useWindowStore } from "./state";

/** OK follows the window's link if it has one, otherwise expands the
 * window. The destination is the section's okLink when it names one
 * (the title bar keeps following `link`), the link itself otherwise.
 * The OK middleware is all signals with no callback threading:
 * on the maximized rail a link-less window MINIMIZES AND REVEALS
 * (window:minimize plays the click + slide-off, window:reveal expands
 * the section inline), an inline linked window whose section carries no
 * content of its own lifts the maximized view on its first press
 * (window:maximize), and once maximized the press passes through to the
 * link below. A linked window with content navigates directly. */
export function OkButton({ node }: { node: WindowNode }) {
  const { flagsOf, expand, remember } = useWindowStore();
  const { dispatch } = useSignals();
  // The store's flags arrive through context, so this component re-renders
  // on every flag change and the aria state stays live.
  const expanded = Boolean(flagsOf(node.id).expanded);
  // Expanding a link-less window reveals its content: announce the state
  // and point at the window (its DOM id is the model id — the same anchor
  // permalinks address). Linked windows navigate instead — no toggle.
  const ariaProps = node.link
    ? {}
    : { "aria-expanded": expanded, "aria-controls": node.id };

  const onClick = () => {
    const maximized = flagsOf(node.id).maximized;
    // OK's destination: the section's okLink when it names one, the
    // window's link otherwise (see the header comment).
    const link = node.okLink ?? node.link;
    if (maximized && !link) {
      // The maximized rail's OK on a link-less window: the minimize
      // choreography (click + slide-off) takes the view down, then the
      // section reveals inline — the OK button IS the back-out gesture.
      dispatch("window:minimize", { id: node.id });
      dispatch("window:reveal", { id: node.id, descendants: "direct" });
      return;
    }
    // OK middleware: intercept the first press on a linked window whose
    // section carries no content of its own (hasContent): it opens the
    // maximized view rather than leaving the page. A link-section WITH
    // content navigates directly — the maximized view would only frame
    // what the reader already has inline. Once the window IS maximized
    // (a permalink landing also does that even content-free), the press
    // falls through to the navigation.
    if (link && !maximized && !hasContent(node)) {
      dispatch("window:maximize", { id: node.id });
      return;
    }
    // OK revealing a section never rewrites the URL-hash: the maximized
    // view's push owns the URL while a window is up, and the off-site
    // departure bookmarks its window into the entry's STATE instead.
    if (!link) {
      expand(node.id);
      return;
    }
    if (/^https?:/.test(link) || node.externalLink || /\.\w+$/.test(link)) {
      // Leaving the site: bookmark this window into the history entry's
      // state (history:remember) — the entry stays HASH-FREE, so
      // returning via back, the external page or a reload lands on the
      // section revealed and scrolled to (the store resolves the
      // bookmark), never re-maximized.
      remember(node.id);
      window.location.assign(link);
    } else {
      // Internal navigation is a signal: the shell's handler performs
      // the route change, so the window system stays router-free. The
      // bookmark rides FIRST — the router's push below makes the
      // DESTINATION entry current, and only the leaving entry can take
      // the section's bookmark (the same contract the external branch
      // and the capture-phase link listener run on).
      remember(node.id);
      dispatch("app:navigate", { to: link });
    }
  };

  return (
    <button data-window-id={node.id} onClick={onClick} {...ariaProps}>
      OK
    </button>
  );
}
