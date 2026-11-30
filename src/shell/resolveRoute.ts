import {
  blogDirFiles,
  blogDirListed,
  findBlogDir,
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

/** Known asset extensions; anything else under /blog/ is treated as a post page. */
const BLOG_ASSET =
  /\.(md|html?|txt|xml|json|css|js|pdf|png|jpe?g|gif|webp|svg|ico|avif|mp3|mp4|ogg|wav|woff2?)$/i;

const BLOG_PAGE = new RegExp(
  `^/blog/.+(?<!${BLOG_ASSET.source.slice(2, -1)})$`,
  "i",
);

/** Any extension-less /blog/** URL is a post page; the file itself is + .md. */
function blogDocumentRoute(pathname: string): Route {
  const name = decodeURI(pathname).split("/").pop() ?? pathname;
  return {
    path: pathname,
    title: `${name} | blog of kine`,
    description: `${name} from the blog of kine.`,
    page: "BlogPostPage",
    hidden: true,
  };
}

export function resolveRoute(pathname: string): Route {
  if (BLOG_PAGE.test(pathname)) {
    // Every /blog/** address resolves against the filesystem walk
    // (build/blogDirsPlugin.ts), in order:
    // 1. a directory → its listing page (or 404 when opted out);
    // 2. a file (<base>.md or <base>.json) → its post page;
    // 3. neither → 404. The old fallback embedded "<path>.md" blindly,
    //    so removed files AND removed directories rendered whatever the
    //    server's SPA fallback handed back — the site inside itself.
    const path = normalizePath(pathname);
    const blogDir = findBlogDir(path);
    if (blogDir) {
      if (!blogDirListed(blogDir.path)) return NOT_FOUND;
      const name =
        blogDir.path.split("/").filter(Boolean).pop() ?? blogDir.path;
      return {
        // The NORMALIZED path: the raw pathname may carry a trailing
        // slash (a redirect lands browsers on it) — the page components
        // address their files with it verbatim, and "<path>/.md" 404s.
        path,
        title: `${name} | blog of kine`,
        description: `${name} — the files in this blog directory.`,
        page: "BlogDirPage",
        hidden: true,
      };
    }
    const parent = stripTrailingSlashes(path).replace(/\/[^/]*$/, "") || "/";
    const base = path.split("/").pop() ?? "";
    const files = blogDirFiles(parent);
    // The parent of any /blog/** address is /blog or a walk-known
    // subdirectory; an unknown parent means a missing ancestor — 404.
    if (
      !files ||
      (!files.includes(`${base}.md`) && !files.includes(`${base}.json`))
    )
      return NOT_FOUND;
    // The NORMALIZED path: the raw pathname may carry a trailing slash
    // (a redirect lands browsers on it) — the page component addresses
    // its files with it verbatim, and "<path>/.md" 404s.
    return blogDocumentRoute(path);
  }
  const path = normalizePath(pathname);
  // /learning/<slug> addresses a lesson the same way the blog addresses
  // a post: the file must exist at the learning ROOT (the generated
  // walk answers; resources/ never holds lessons) — otherwise 404,
  // never a blind ".md" fetch (see the blog branch above).
  if (path.startsWith("/learning/")) {
    if (!learningLessonExists(path)) return NOT_FOUND;
    const name = decodeURI(pathname).split("/").pop() ?? pathname;
    return {
      // The NORMALIZED path — same trailing-slash discipline as the
      // blog branch above (the lesson page addresses "<path>.md").
      path,
      title: `${name} | learning of kine`,
      description: `${name} — a lesson from the learning of kine.`,
      page: "LessonPage",
      hidden: true,
    };
  }
  const route = routes.find((r) => r.path === path);
  return route ?? NOT_FOUND;
}
