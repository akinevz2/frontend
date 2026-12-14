// Type declarations for scripts/font-cdn.mjs (plain JS, no JSDoc types).
export declare const REMOTE_BASES: Array<{
  name: string;
  remoteBase: string;
  localBase: string;
  fallbackBase: string;
}>;
export declare function matchRemoteBase(
  url: string,
): (typeof REMOTE_BASES)[number] | null;
export declare function localSourceFor(
  url: string,
  projectRoot: string,
): string | null;
export declare function fallbackPathFor(url: string): string | null;
export declare function extractFontRefs(cssText: string): string[];
export declare function extractFallbackRefs(cssText: string): string[];
export declare function checkRemoteAvailability(
  urls: string[],
  options?: { timeoutMs?: number },
): Promise<{ available: string[]; unavailable: string[] }>;
export declare function applyFallback(
  urls: string[],
  projectRoot: string,
  publicRoot: string,
): Promise<string[]>;
