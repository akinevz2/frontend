import {
  treeConvention,
  dirListed,
  dirMeta,
  dirPages,
  findDir,
  lessonsTree,
  postMeta,
  treeRootOf,
  learningLessonExists,
  routes,
  type Route,
} from "@/content";
import { stripEdgeSlashes, stripTrailingSlashes } from "@/lib/slashes";

export const NOT_FOUND = routes.find((r) => r.path === "/404") as Route;

/** Mirrors the legacy site: decode, drop .html / index / trailing slash, lowercase. */
export function normalizePath(pathname: string): string {
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
  path = path.replace(/\/index(\.html)?$/i, "").replace(/\.html$/i, "");
  path = `/${stripEdgeSlashes(path)}`;
  const lower = path.toLowerCase();
  return routes.some((r) => r.path === lower) ? lower : path;
}

/** Known asset extensions; anything else under a content tree is
 * treated as a page address (a post or a directory listing). */
const ASSET =
  /\.(md|html?|txt|xml|json|css|js|pdf|png|jpe?g|gif|webp|svg|ico|avif|mp3|mp4|ogg|wav|woff2?)$/i;

/** Any extension-less content-tree URL is a post page; the file itself
 * is + .md (or .json). */
function documentRoute(pathname: string): Route {
  return {
    path: pathname,
    ...postMeta(pathname),
    page: "BlogPostPage",
    hidden: true,
  };
}

export function resolveRoute(pathname: string): Route {
  const path = normalizePath(pathname);
  // Which content tree the address sits in (src/content/blogDirs.ts):
  // every top-level public/ directory holding at least one .md/.json
  // file is a tree, with no list to edit.
  const tree = treeRootOf(path);
  const isRoot = path === tree;
  // A tree's root with a landing route is that route's page.
  const landing = isRoot && treeConvention(tree) !== undefined;
  if (tree && !landing && !ASSET.test(path)) {
    // A lessons tree addresses LESSONS: only a page file directly in
    // the tree's root is one — anything deeper is an include target,
    // and a missing file is a 404, never a blind ".md" fetch.
    if (lessonsTree(tree)) {
      if (!learningLessonExists(path)) return NOT_FOUND;
      const name = decodeURI(pathname).split("/").pop() ?? pathname;
      return {
        // The NORMALIZED path — the lesson page addresses "<path>.md".
        path,
        title: `${name} | ${treeConvention(tree)?.title}`,
        description: `${name} — a lesson from ${treeConvention(tree)?.title}.`,
        page: "LessonPage",
        hidden: true,
      };
    }
    // Every other tree address resolves against the filesystem walk
    // (build/contentTreesPlugin.ts), in order:
    // 1. a directory → its listing page (or 404 when opted out);
    // 2. a page file (<base>.md or <base>.json) → its post page;
    // 3. neither → 404 — never whatever the server's SPA fallback
    //    hands back (the site inside itself).
    const dir = findDir(path);
    if (dir) {
      if (!dirListed(dir.path)) return NOT_FOUND;
      // The NORMALIZED path: the raw pathname may carry a trailing
      // slash (a redirect lands browsers on it) — the page components
      // address their files with it verbatim, and "<path>/.md" 404s.
      return { path, ...dirMeta(dir.path), page: "BlogDirPage", hidden: true };
    }
    const parent = stripTrailingSlashes(path).replace(/\/[^/]*$/, "") || "/";
    const base = path.split("/").pop() ?? "";
    const pages = dirPages(parent);
    // The parent of any tree address is the tree root or a walk-known
    // subdirectory; an unknown parent means a missing ancestor — 404.
    if (!pages?.includes(`${base}.md`) && !pages?.includes(`${base}.json`))
      return NOT_FOUND;
    return documentRoute(path);
  }
  const route = routes.find((r) => r.path === path);
  return route ?? NOT_FOUND;
}
