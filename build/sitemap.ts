import { SITE_ORIGIN } from "./env.ts";
import { escapeHtml, normalizeRoute, type RouteConfig } from "./routes.ts";

const PRIORITY: Record<string, string> = {
  "/": "1.0",
  "/sitemap": "0.9",
  "/music": "0.1",
  "/blog": "0.1",
};
const HOURLY = new Set(["/", "/sitemap", "/music", "/blog"]);

export type SitemapEntry = {
  /** The canonical URL path (root-relative). */
  path: string;
  /** ISO date; today's date when absent. */
  lastmod?: string | undefined;
  changefreq?: "hourly" | "daily" | "monthly";
  priority?: string;
};

/** A route as a sitemap entry, or undefined when it must not be listed:
 * an alias (its page only redirects), the 404 page, and a route marked
 * `hidden` (which, by the pages.json contract, hides it from the
 * sitemap as well as the menu). */
export function routeSitemapEntry(
  route: RouteConfig,
): SitemapEntry | undefined {
  if (route.alias || route.hidden || normalizeRoute(route.path) === "/404")
    return undefined;
  return {
    path: route.path,
    lastmod: route.lastModified,
    changefreq: HOURLY.has(normalizeRoute(route.path)) ? "hourly" : "daily",
    priority: PRIORITY[normalizeRoute(route.path)] ?? "0.7",
  };
}

/** A page of a served content tree (a post, a directory listing, a
 * lesson) as a sitemap entry: every emitted page is listed. */
export function treeSitemapEntry(
  path: string,
  lastmod: string | undefined,
): SitemapEntry {
  return { path, lastmod, changefreq: "monthly", priority: "0.6" };
}

export function generateSitemap(entries: SitemapEntry[]): string {
  const today = new Date().toISOString().slice(0, 10);
  const urls = entries.map((entry) => {
    const loc = escapeHtml(
      new URL(normalizeRoute(entry.path), SITE_ORIGIN).toString(),
    );
    return [
      "  <url>",
      `    <loc>${loc}</loc>`,
      `    <lastmod>${entry.lastmod ?? today}</lastmod>`,
      `    <changefreq>${entry.changefreq ?? "daily"}</changefreq>`,
      `    <priority>${entry.priority ?? "0.7"}</priority>`,
      "  </url>",
    ].join("\n");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls.join("\n"),
    "</urlset>",
  ].join("\n");
}
