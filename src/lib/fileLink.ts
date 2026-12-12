/** Which root-relative addresses name a FILE the server hands back
 * as-is, rather than a page of the app. Anything carrying a known file
 * extension is a file address; ".html" is left out on purpose — a
 * hand-written page under public/ is still reached through its
 * extension-less route (normalizePath drops the suffix). */
const FILE_ADDRESS =
  /\.(md|txt|xml|json|css|js|pdf|png|jpe?g|gif|webp|svg|ico|avif|pptx?|docx?|xlsx?|zip|7z|mp3|mp4|ogg|wav|woff2?|ttf|otf)$/i;

/** Whether a link's root-relative href addresses a file: it must be
 * left to the browser (a plain <a>), never handed to the router — the
 * router answers file addresses with the 404 page. */
export function isFileLink(href: string | undefined): boolean {
  if (!href || !href.startsWith("/") || href.startsWith("//")) return false;
  const pathname = href.split(/[?#]/)[0] ?? href;
  return FILE_ADDRESS.test(pathname);
}
