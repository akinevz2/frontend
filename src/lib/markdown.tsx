import Markdown, { type Components, type Options } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { Link } from "react-router-dom";
import { isFileLink } from "@/lib/fileLink";
import { rehypeYoutubeEmbed } from "@/lib/rehypeYoutubeEmbed";
import { rehypeHighlightSubset } from "@/lib/rehypeHighlightSubset";
import { sanitizeSchema } from "@/lib/sanitizeSchema";
import { Window, FigureImage, type WindowNode } from "@/window";
import { CLIPPY_LINK, onClippyTriggerClick } from "./clippy";

type Props = { children: string; inline?: boolean };

/** A hast element as react-markdown hands it to the components map:
 * tagName, children, properties, and the remark line position (used to
 * give figure windows stable store ids). */
export type HastNode = {
  type?: string;
  tagName?: string;
  value?: string;
  children?: HastNode[];
  properties?: Record<string, unknown>;
  position?: { start?: { line?: number } };
};

/** The unified blockquote rule: a blockquote that is EXACTLY one image
 * (directly, or as the only child of its only paragraph — CommonMark
 * wraps a lone image) is a figure window, not a quotation. The alt text
 * becomes the title bar; the image becomes the OK-expanded content.
 * Anything else in the blockquote (a caption line, prose, a second
 * image) fails the test and renders as an ordinary quotation. Shared by
 * the client renderer (markdown figure windows) and the SEO snapshot
 * (static <figure>) so the two can never disagree on what qualifies. */
export function figureBlockquoteImage(
  node: unknown,
): { src: string; alt: string; line: number } | null {
  const bq = node as HastNode | undefined;
  if (!bq || bq.tagName !== "blockquote") return null;
  const kids = (bq.children ?? []).filter(
    (child) => !(child.type === "text" && !child.value?.trim()),
  );
  if (kids.length !== 1 || !kids[0]) return null;
  const only = kids[0];
  const first = only.children?.[0];
  const img =
    only.tagName === "img"
      ? only
      : only.tagName === "p" &&
          (only.children ?? []).length === 1 &&
          first?.tagName === "img"
        ? first
        : null;
  if (!img) return null;
  const src = typeof img.properties?.src === "string" ? img.properties.src : "";
  if (!src) return null;
  return {
    src,
    alt: typeof img.properties?.alt === "string" ? img.properties.alt : "",
    line: bq.position?.start?.line ?? 0,
  };
}

/** The figure window a qualifying blockquote becomes: real Window
 * chrome, "figure" theme (TitleBar hides its controls; Body shows the
 * Load image prompt until OK expands), the image behind FigureImage's
 * runner-load + bottom-edge print. The id folds the source line and a
 * slug of the src so store flags stay stable per document. */
export function figureWindowNode(img: {
  src: string;
  alt: string;
  line: number;
}): WindowNode {
  return {
    id: `figure-${img.line}-${img.src.replace(/[^a-zA-Z0-9]+/g, "-").slice(0, 40)}`,
    depth: 1,
    heading: img.alt || "image",
    externalLink: false,
    themes: ["figure"],
    children: [
      { kind: "element", element: <FigureImage src={img.src} alt={img.alt} /> },
    ],
  };
}

/** The pipeline every Markdown render shares (the app's Md below, and the
 * build-time SEO snapshot in src/renderer/snapshot): one plugin list so
 * the two callers cannot drift apart. Exported for the snapshot only —
 * no behaviour change. */
export const markdownPlugins: Pick<Options, "remarkPlugins" | "rehypePlugins"> =
  {
    remarkPlugins: [remarkBreaks, remarkGfm],
    rehypePlugins: [
      rehypeRaw,
      rehypeYoutubeEmbed,
      rehypeHighlightSubset,
      [rehypeSanitize, sanitizeSchema],
    ],
  };

/** The shared Markdown renderer with caller-supplied components. `Md`
 * passes its interactive link component; the snapshot passes a
 * static, router-free one (see src/renderer/snapshot/snapshot.tsx). */
export function MdBase({
  children,
  components,
}: Readonly<Props> & {
  components?: Components;
}) {
  return (
    <Markdown {...markdownPlugins} components={components}>
      {children}
    </Markdown>
  );
}

/** Md's components map, at MODULE level on purpose: a fresh object per
 * render (the old inline literal) re-renders the whole markdown tree on
 * every store update, and a re-created subtree resets component state —
 * the already-printed figure sheets re-ran their runner + print on each
 * later expansion. Both handlers close over module-level values only
 * (clippy trigger, figure helpers), so the map is a constant. */
const mdComponents: Components = {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  a({ href, children: label, node: _node, ...rest }) {
    if (href === CLIPPY_LINK) {
      return (
        <a
          href={CLIPPY_LINK}
          onClick={(event) => {
            event.preventDefault();
            onClippyTriggerClick();
          }}
        >
          {label}
        </a>
      );
    }
    // A link to a file (a PDF, an image, an archive…) is the browser's
    // to fetch: routing it would land on the 404 page.
    if (isFileLink(href)) {
      return <a href={href}>{label}</a>;
    }
    if (href?.startsWith("/") && !href.startsWith("//")) {
      return <Link to={href}>{label}</Link>;
    }
    const external = href?.startsWith("http");
    return (
      <a href={href} {...(external ? { rel: "noreferrer" } : {})} {...rest}>
        {label}
      </a>
    );
  },
  blockquote({ node, children }) {
    const img = figureBlockquoteImage(node);
    if (!img) return <blockquote>{children}</blockquote>;
    return <Window node={figureWindowNode(img)} />;
  },
};

export function Md({ children }: Readonly<Props>) {
  return (
    <MdBase
      // remarkBreaks: a single newline prints as a line break, not a
      // soft-break space — line-oriented writing (transcripts, rants,
      // verse) keeps its authored line shape instead of flowing into
      // one paragraph; a blank line still opens a new paragraph.
      // remarkGfm: CommonMark pipes tables (| Recipe | Effect |) so
      // content files need no raw <table> HTML; strikethrough and
      // task lists come along (unused today).
      // rehypeHighlightSubset: fenced blocks (```ts) get highlight.js
      // token spans (subset of grammars — see the plugin); the classes
      // survive rehypeSanitize via sanitizeSchema. Must run BEFORE
      // rehypeSanitize so the tokens it emits aren't stripped.
      // The plugin lists live in markdownPlugins above.
      components={mdComponents}
    >
      {children}
    </MdBase>
  );
}
