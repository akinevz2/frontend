import { dirListing, dirListed, findDir, treeConvention } from "@/content";
import { useSignals } from "@/lib/signals";
import { useLocation } from "react-router-dom";
import { PageWindows } from "@/window";
import { stripTrailingSlashes } from "@/lib/slashes";

/** A listed directory of a content tree (src/content/trees.ts): the
 * page is the directory's LISTING — one window naming each shown file,
 * linked to its post page or raw asset. The route exists only for
 * configured directories (resolveRoute), so an unconfigured pathname
 * renders nothing here.
 *
 * The title-bar Minimize and ✕ fold UP a level: the page's onLeave (the
 * depth-0 fold — the same wiring that returns a project page to its
 * index) navigates to the directory above, with the fold animation and
 * the navigating sounds the window system already owns. The parent is
 * the literal parent path; when that parent is a subdirectory that does
 * not list (an opted-out shelf), the fold lands on the tree's root
 * instead of a dead end. */
export const BlogDirPage = () => {
  const { pathname } = useLocation();
  // Trailing-slash landings (the host's redirect) normalize before the
  // listing lookup: "blogDirListing("<path>/")" resolves nothing.
  const dirPath = stripTrailingSlashes(pathname);
  const { dispatch } = useSignals();
  const listing = dirListing(dirPath);
  if (!listing) return null;
  const parent = dirPath.replace(/\/[^/]*$/, "") || "/";
  const parentLists =
    treeConvention(parent) !== undefined ||
    (Boolean(findDir(parent)) && dirListed(parent));
  // A fold from a tree's root leaves the tree for the site's front
  // page; a fold inside it lands on the parent, or — when the parent is
  // an opted-out shelf — on the tree's root instead of a dead end.
  const treeRoot = `/${dirPath.split("/")[1] ?? ""}`;
  const up = parentLists ? parent : parent === "/" ? "/" : treeRoot;
  return (
    <PageWindows
      content={listing}
      onLeave={() => dispatch("app:navigate", { to: up })}
    />
  );
};
