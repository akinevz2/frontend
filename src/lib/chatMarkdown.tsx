import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import rehypeSanitize from "rehype-sanitize";
import { Link } from "react-router-dom";
import { rehypeHighlightSubset } from "@/lib/rehypeHighlightSubset";
import { sanitizeSchema } from "@/lib/sanitizeSchema";

/** The chat's markdown: PLAIN only. The heavy site renderer (figure
 * windows, YouTube embeds) stays out of the bubble; there is no
 * rehype-raw here, so raw HTML is never parsed and shows as literal
 * text — no inline HTML from either side of the conversation. Code
 * blocks keep the site's highlight subset and the shared sanitize
 * schema; links map onto the router. Both sides' messages render
 * through this same pipeline.
 *
 * The components map lives at MODULE level on purpose (see Md's map in
 * markdown.tsx): a fresh object per render would re-render the whole
 * markdown tree on every streamed delta. */
const components: Components = {
  a({ href, children: label }) {
    if (href?.startsWith("/") && !href.startsWith("//")) {
      return <Link to={href}>{label}</Link>;
    }
    return (
      <a href={href} rel={href?.startsWith("http") ? "noreferrer" : undefined}>
        {label}
      </a>
    );
  },
};

export function ChatMarkdown({ children }: { children: string }) {
  return (
    <Markdown
      remarkPlugins={[remarkBreaks, remarkGfm]}
      rehypePlugins={[rehypeHighlightSubset, [rehypeSanitize, sanitizeSchema]]}
      components={components}
    >
      {children}
    </Markdown>
  );
}
