// Core 2.3.0 (board T22Controls, "One page indicator"): the same page dots on every Control Center widget with pages.
// Horizontal, centred, 14 px above the card's foot; grey 8 px dots, the page you're on a 22 × 8 px pill in the accent.
// Hidden with one page. The extended view's header can show them too (`inline`).
import { t } from "../../i18n";
import "./widgets23.css";

export function WidgetDots({ count, index, inline = false, className = "" }: { count: number; index: number; inline?: boolean; className?: string }) {
  if (count < 2) return null;
  const at = Math.max(0, Math.min(count - 1, index));
  return <span className={`core-wdots${inline ? " is-inline" : ""}${className ? " " + className : ""}`} role="img"
    aria-label={t("Page {n} of {total}", { n: at + 1, total: count })}>
    {Array.from({ length: count }, (_, page) => <i key={page} className={page === at ? "is-on" : ""} />)}
  </span>;
}
