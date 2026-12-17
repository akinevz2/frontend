import {
  dirListed,
  dirPages,
  findDir,
  type Section,
  type ThemeName,
} from "@/content";
import { useSignals } from "@/lib/signals";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { PageWindows } from "@/window";
import { stripTrailingSlashes } from "@/lib/slashes";

/** A markdown file from a content tree under public/, addressed by its URL.
 *
 * Posts may also be authored as .json Section trees (the same shape the
 * content JSON files use). The parent directory's generated walk
 * (src/content/trees.ts) tells the two forms apart: a `<name>.json`
 * entry in the listing means the address renders THAT file — fetched at
 * runtime and mounted through the same PageWindows tree any authored
 * post uses; everything else embeds the markdown `<path>.md`.
 *
 * A post INSIDE a listed blog directory folds UP a level: its title-bar
 * Minimize and ✕ navigate back to the parent directory's listing — the
 * same depth-0 onLeave fold the listing page itself uses. Posts at the
 * /blog root keep the plain page behaviour (their parent is the curated
 * blog page, not a directory listing). */
export const BlogPostPage = () => {
  // The NORMALIZED pathname: the host's redirect lands browsers on the
  // trailing-slash form, and the embed fetch addresses files with it
  // verbatim — "<path>/.md" 404s and the window renders empty.
  const raw = useLocation().pathname;
  const pathname = stripTrailingSlashes(raw);
  const { dispatch } = useSignals();
  const content = useMemo(() => {
    const src = decodeURI(pathname);
    const pathName = src.split("/").pop() ?? src;
    // Try .html.md first, then fall back to .md (not .json, which is handled separately)
    // Extract the base path without extension
    let embedPath = pathname;
    if (pathname.endsWith(".html")) {
      embedPath = pathname.slice(0, -5); // Remove .html extension
    }
    const embed = embedPath.endsWith(".md")
      ? `${embedPath}.html.md`
      : `${embedPath}.md`;
    return {
      heading: pathName,
      embed: embed,
    };
  }, [pathname]);
  const pathName = decodeURI(pathname).split("/").pop() ?? "";
  const isJson = useMemo(() => {
    const parent =
      stripTrailingSlashes(pathname).replace(/\/[^/]*$/, "") || "/";
    return Boolean(dirPages(parent)?.includes(`${pathName}.json`));
  }, [pathname]);
  const [jsonPost, setJsonPost] = useState<Section | null>(null);
  useEffect(() => {
    if (!isJson) return;
    let live = true;
    setJsonPost(null);
    fetch(`${pathname}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<Section>;
      })
      .then((section) => {
        if (live) setJsonPost(section);
      })
      .catch(() => {
        if (live) setJsonPost(null);
      });
    return () => {
      live = false;
    };
  }, [isJson, pathname]);
  const parent = stripTrailingSlashes(pathname).replace(/\/[^/]*$/, "") || "/";
  const parentDir = findDir(parent);
  const foldsUp = Boolean(parentDir && dirListed(parentDir.path));
  // A .md post's embed forces its window expanded; a .json post's tree
  // must read the same way — the root window opens (theme "open" merged
  // into whatever the author set) so its children mount, exactly like
  // the authored posts on the blog page itself.
  const post = useMemo(() => {
    if (!isJson) return content;
    if (!jsonPost) return null;
    const themes = jsonPost.theme
      ? Array.isArray(jsonPost.theme)
        ? jsonPost.theme
        : [jsonPost.theme]
      : [];
    return themes.includes("open")
      ? jsonPost
      : { ...jsonPost, theme: [...themes, "open"] as ThemeName[] };
  }, [isJson, jsonPost, content]);
  if (!post) return null;
  return (
    <PageWindows
      content={post}
      onLeave={
        foldsUp ? () => dispatch("app:navigate", { to: parent }) : undefined
      }
    />
  );
};
