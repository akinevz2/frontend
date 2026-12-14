/**
 * Backward-compatible shim: the trust machinery now lives in
 * trusted-assets.mjs ("mutable" was renamed to "trusted").  Existing
 * importers (tests, tooling) keep their API.
 */
export {
  isMutablePath,
  MUTABLE_PATHS,
  MUTABLE_PATH_SET,
} from "./trusted-assets.mjs";
