import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { DIST, PUBLIC } from "./env.ts";
import { withRouteMeta } from "./meta.ts";
import { loadRoutes, normalizeRoute, type RouteConfig } from "./routes.ts";
import {
  generateSitemap,
  routeSitemapEntry,
  treeSitemapEntry,
} from "./sitemap.ts";
import {
  generatedBlogPaths,
  injectSnapshot,
  mergeGeneratedPaths,
  snapshotFor,
  type SnapshotPages,
} from "./prerender.ts";
import { collectTreeEnv, blogPathDate } from "../src/renderer/node.ts";
import { createSeoServer } from "./prerenderServer.ts";

/**
 * dist-relative paths the skeleton generator emits for the given routes:
 * one index.html per route, a `<slug>.html` sibling for static hosts
 * (unless a hand-written `public/<slug>.html` wins over it), plus the
 * root index.html and sitemap.xml.
 *
 * Exported pure so tests can assert the generated set without touching fs.
 */
export function generatedPathsForRoutes(
  routes: RouteConfig[],
  publicSiblingExists: (slug: string) => boolean,
): string[] {
  const generated = new Set<string>(["index.html", "sitemap.xml"]);
  for (const route of routes) {
    const normalized = normalizeRoute(route.path);
    if (normalized === "/") continue; // root index.html, already included
    const slug = normalized.slice(1);
    generated.add(`${slug}/index.html`);
    if (!publicSiblingExists(slug)) {
      generated.add(`${slug}.html`);
    }
  }
  return [...generated].sort();
}

/**
 * After the bundle is written, emit one index.html per route (with that
 * route's title/description meta AND its static SEO snapshot inside
 * #root), a `<slug>.html` sibling for static hosts, one page per blog
 * post/listed directory (the same snapshot treatment — /blog/** is
 * indexable), and sitemap.xml. The SPA still boots from the same bundle
 * and REPLACES the snapshot (createRoot, not hydrateRoot).
 *
 * The snapshots render through a temporary in-memory Vite server
 * (createSeoServer) so the snapshot's content imports resolve their virtual
 * modules; the server is closed before this hook returns. No extra
 * build step, no installs, no network.
 *
 * The emitted `dist/.generated.json` lists every generated path so the
 * checksums drift gate (write-dist-checksums.mjs) can auto-mark
 * webapp-generated artifacts as mutable instead of hand-maintaining page
 * entries: any new route, project page or blog post is mutable
 * automatically.
 */
export function routeSkeletonsPlugin(): Plugin {
  return {
    name: "route-skeletons",
    apply: "build",
    async closeBundle() {
      const indexPath = path.join(DIST, "index.html");
      if (!fs.existsSync(indexPath)) return;

      const indexHtml = fs.readFileSync(indexPath, "utf-8");
      const routes = loadRoutes();
      const publicSiblingExists = (slug: string) =>
        fs.existsSync(path.join(PUBLIC, `${slug}.html`));

      // Build-time render of the static snapshots. The snapshot modules touch
      // no window/document; the interactive app is untouched. Alias
      // routes render none (their interactive page is a redirect).
      const server = await createSeoServer();
      let snapshots: SnapshotPages;
      let blogPages: SnapshotPages;
      let learningPages: SnapshotPages;
      try {
        const prerender = await server.ssrLoadModule(
          "/src/renderer/snapshot/prerender.tsx",
        );
        snapshots = prerender.routeSnapshotPages() as SnapshotPages;
        // ONE walk of public/ for every served tree: the post pages
        // and the lessons resolve the same include-discovery closure,
        // so a lesson's resources and a post's includes cannot drift
        // apart.
        const env = collectTreeEnv(PUBLIC);
        blogPages = prerender.blogSnapshotPages(env) as SnapshotPages;
        learningPages = prerender.learningSnapshotPages(env) as SnapshotPages;
      } finally {
        await server.close();
      }

      for (const route of routes) {
        const normalized = normalizeRoute(route.path);
        const base = withRouteMeta(indexHtml, route);
        const snapshot = snapshotFor(snapshots, normalized);
        const html =
          snapshot === undefined ? base : injectSnapshot(base, snapshot);

        if (normalized === "/") {
          fs.writeFileSync(indexPath, html, "utf-8");
          continue;
        }

        const slug = normalized.slice(1);
        fs.mkdirSync(path.join(DIST, slug), { recursive: true });
        fs.writeFileSync(path.join(DIST, slug, "index.html"), html, "utf-8");

        // a hand-written public/<slug>.html wins over the generated sibling
        if (!publicSiblingExists(slug)) {
          fs.writeFileSync(path.join(DIST, `${slug}.html`), html, "utf-8");
        }
      }

      // Blog and learning pages: same shell, same meta mechanism (lessons
      // also carry their TechArticle JSON-LD), snapshot inside #root.
      // Written at <path>/index.html plus a <path>.html sibling for
      // static hosts (the raw <path>.md source files keep their direct
      // URLs untouched).
      for (const page of [...blogPages, ...learningPages]) {
        const normalized = normalizeRoute(page.path);
        const html = injectSnapshot(
          withRouteMeta(indexHtml, {
            path: normalized,
            title: page.title,
            description: page.description,
            jsonld: page.jsonld ?? null,
          }),
          page.html,
        );
        const slug = normalized.slice(1);
        fs.mkdirSync(path.join(DIST, slug), { recursive: true });
        fs.writeFileSync(path.join(DIST, slug, "index.html"), html, "utf-8");
        // a hand-written public/<path>.html wins over the generated sibling
        if (!fs.existsSync(path.join(PUBLIC, `${slug}.html`))) {
          fs.writeFileSync(path.join(DIST, `${slug}.html`), html, "utf-8");
        }
      }

      // The sitemap lists exactly the pages written above: every
      // indexable route page and every tree page — one source for the
      // emitted files and their crawl list, so they cannot diverge.
      const dateOf = (pagePath: string) => blogPathDate(PUBLIC, pagePath);
      const sitemap = generateSitemap([
        ...routes.flatMap((route) => {
          const entry = routeSitemapEntry(route);
          return entry ? [entry] : [];
        }),
        ...[...blogPages, ...learningPages].map((page) =>
          treeSitemapEntry(page.path, dateOf(page.path)),
        ),
      ]);
      fs.writeFileSync(path.join(DIST, "sitemap.xml"), sitemap, "utf-8");
      fs.writeFileSync(
        path.join(DIST, ".generated.json"),
        `${JSON.stringify(
          {
            generated: mergeGeneratedPaths(
              generatedPathsForRoutes(routes, publicSiblingExists),
              generatedBlogPaths(blogPages, (pagePath) =>
                fs.existsSync(path.join(PUBLIC, `${pagePath}.html`)),
              ),
              generatedBlogPaths(learningPages, (pagePath) =>
                fs.existsSync(path.join(PUBLIC, `${pagePath}.html`)),
              ),
            ),
          },
          null,
          2,
        )}\n`,
        "utf-8",
      );
    },
  };
}
