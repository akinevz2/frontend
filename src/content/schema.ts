import type { ReactElement } from "react";

export type ThemeName =
  "experimental" | "centered" | "open" | "funny" | "figure";

/** A music/video link rendered as an embedded player (or a plain link). */
export type Embed = {
  title: string;
  url: string;
  backgroundImage?: string;
  provider?: "soundcloud";
};

/**
 * A content-file include directive: `{"include": "<path>"}` expands, at
 * load time (src/content/index.ts), into the referenced Section as a
 * nested child — JSON cannot import, so this is the "include" mechanism
 * for reusing a section across pages.
 * is the PUBLIC path of the target (leading slash, extension
 * included): a `.json` holding a Section, or an author-written `.md`
 * file wrapped as one. Targets are discovered from the directives
 * themselves (reference-driven — build/contentTargetsPlugin.ts); a
 * dangling path fails the build.
 */
export type IncludeRef = { include: string };

/** A clickable image tile with caption lines (artist profile headers). */
export type Banner = {
  banner: { image: string; href: string; lines: string[] };
};

export type Item =
  string | Section | Embed | Banner | IncludeRef | ReactElement;

/** A window as written in the JSON content files. */
export type Section = {
  heading?: string;
  content?: string | Item[] | Section;
  /** Column layout: `content:`, `left:` and `right:` each become a grid
   * column (1–3 columns; `content:` is the centre). Side by side on
   * desktop, stacked above/below on narrow screens. Empty groups are
   * dropped. Nested sub-sections inside the groups render as ordinary
   * windows — keep them OUT of the groups until the window-in-column
   * stall (see git history) is root-caused. */
  left?: Section["content"];
  right?: Section["content"];
  link?: string;
  /** The OK button's destination, when it differs from the window's
   * `link` (the title bar keeps following `link`): the projects-listing
   * cards navigate OK to the GitHub repo while the card title stays the
   * project page. */
  okLink?: string;
  theme?: ThemeName | ThemeName[];
  embed?: string;
  /** Stable permalink anchor; defaults to the numeric tree index ("0"). */
  anchor?: string;
  status?: string;
  /** Text copied by the addon "Copy" button. */
  text?: string;
  externalLink?: boolean;
  className?: string;
  /** Learning window kind (docs/LEARNING_PLAN.md §5): rendered as
   * `data-kind` on the window element. A Section field — never raw html
   * in markdown — so the sanitizer is untouched. */
  kind?: "hint" | "advice" | "reference";
  /** Lesson root opt-in (docs/LEARNING_PLAN.md §6): pure-CSS diagonal
   * reading path. Non-study pages must never set this. */
  flow?: "diagonal";
};

/** Whether a parsed .json file IS a page: a Section — a plain object
 * carrying a heading and/or content. Data files (reports, snapshots)
 * fail this and are served as ordinary assets, never as pages. The
 * items inside `content` are not inspected: nesting is validated by
 * the renderer that mounts it. */
export function isSection(value: unknown): value is Section {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const section = value as Record<string, unknown>;
  if (typeof section.heading === "string") return true;
  const { content } = section;
  return (
    typeof content === "string" || Array.isArray(content) || isSection(content)
  );
}

/** A document in src/content/projects/; every project becomes its own route. */
export type Project = {
  slug: string;
  /** Defaults to /projects/<slug>. */
  path?: string;
  title: string;
  description: string;
  github: string;
  /** ISO date (YYYY-MM-DD) the page's content was last updated — the
   * projects listing sorts on it, most recently updated first. */
  lastModified?: string;
  /** the grouping fact on the projects page: "core" = the operating
   * system repos (listed first), "system" = the submodules they
   * depend on, "web" = the older web-based projects. Defaults to
   * "web" — the group order is declared in GROUP_ORDER (index.ts). */
  group?: "core" | "system" | "web";
  content: Section;
};

export type MenuVisibility = false | "onlyHere" | "admin";

/** An entry of pages.json. `hidden` also removes it from the sitemap. */
export type Route = {
  path: string;
  title: string;
  description: string;
  page: string;
  menuLabel?: string;
  menu?: MenuVisibility;
  hidden?: boolean;
  /** Redirect: visiting `path` immediately navigates to this path+hash. */
  alias?: string;
  /** Menu bar links here instead of `path` (e.g. an in-page section anchor). */
  menuHref?: string;
  /** Set when the route's path is the ROOT of a served content tree
   * (a directory under public/ holding pages): the route is then the
   * tree's landing page, and the tree is served the "lessons" way —
   * only the page files directly in its root become pages (LessonPage),
   * deeper directories are include targets. A tree whose root has no
   * route lists its files instead. */
  tree?: "lessons";
};

export type SoundCloudTrack = {
  owner: string;
  path: string;
  title: string;
  url: string;
};

export type SoundCloudData = {
  source: string;
  generatedAt: string;
  asOfUploadingTrackCount?: number;
  trackCount: number;
  tracks: SoundCloudTrack[];
  profiles?: unknown;
};
