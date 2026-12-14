import generated from "virtual:content-trees";
import type { Route, Section } from "./schema";
import { stripTrailingSlashes } from "@/lib/slashes";

/**
 * The served content trees, and the policy of their directory listings.
 *
 * A tree is a top-level directory under public/ holding at least one
 * page file — markdown, or json that is a valid Section. Trees are
 * discovered from the filesystem (build/contentTreesPlugin.ts walks it:
 * nothing to list here), and every tree is served the same way:
 *
 * - a page file, addressed without its extension, is a POST page;
 * - a directory is a LISTING of its files and subdirectories — unless
 *   a route in pages.json sits at the tree's root: that route is then
 *   the tree's landing page (the blog's curated page, for instance);
 * - a file that is not a page keeps its own URL and is linked as-is.
 *
 * The listing policy below is authored: which file-name patterns are
 * HIDDEN from listings (the blacklist), and per-directory overrides. A
 * directory needs no entry at all: it lists automatically, minus the
 * blacklisted files. Add an override only to bend the defaults.
 */
export type DirOverride = {
  /** Replaces the default blacklist for this directory. Patterns are
   * globs over the file NAME ("*.png", "draft-*", "notes?.md"); an
   * empty array hides nothing. */
  hide?: string[];
  /** The listing window's heading; defaults to the directory's name. */
  heading?: string;
};

/** The default blacklist, applied to EVERY directory listing: binary
 * assets and working files never list. Patterns are case-insensitive
 * globs over the file name. */
export const dirDefaults: { hide: string[] } = {
  hide: [
    "*.png",
    "*.gif",
    "*.jpg",
    "*.jpeg",
    "*.webp",
    "*.svg",
    "*.avif",
    "*.ico",
    "*.mp3",
    "*.mp4",
    "*.ogg",
    "*.wav",
    "*.woff2",
  ],
};

/** Per-directory policy, keyed by the directory's served path. A
 * directory absent here takes the defaults; an override of exactly
 * `false` opts the directory OUT of listing entirely — the address
 * stays a plain asset folder (its bare URL answers 404, its files keep
 * their direct URLs). */
export const dirOverrides: Record<string, DirOverride | false> = {
  // The references folder is an asset shelf, not a post collection —
  // its PDF is linked from the blog post that cites it, and the folder
  // itself has no listing page.
  "/blog/references": false,
};

/** The generated walk: every directory of every tree. */
const directories = (
  generated as {
    directories: Array<{
      path: string;
      files: string[];
      pages: string[];
      dirs: string[];
    }>;
  }
).directories;

/* ------------------------------------------------- tree conventions
 * How a tree is served follows from the route table, never from the
 * tree's name: src/content/index.ts hands the routes over once
 * (registerRoutes), and a route whose path is a tree's root declares
 * that root's convention. Nothing here knows any directory by name. */

type TreeConvention = {
  /** The landing route's title, reused by the pages inside the tree. */
  title: string;
  /** Route field `tree`: only root-level page files are pages. */
  lessons: boolean;
};

const conventions = new Map<string, TreeConvention>();

/** Records which tree roots have a landing route. Called once by
 * src/content/index.ts, after the route table is built. */
export function registerRoutes(routes: readonly Route[]): void {
  for (const route of routes) {
    if (treeRootOf(route.path) !== route.path) continue;
    conventions.set(route.path, {
      title: route.title,
      lessons: route.tree === "lessons",
    });
  }
}

/** The tree a path sits in — its root path ("/gallery") — or undefined
 * when the first path segment names no served tree. Decoded and
 * case-insensitive, like the directory lookups. */
export function treeRootOf(pathname: string): string | undefined {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    /* keep the raw path */
  }
  const segment = stripTrailingSlashes(path).split("/")[1] ?? "";
  const root = `/${segment}`;
  return directories
    .map((dir) => dir.path)
    .find((treeRoot) => treeRoot.toLowerCase() === root.toLowerCase());
}

/** How a tree's root is served: its landing route, or undefined when
 * the root is a plain listing. */
export const treeConvention = (treeRoot: string): TreeConvention | undefined =>
  conventions.get(treeRoot);

/** Every tree served the lessons way (route field `tree`). */
export const lessonRoots = (): string[] =>
  [...conventions].filter(([, c]) => c.lessons).map(([root]) => root);

/** Whether a tree is served the lessons way (route field `tree`). */
export const lessonsTree = (treeRoot: string): boolean =>
  conventions.get(treeRoot)?.lessons === true;

/** The title and description of a listed directory's page. */
export function dirMeta(path: string): { title: string; description: string } {
  const name = path.split("/").filter(Boolean).pop() ?? path;
  const landing = conventions.get(treeRootOf(path) ?? "")?.title;
  return {
    title: landing ? `${name} | ${landing}` : name,
    description: `${name} — the files in this directory.`,
  };
}

/** The title and description of a post page. */
export function postMeta(path: string): { title: string; description: string } {
  const name = decodeURI(path).split("/").pop() ?? path;
  const landing = conventions.get(treeRootOf(path) ?? "")?.title;
  return landing
    ? { title: `${name} | ${landing}`, description: `${name} from ${landing}.` }
    : { title: name, description: `${name} — a document.` };
}

/* ------------------------------------------------------ listings */

/** A glob pattern over a file name to a matcher: * runs over any run of
 * characters (no separators — names only), ? is a single character, and
 * everything else is literal. Case-insensitive: "*.PNG" hides ".png". */
const globMatcher = (pattern: string): ((name: string) => boolean) => {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  const re = new RegExp(`^${source}$`, "i");
  return (name) => re.test(name);
};

const hiddenBy = (dirPath: string): ((name: string) => boolean)[] => {
  const override = dirOverrides[dirPath] || {};
  return (override.hide ?? dirDefaults.hide).map(globMatcher);
};

/** Whether a directory serves a listing page: every directory does,
 * unless its override is exactly false. */
export const dirListed = (path: string): boolean =>
  dirOverrides[path] !== false;

const normalized = (pathname: string): string => {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    /* keep the raw path */
  }
  return stripTrailingSlashes(path).toLowerCase();
};

/** The page files (<name>.md / <name>.json) a directory holds, by its
 * served path. Undefined when the path names no directory in the walk:
 * for an address inside a tree, that means an ancestor is missing. */
export function dirPages(path: string): string[] | undefined {
  const wanted = normalized(path);
  return directories.find((dir) => dir.path.toLowerCase() === wanted)?.pages;
}

/** The directory a pathname lists, or undefined. A tree's root with a
 * landing route never lists — its address is that route's page. */
export function findDir(pathname: string) {
  const path = normalized(pathname);
  const dir = directories.find((entry) => entry.path.toLowerCase() === path);
  return dir && conventions.has(dir.path) ? undefined : dir;
}

/** A path as a markdown link destination: each segment percent-encoded
 * (a space in a file name would otherwise end the destination and print
 * the link as literal text). */
const mdHref = (href: string): string =>
  href
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

/** A link label with markdown metacharacters escaped. */
const mdLabel = (label: string): string =>
  label
    .replace(/\\/g, "\\\\")
    .replace(/[[\]]/g, "\\$&");

/** The listing window for the directory a pathname addresses: one root
 * window (the directory's name, expanded) whose content is a markdown
 * list of the files that survive the blacklist. Page files link without
 * their extension (the router's post page embeds their file); every
 * other file links the raw file directly. Undefined when the pathname
 * addresses no directory on disk. */
export function dirListing(pathname: string): Section | undefined {
  const dir = findDir(pathname);
  if (!dir || !dirListed(dir.path)) return undefined;
  const policy = dirOverrides[dir.path] || {};
  // Child directories first — the way deeper into the tree — each a
  // plain link to that directory's own listing page. Opted-out children
  // answer 404, so they never link.
  const dirs = dir.dirs
    .filter((child) => dirListed(child))
    .map((child) => {
      const name = child.split("/").filter(Boolean).pop() ?? child;
      return `- [${mdLabel(name)}/](${mdHref(child)})`;
    });
  const hide = hiddenBy(dir.path);
  const shown = dir.files.filter(
    (file) => !hide.some((matches) => matches(file)),
  );
  const files = shown.map((file) => {
    const page = dir.pages.includes(file);
    const dot = file.lastIndexOf(".");
    const label = dot > 0 ? file.slice(0, dot) : file;
    const href = `${dir.path}/${page ? label : file}`;
    return `- [${mdLabel(label)}](${mdHref(href)})`;
  });
  return {
    heading:
      policy.heading ?? dir.path.split("/").filter(Boolean).pop() ?? dir.path,
    theme: "open",
    className: "blog-dir-listing",
    content: [...dirs, ...files].join("\n"),
  };
}
