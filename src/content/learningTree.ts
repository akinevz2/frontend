import type { Section } from "./schema";
import { dirPages, lessonsTree, treeRootOf } from "./trees";
import { stripTrailingSlashes } from "@/lib/slashes";

/**
 * Lessons (docs/LEARNING_PLAN.md §5): the page files AT THE ROOT of a
 * tree whose landing route declares `tree: "lessons"` (pages.json) —
 * `<root>/<slug>.md|json`. Deeper directories of that tree are REUSABLE
 * OBJECTS, only ever reached through include directives, never lesson
 * pages. The tree and its files come from the generated walk of every
 * served tree (src/content/trees.ts) — no file list to author.
 */

const isLessonFile = (file: string): boolean => /\.md$|\.json$/i.test(file);

/** The lesson files at a lessons tree's root, as the walk sorted them. */
export const lessonFiles = (treeRoot: string): string[] =>
  (dirPages(treeRoot) ?? []).filter(isLessonFile);

/** Whether the extension-less address <treeRoot>/<slug> names a lesson:
 * <slug>.md or <slug>.json must exist at the tree's ROOT. Ancestor walk
 * entries (a resources directory) never hold lessons. */
export function learningLessonExtension(
  pathname: string,
): ".md" | ".json" | undefined {
  const treeRoot = treeRootOf(pathname);
  if (!treeRoot || !lessonsTree(treeRoot)) return undefined;
  const path = stripTrailingSlashes(pathname).toLowerCase();
  if (path.replace(/\/[^/]*$/, "") !== treeRoot.toLowerCase()) return undefined;
  const stem = decodeURIComponent(path.split("/").pop() ?? "");
  const file = lessonFiles(treeRoot).find(
    (name) => name.slice(0, name.lastIndexOf(".")).toLowerCase() === stem,
  );
  return file?.toLowerCase().endsWith(".json")
    ? ".json"
    : file
      ? ".md"
      : undefined;
}

export const learningLessonExists = (pathname: string): boolean =>
  learningLessonExtension(pathname) !== undefined;

/**
 * A lessons tree's landing content: links the lessons with ordinary
 * inline hyperlinks. Generated from the walk, not authored.
 */
export function learningLandingSection(treeRoot: string): Section {
  const links = lessonFiles(treeRoot).map((file) => {
    const stem = file.slice(0, file.lastIndexOf("."));
    return `- [${stem}](${encodeURI(`${treeRoot}/${stem}`)})`;
  });
  return {
    heading: treeRoot.slice(1),
    theme: "open",
    className: "learning-landing-stub",
    content:
      links.length > 0
        ? links.join("\n")
        : "no lessons yet — the route is a stub",
  };
}
