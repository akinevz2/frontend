/**
 * Build-time content assembly for the SEO snapshots.
 *
 * Loaded ONLY through Vite's ssrLoadModule (from build/prerender.ts and
 * test/renderer-snapshot.test.js): the imports below (src/content, the bespoke
 * page builders) resolve virtual: modules that only exist inside Vite,
 * and the functions here must never be imported by the client bundle.
 *
 * Content mapping walks the SAME trees the interactive pages render:
 * the pure page builders are imported straight from src/pages (they are
 * module-level pure functions — no hooks/store access at build), so the
 * snapshot and the app cannot drift structurally.
 */
import {
  addons,
  configs,
  contacts,
  blog,
  projectPath,
  projects,
  routes,
  sections,
  dirListing,
  dirMeta,
  postMeta,
  learningLandingSection,
  lessonRoots,
  lessonsTree,
  treeConvention,
  treeRootOf,
  type Route,
  type Section,
} from "@/content";
import { buildMusic } from "@/pages/MusicPage";
import { buildProjects } from "@/pages/ProjectsPage";
import { SITEMAP } from "@/pages/SitemapPage";
import { wowContent } from "@/pages/WowPage";
import { renderSnapshotHtml } from "./snapshot.tsx";
import { mdLessonSection, mdSection, stemOf } from "../includes/mdSection.ts";
import { techArticleJsonLd } from "../meta/seo.ts";
import {
  expandSection,
  makeResolver,
  type IncludeEntry,
} from "../includes/resolve.ts";

const SITE_ORIGIN = "https://akinevz.com";

export type SnapshotPage = {
  /** The canonical URL path the page serves at (root-relative). */
  path: string;
  title: string;
  description: string;
  /** The html fragment to inject inside <div id="root">. */
  html: string;
  /** Optional per-page JSON-LD (lessons carry a TechArticle). */
  jsonld?: object;
};

/** Bespoke /resume page: the snapshot carries the page's own affordances
 * (the exact links ResumePage renders) — no copy is invented, and the
 * live iframe preview degrades to its link (crawlable as /resume.html). */
const RESUME_SNAPSHOT: Section = {
  heading: "Resume",
  content: [
    "[Open in new tab (formal design)](/documents/formal/resume.pdf)",
    "[View as PDF](/documents/resume.pdf)",
    "[View as HTML](/resume.html)",
  ],
};

/** Bespoke /404 page: mirrors NotFoundPage's window. */
const NOT_FOUND_SNAPSHOT: Section = {
  heading: "Not Found",
  content: ["That page does not exist.", "[Go home](/)"],
};

/** Route → the Section tree its page renders. Alias routes (route.alias)
 * answer null: the interactive page is a redirect there (App returns
 * Navigate before any content), so a full snapshot would be cloaking.
 * Exported for the test's drift guard. */
export function routeContent(
  route: Route,
): Section | Section[] | null | undefined {
  if (route.alias) return null;
  switch (route.page) {
    case "HomePage":
      return sections;
    case "ContactPage":
      return contacts;
    case "AddonsPage":
      return addons;
    case "ConfigsPage":
      return configs;
    case "BlogPage":
      return blog;
    case "SitemapPage":
      return SITEMAP;
    case "ProjectsPage":
      return buildProjects();
    case "MusicPage":
      return buildMusic();
    case "WowPage":
      // The "Full UI pack*" sections stay form-gated: they render only
      // after the download form verifies, so they must NOT appear in the
      // snapshot either (no cloaking).
      return wowContent;
    case "ProjectPage":
      return projects.find((p) => projectPath(p) === route.path)?.content;
    case "ResumePage":
      return RESUME_SNAPSHOT;
    case "LearningPage":
      return learningLandingSection(
        lessonRoots().find((root) => root === route.path) ?? "",
      );
    case "NotFoundPage":
      return NOT_FOUND_SNAPSHOT;
    default:
      return null;
  }
}

/** One snapshot page per (non-alias) route, in route order. */
export function routeSnapshotPages(): SnapshotPage[] {
  const pages: SnapshotPage[] = [];
  for (const route of routes) {
    const content = routeContent(route);
    if (!content) continue;
    pages.push({
      path: route.path,
      title: route.title,
      description: route.description,
      html: renderSnapshotHtml(content),
    });
  }
  return pages;
}

/* ------------------------------------------------- served content trees
 * Every page under a served tree (src/content/trees.ts) is indexable
 * like a route: each post file, each listed directory and each lesson
 * gets a real emitted html page. The build (build/routeSkeletonsPlugin)
 * walks public/ and passes the raw file contents in — the renderer
 * never touches fs.
 */

/** One directory of a tree (the walk's shape, restated here so this
 * browser-side module never imports the node-only walk). */
export type DirEntry = {
  path: string;
  files: string[];
  pages: string[];
  dirs: string[];
};

/** A raw page file: the PUBLIC path ("/blog/x.md") plus its text. */
export type SourceFile = { publicPath: string; text: string };

export type TreeEnv = {
  dirs: DirEntry[];
  sources: SourceFile[];
  /** Include targets discovered from the directives themselves
   * (reference-driven — see src/renderer/includes/resolve.ts). */
  includes: Record<string, IncludeEntry>;
};

/* The include expansion is the SHARED resolver (src/renderer/includes/
 * resolve.ts); the drift-guard test renders include-carrying routes
 * through BOTH loaders and still asserts they agree. */

/** An include target resolved to its expanded Section through the shared
 * resolver — the same resolution the app performs. */
export function targetSection(
  name: string,
  env: TreeEnv,
  ancestors: Set<string>,
): Section {
  const resolveTarget = makeResolver(env.includes);
  return expandSection(resolveTarget(name), resolveTarget, ancestors);
}

/** The page's window tree for one page file: .md files wrap as an
 * mdSection (the leading "# Heading" becomes the page's <h1>); .json
 * pages are their authored Section, includes expanded — the same shapes
 * BlogPostPage and LessonPage fetch and mount. Every source is a page
 * file already: the walk lets only markdown and valid Sections through. */
function pageSection(
  source: SourceFile,
  env: TreeEnv,
  lesson: boolean,
): Section {
  if (source.publicPath.endsWith(".json")) {
    return expandSection(
      JSON.parse(source.text) as Section,
      makeResolver(env.includes),
    );
  }
  const md = lesson ? mdLessonSection : mdSection;
  return md(stemOf(source.publicPath), source.text);
}

/** The post's URL path: the public path minus the .md/.json extension. */
const postPathOf = (source: SourceFile): string =>
  source.publicPath.replace(/\.md$|\.json$/i, "");

/** A path's page name: its last segment. */
const nameOf = (path: string): string =>
  path.split("/").filter(Boolean).pop() ?? path;

/** One snapshot page per post file and per LISTED directory of every
 * tree except the lessons trees (lessons below). A tree's root with a
 * landing route is that route's page, never a listing. Meta comes from
 * src/content/trees.ts — the same helpers the router uses, so the
 * snapshot and the app cannot drift. */
export function blogSnapshotPages(env: TreeEnv): SnapshotPage[] {
  const pages: SnapshotPage[] = [];
  for (const source of env.sources) {
    if (lessonsTree(treeRootOf(source.publicPath) ?? "")) continue;
    const path = postPathOf(source);
    pages.push({
      path,
      ...postMeta(path),
      html: renderSnapshotHtml(pageSection(source, env, false)),
    });
  }
  for (const dir of env.dirs) {
    if (treeConvention(dir.path)) continue; // the landing route's page
    const listing = dirListing(dir.path);
    if (!listing) continue; // opted-out directory: no listing page
    pages.push({
      path: dir.path,
      ...dirMeta(dir.path),
      html: renderSnapshotHtml(listing),
    });
  }
  return pages;
}

/** One snapshot page per lesson (with its TechArticle JSON-LD): the
 * page files directly in a lessons tree's root, .md files wrapped
 * through the lesson convention (hint:/advice:/ref: → nested windows).
 * Deeper files of that tree are include targets, never pages. */
export function learningSnapshotPages(env: TreeEnv): SnapshotPage[] {
  const pages: SnapshotPage[] = [];
  for (const treeRoot of lessonRoots()) {
    const landing = treeConvention(treeRoot);
    if (!landing) continue;
    for (const source of env.sources) {
      const inside = source.publicPath.startsWith(`${treeRoot}/`);
      const atRoot =
        inside &&
        !postPathOf(source)
          .slice(treeRoot.length + 1)
          .includes("/");
      if (!atRoot) continue;
      const path = postPathOf(source);
      const section = pageSection(source, env, true);
      pages.push({
        path,
        title: `${nameOf(path)} | ${landing.title}`,
        description: `${nameOf(path)} — a lesson from ${landing.title}.`,
        html: renderSnapshotHtml(section),
        jsonld: techArticleJsonLd({
          heading: section.heading ?? nameOf(path),
          url: new URL(path, SITE_ORIGIN).toString(),
        }),
      });
    }
  }
  return pages;
}
