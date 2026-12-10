import { defaultSchema } from "rehype-sanitize";

/**
 * Sanitize schema shared by every Markdown pipeline (src/lib/markdown.tsx)
 * and its test mirror (test/youtubeEmbed.test.js), so the pipeline and the
 * tests can never drift apart.
 *
 * On top of the defaults it allows:
 * - <iframe> (YouTube embeds via rehypeYoutubeEmbed, or hand-written raw
 *   HTML), including the attributes those embeds need — `style` for
 *   responsive sizing, `referrerPolicy` for YouTube's error-153 fix;
 * - `style` and `loading` on <img> (inline content images);
 * - `className` on <code> and <span> so rehype-highlight tokens
 *   (`language-*`, `hljs-*`) survive rehype-sanitize;
 * - `title` on links (metadata the contact page carries — hover notes
 *   like the personal-mobile marker) and `tel:` hrefs (the direct-dial
 *   line, which the default protocol list drops).
 */
export const sanitizeSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), "iframe"],
  attributes: {
    ...defaultSchema.attributes,
    a: [...(defaultSchema.attributes?.a ?? []), "title"],
    img: [...(defaultSchema.attributes?.img ?? []), "style", "loading"],
    code: ["className", ...(defaultSchema.attributes?.code ?? [])],
    span: ["className", ...(defaultSchema.attributes?.span ?? [])],
    iframe: [
      "src",
      "width",
      "height",
      "title",
      "allow",
      "allowFullScreen",
      "loading",
      "style",
      "referrerPolicy",
    ],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: [...(defaultSchema.protocols?.href ?? []), "tel"],
  },
};
