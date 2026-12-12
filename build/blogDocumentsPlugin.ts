import type { Connect, Plugin } from "vite";
import { PUBLIC } from "./env.ts";
import { listContentTrees } from "../src/renderer/node.ts";

const ASSETS =
  /\.(md|html?|txt|xml|json|css|js|pdf|png|jpe?g|gif|webp|svg|ico|avif|mp3|mp4|ogg|wav|woff2?)$/i;

const ASSET_SOURCE = ASSETS.source.slice(2, -1);

/**
 * Browser page loads for extension-less URLs inside a content tree get
 * the SPA shell, rendered as the page embedding the tree's file. Which
 * top-level public/ directories are trees is discovered the same way
 * the virtual modules discover them (listContentTrees). Requests for
 * existing files — /blog/**.md itself, or any asset — pass through
 * untouched and receive the raw resource from public/.
 */
const middleware: Connect.NextHandleFunction = (req, _res, next) => {
  const { pathname } = req.url ? new URL(req.url, "http://localhost") : {};
  const isPage =
    req.headers["sec-fetch-dest"] === "document" ||
    (req.headers.accept ?? "").includes("text/html");
  const inTree = pathname
    ? listContentTrees(PUBLIC).some((tree) =>
        new RegExp(
          `^/${tree}/.+(?<!${ASSET_SOURCE})$`,
          "i",
        ).test(pathname),
      )
    : false;
  if (isPage && inTree) req.url = "/index.html";
  next();
};

export function blogDocumentsPlugin(): Plugin {
  return {
    name: "blog-documents",
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}
