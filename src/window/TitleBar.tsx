import { useSignals } from "@/lib/signals";
import type { WindowNode } from "./model";
import { hasTheme } from "./model";
import { DRAG_HINT } from "./summonDrag";

type Props = {
  node: WindowNode;
  maximized: boolean;
  /** Summoned presentation (§7.2): a small Clippy icon sits in the bar
   * and the controls reduce to the close button. */
  summoned?: boolean | undefined;
  /** Dragging (§7.4): pointer events on the title bar only; arrow keys
   * move the window while the bar is focused; the movement
   * instructions ride aria-describedby. */
  onDragPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onDragKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  onMinimize: () => void;
  onMaximize: () => void;
  onClose: () => void;
  onDoubleClick?: (event: React.MouseEvent) => void;
};

export function TitleBar({
  node,
  maximized,
  summoned,
  onDragPointerDown,
  onDragKeyDown,
  onMinimize,
  onMaximize,
  onClose,
  onDoubleClick,
}: Props) {
  const heading = node.heading ?? "";
  // Internal title-bar links ride the router (the pageSlide choreography
  // only plays on pushState — a raw anchor's full document load skips
  // it), the same app:navigate convention the OK button runs; external
  // and asset links keep the browser's native navigation. Modified
  // clicks (new tab/window) pass through untouched.
  const { dispatch } = useSignals();
  const link = node.link;
  const routesThroughApp =
    typeof link === "string" && /^\/(?!\/)/.test(link) && !/\.\w+$/.test(link);
  const onHeadingClick = (event: React.MouseEvent) => {
    if (!routesThroughApp) return;
    if (
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    dispatch("app:navigate", { to: link });
  };
  return (
    <div
      className="title-bar"
      onDoubleClick={onDoubleClick}
      {...(summoned
        ? {
            tabIndex: 0,
            "aria-describedby": `${node.id}-drag-hint`,
            onPointerDown: onDragPointerDown,
            onKeyDown: onDragKeyDown,
          }
        : {})}
    >
      {summoned && (
        <img className="title-bar-clippy" src="/Clippy.png" alt="" />
      )}
      <div className="title-bar-text" id={`${node.id}-title`}>
        {node.link ? (
          <a
            href={node.link}
            onClick={onHeadingClick}
            {...(node.externalLink || /^https?:/.test(node.link)
              ? { rel: "noreferrer" }
              : {})}
          >
            {heading}
          </a>
        ) : (
          heading
        )}
      </div>
      <div className="title-bar-controls">
        {/* Figure windows print once and stay printed: no Minimize (the
         * spec says not minimizable), no Maximize (the OK expansion is
         * the whole interaction), no ✕ (its inline gesture IS collapse).
         * The bar carries the image's alt text and nothing else. */}
        {!summoned && !hasTheme(node, "figure") && (
          <button aria-label="Minimize" onClick={onMinimize} />
        )}
        {!summoned && !hasTheme(node, "figure") && node.depth > 0 && (
          <button
            aria-label={maximized ? "Restore" : "Maximize"}
            onClick={onMaximize}
          />
        )}
        {!hasTheme(node, "figure") && (
          <button aria-label="Close" onClick={onClose} />
        )}
      </div>
      {summoned && (
        // The movement instructions (§7.4): visually hidden, referenced
        // by the title bar's aria-describedby.
        <span
          id={`${node.id}-drag-hint`}
          className="drag-hint"
          aria-hidden="false"
        >
          {DRAG_HINT}
        </span>
      )}
    </div>
  );
}
