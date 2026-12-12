/** Node-only fs walks for the served content trees (see walkPublic) and
 * the disk `read` backend of include discovery. Imported through
 * `src/renderer/node.ts` only — never by the app bundle. */

import fs from "node:fs";
import path from "node:path";
import { isSection } from "../../content/schema.ts";
import { discoverTargets, type IncludeEntry } from "../includes/resolve.ts";

/** One directory of a served tree, as the app sees it. */
export type DirEntry = {
  /** The served path ("/gallery", "/blog/archive"). */
  path: string;
  /** Every file the directory holds (dotfiles skipped) — what a
   * listing may show. */
  files: string[];
  /** The subset of `files` that are PAGES: markdown, or json holding a
   * Section. Only these resolve to post pages; the rest are raw assets. */
  pages: string[];
  /** Child directories, as their served paths. */
  dirs: string[];
};

/** A page file's raw text: the PUBLIC path ("/blog/x.md") plus its content. */
export type SourceFile = { publicPath: string; text: string };

/** Whether a file's content makes it a PAGE. Markdown always is (any
 * text wraps into a Section); a .json file is one only when it parses
 * to a Section — the window shape the content files use. A .json that
 * is merely data (a report, a snapshot) is an ordinary asset: it never
 * becomes a page, and it never makes its directory a served tree. */
export function isPageContent(name: string, text: string): boolean {
  if (/\.md$/i.test(name)) return text.trim().length > 0;
  if (!/\.json$/i.test(name)) return false;
  try {
    return isSection(JSON.parse(text));
  } catch {
    return false;
  }
}

/** isPageContent keyed by file path and mtime: the walks read a file
 * more than once per build, and json parsing is the costly part. */
const pageFiles = new Map<string, boolean>();

const isPageFile = (file: string): boolean => {
  let mtime: number;
  try {
    mtime = fs.statSync(file).mtimeMs;
  } catch {
    return false;
  }
  const key = `${file}@${mtime}`;
  let verdict = pageFiles.get(key);
  if (verdict === undefined) {
    try {
      verdict = isPageContent(file, fs.readFileSync(file, "utf8"));
    } catch {
      verdict = false;
    }
    pageFiles.set(key, verdict);
  }
  return verdict;
};

type Walk = {
  /** The directory and each subdirectory, depth-first, names sorted
   * case-insensitively for a stable module identity. */
  dirs: DirEntry[];
  /** The text of every page file below the directory. */
  sources: SourceFile[];
  /** Whether any page file lives here or below. */
  holdsPage: boolean;
};

/** Walks one directory (dotfiles and dot-directories skipped). */
function walkDir(dir: string, served: string): Walk {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    // Gone or unreadable mid-walk: nothing to serve.
    return { dirs: [], sources: [], holdsPage: false };
  }
  const files: string[] = [];
  const pages: string[] = [];
  const sources: SourceFile[] = [];
  const childDirs: string[] = [];
  const below: Walk[] = [];
  const byName = (a: string, b: string) =>
    a.toLowerCase().localeCompare(b.toLowerCase());
  for (const entry of [...entries].sort((a, b) => byName(a.name, b.name))) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) {
      childDirs.push(`${served}/${entry.name}`);
      below.push(
        walkDir(path.join(dir, entry.name), `${served}/${entry.name}`),
      );
      continue;
    }
    files.push(entry.name);
    const file = path.join(dir, entry.name);
    if (!isPageFile(file)) continue;
    pages.push(entry.name);
    sources.push({
      publicPath: `${served}/${entry.name}`,
      text: fs.readFileSync(file, "utf8"),
    });
  }
  return {
    dirs: [
      { path: served, files, pages, dirs: childDirs },
      ...below.flatMap((w) => w.dirs),
    ],
    sources: [...sources, ...below.flatMap((w) => w.sources)],
    holdsPage: pages.length > 0 || below.some((w) => w.holdsPage),
  };
}

/** The served content trees, with everything the app and the build
 * need to know about them. A tree is any top-level directory under
 * public/ holding at least one PAGE file (see isPageContent) anywhere
 * below it. There is NO list to edit: a directory becomes a tree as
 * soon as it holds a page, and stops being one when its last page
 * goes — a folder of only assets (PDFs, images, data snapshots) is
 * never served as a tree. */
export function walkPublic(publicDir: string): Walk & { trees: string[] } {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(publicDir, { withFileTypes: true });
  } catch {
    return { trees: [], dirs: [], sources: [], holdsPage: false };
  }
  const trees = entries
    .filter((e) => !e.name.startsWith(".") && e.isDirectory())
    .map((e) => e.name)
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  const walks = trees
    .map((tree) => walkDir(path.join(publicDir, tree), `/${tree}`))
    .filter((walk) => walk.holdsPage);
  return {
    trees: walks.flatMap((walk) => walk.dirs[0]?.path.slice(1) ?? []),
    dirs: walks.flatMap((walk) => walk.dirs),
    sources: walks.flatMap((walk) => walk.sources),
    holdsPage: walks.length > 0,
  };
}

/** The names of the served trees. */
export function listContentTrees(publicDir: string): string[] {
  return walkPublic(publicDir).trees;
}

/** The disk `read` backend of include discovery: reads the public file at
 * a validated include path (paths.ts owns the shape rules; this backend
 * adds the disk-side guarantees — the path must resolve inside the real
 * public root, no symlink escape). */
export function makeFsReader(publicDir: string): (p: string) => IncludeEntry {
  const publicRoot = fs.realpathSync(publicDir);
  return (p) => {
    const file = path.join(publicDir, p);
    const real = fs.realpathSync(file);
    if (!(real === publicRoot || real.startsWith(publicRoot + path.sep))) {
      throw new Error(`include target escapes public/: ${p}`);
    }
    const kind: IncludeEntry["kind"] = p.endsWith(".json") ? "json" : "md";
    return { kind, content: fs.readFileSync(file, "utf8") };
  };
}

/** The env the prerender needs for the served trees: the listed
 * directories, the raw page sources, and the include targets
 * DISCOVERED FROM THE DIRECTIVES THEMSELVES (reference-driven — no
 * directory list, no scan registry; docs/LEARNING_PLAN.md §4). */
export function collectTreeEnv(publicDir: string) {
  const { dirs, sources } = walkPublic(publicDir);
  const roots = sources
    .filter((source) => source.publicPath.endsWith(".json"))
    .map((source) => ({ path: source.publicPath, text: source.text }));
  return {
    dirs,
    sources,
    includes: discoverTargets(makeFsReader(publicDir), roots),
  };
}

/** The content date for a page's sitemap <lastmod>: the source file's
 * mtime (posts: <path>.md or <path>.json; listings: the directory
 * itself), as an ISO date. Undefined when nothing stats. */
export function blogPathDate(
  publicDir: string,
  publicPath: string,
): string | undefined {
  const base = path.join(publicDir, publicPath.replace(/^\/+/, ""));
  for (const candidate of [`${base}.md`, `${base}.json`, base]) {
    try {
      return fs.statSync(candidate).mtime.toISOString().slice(0, 10);
    } catch {
      /* try the next form */
    }
  }
  return undefined;
}
