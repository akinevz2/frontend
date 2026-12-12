import type { Plugin } from "vite";
import path from "node:path";
import { PUBLIC } from "./env.ts";
import { walkPublic } from "../src/renderer/node.ts";

/**
 * The served content trees, read straight from the filesystem.
 *
 * Serves the virtual module `virtual:content-trees`: the name of every
 * top-level public/ directory that is a served tree, and the walk of
 * each (the directories, their files, which files are pages). A tree is
 * any such directory holding at least one page file — markdown, or json
 * that is a valid Section (src/renderer/sources/collect.ts decides).
 * There is NO snapshot file and NO list to author: the walk runs when
 * the module is first loaded (dev server start, production build) and
 * the dev watcher recomputes it whenever public/ changes, so the served
 * listing is always exactly the filesystem.
 */

const VIRTUAL_ID = "virtual:content-trees";
const RESOLVED_ID = "\0" + VIRTUAL_ID;

export function contentTreesPlugin(): Plugin {
  const moduleFor = () => {
    const { trees, dirs } = walkPublic(PUBLIC);
    // The page SOURCES stay out of the bundle: the app fetches them.
    return `export default ${JSON.stringify({ trees, directories: dirs })};`;
  };
  return {
    name: "content-trees-virtual",
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    load(id) {
      return id === RESOLVED_ID ? moduleFor() : null;
    },
    configureServer(server) {
      // Recompute and reload when public/ changes: a file, a directory
      // or a whole tree appearing or vanishing needs no manual refresh.
      server.watcher.add(PUBLIC);
      const changed = (file: string) => {
        if (!file.startsWith(PUBLIC)) return;
        // Editor swap files and the like never reach the walk: no reload.
        if (path.basename(file).startsWith(".")) return;
        const mod = server.moduleGraph.getModuleById(RESOLVED_ID);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: "full-reload" });
      };
      for (const event of [
        "add",
        "unlink",
        "addDir",
        "unlinkDir",
        "change",
      ] as const) {
        server.watcher.on(event, changed);
      }
    },
  };
}
