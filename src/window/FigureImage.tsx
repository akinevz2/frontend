import { useEffect, useRef, useState } from "react";

/** The figure window's print tempo. Started as a 280 ms test run; the
 * dial-up read wants room to breathe — bands, the stall, the burst all
 * read better at this pace. One knob for the whole choreography. */
const PRINT_MS = 1000;

/** Images that have printed this session print again INSTANTLY. Local
 * phase state dies on any remount of the markdown subtree (a parent
 * re-render restructuring the embed); without this memory a sheet the
 * reader already watched re-runs the runner + print on every later
 * expansion. Keyed by src — same image, same sheet. */
const printed = new Set<string>();

/** The dial-up progress curve: increasing points p∈[0,1] with irregular
 * increments (band sizes 4–16% of the sheet) plus one deliberate stall
 * mid-way — the "packet pause, then burst" read. Returns {t, p} pairs:
 * t is the time offset (uniform), p the revealed fraction at that
 * instant, first anchored at 0, last at exactly 1. */
function dialUp(): Array<{ t: number; p: number }> {
  const steps: Array<{ t: number; p: number }> = [];
  let p = 0;
  const n = 9 + Math.floor(Math.random() * 4); // 9–12 bands
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    // the mid-pass stall: one step barely advances
    const step = i === Math.floor(n / 2) ? 0.015 : 0.04 + Math.random() * 0.12;
    p = Math.min(p + step, 1);
    steps.push({ t, p });
  }
  // anchor the ends exactly; monotonic clamps keep offsets valid
  steps[0]!.p = 0;
  steps[n - 1]!.t = 1;
  steps[n - 1]!.p = 1;
  return steps;
}

type Phase = "loading" | "printing" | "done" | "failed";

/** The body of a figure window (the blockquote-that-is-exactly-one-image
 * transform, markdown.tsx). Two stages behind the OK expansion:
 *
 * 1. loading — the image fetches invisibly while a 1px-wide runner
 *    scans left↔right across the sheet strip (no spinner);
 * 2. printing — the strip uncrops to the image's full height while the
 *    img slides DOWN into place from translateY(-(H - strip)): the
 *    reveal starts at the image's BOTTOM (its bottom edge sits in the
 *    strip first, like a sheet feeding out of a slot) and the paper
 *    slides down in place until the full frame rests. Inline styles +
 *    WAAPI because the print is in pixels — CSS cannot know the fitted
 *    height of an unsized remote image.
 *
 * `done` drops every inline style: the static img renders at exactly
 * the height the print ended on, so the handoff is seamless. The
 * runner (and the whole animation) never runs under
 * prefers-reduced-motion — the sheet appears printed. */
export function FigureImage({ src, alt }: { src: string; alt: string }) {
  const [phase, setPhase] = useState<Phase>(() =>
    printed.has(src) ? "done" : "loading",
  );
  const [dims, setDims] = useState<{ strip: number; full: number } | null>(
    null,
  );
  const stripRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Load invisibly, then arm the print with the measured geometry.
  // Already-printed sheets skip straight to the static render — no
  // runner, no re-print.
  useEffect(() => {
    if (printed.has(src)) return;
    let live = true;
    const probe = new Image();
    probe.onload = () => {
      if (!live) return;
      printed.add(src);
      const strip = stripRef.current;
      const w = strip?.clientWidth ?? 0;
      const fitted =
        w > 0 && probe.naturalWidth > 0
          ? Math.round((probe.naturalHeight / probe.naturalWidth) * w)
          : probe.naturalHeight;
      const reduce = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      setDims({ strip: strip?.offsetHeight ?? 0, full: fitted });
      if (reduce || fitted <= (strip?.offsetHeight ?? 0)) {
        setPhase("done");
        return;
      }
      setPhase("printing");
    };
    // The probe failing (a 404, or an error page saved as .jpg — the
    // image never decodes) ends the scan: the sheet announces the miss
    // instead of running the runner forever. The printed-memory set is
    // NOT marked — a remount retries honestly.
    probe.onerror = () => {
      if (!live) return;
      setPhase("failed");
    };
    probe.src = src;
    return () => {
      live = false;
    };
  }, [src]);

  // The print: uncrop (wrapper height) and slide down (img translateY)
  // in one synchronized WAAPI pair, then hand off to the static render.
  // The START states ride the JSX style props — React owns them, so the
  // "done" handoff clears both cleanly; an imperative style here would
  // outlive the animation and leave the sheet translated (the stuck
  // bottom-sliver bug). The keyframes repeat the start values, so the
  // first painted frame matches the pre-animation style exactly.
  useEffect(() => {
    if (phase !== "printing" || !dims) return;
    const wrap = wrapRef.current;
    const img = imgRef.current;
    if (!wrap || !img || dims.full <= dims.strip) {
      setPhase("done");
      return;
    }
    const drop = dims.full - dims.strip;
    let live = true;
    const timing = {
      duration: PRINT_MS,
      fill: "forwards",
    } as const;
    // Dial-up texture: the sheet does not glide, it ARRIVES in jagged
    // bands — irregular increments (a big chunk, then a stall, then a
    // burst) with per-keyframe step-end easing so each band pops in at
    // its instant rather than ramping. Still one PRINT_MS pass: the
    // tempo stays quick, only the shape is jagged.
    const bands = dialUp();
    const height = wrap.animate(
      bands.map((b) => ({
        offset: b.t,
        height: `${Math.round(dims.strip + b.p * drop)}px`,
        easing: "step-end",
      })),
      timing,
    );
    const slide = img.animate(
      bands.map((b) => ({
        offset: b.t,
        transform: `translateY(${-Math.round((1 - b.p) * drop)}px)`,
        easing: "step-end",
      })),
      timing,
    );
    Promise.all([height.finished, slide.finished])
      .then(() => {
        if (!live) return;
        setPhase("done");
      })
      .catch(() => {
        if (!live) return;
        setPhase("done");
      });
    return () => {
      live = false;
      height.cancel();
      slide.cancel();
    };
  }, [phase, dims]);

  if (phase === "loading") {
    return (
      <div className="figure-load-strip" ref={stripRef} role="status">
        <span className="figure-runner" aria-hidden="true" />
      </div>
    );
  }
  return (
    <div
      className={`figure-print${phase === "printing" ? " figure-printing" : ""}`}
      ref={wrapRef}
      style={phase === "printing" && dims ? { height: dims.strip } : undefined}
    >
      <img
        ref={imgRef}
        className="figure-img"
        src={src}
        alt={alt}
        loading="eager"
        style={
          phase === "printing" && dims
            ? { transform: `translateY(${dims.strip - dims.full}px)` }
            : undefined
        }
      />
    </div>
  );
}
