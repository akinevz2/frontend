import { useEffect, useRef, useState } from "react";

/** The figure window's test-run print duration (the user-set tempo —
 * the sheet feeds out fast; slow down later once it reads right). */
const PRINT_MS = 280;

type Phase = "loading" | "printing" | "done";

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
  const [phase, setPhase] = useState<Phase>("loading");
  const [dims, setDims] = useState<{ strip: number; full: number } | null>(
    null,
  );
  const stripRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Load invisibly, then arm the print with the measured geometry.
  useEffect(() => {
    let live = true;
    const probe = new Image();
    probe.onload = () => {
      if (!live) return;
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
      easing: "cubic-bezier(0.2, 0.6, 0.2, 1)",
      fill: "forwards",
    } as const;
    const height = wrap.animate(
      [{ height: `${dims.strip}px` }, { height: `${dims.full}px` }],
      timing,
    );
    const slide = img.animate(
      [{ transform: `translateY(${-drop}px)` }, { transform: "translateY(0)" }],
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
