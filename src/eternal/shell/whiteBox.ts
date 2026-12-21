// Core 2.1.0: "the white box after a restart" (Vonn's 2.0.0 tour: an empty, white-outlined rounded box at the bottom left
// of the page, once under the Control Center's gear and once over the Media page's details). Nothing Core draws matched
// it, so Core now writes down what is there. Eight and thirty seconds after each start, and the first time the Control
// Center and the Media page open after it, the log gets:
// - what the page itself has at the bottom left: the element on top at a few points there, and any element in that
//   corner drawn with a light outline or border (its tag, classes, size, outline, border, and whether it has the focus);
// - the element that has the focus, and whether the browser draws its focus ring (a focus outline left over after the
//   reload is one suspect);
// - every other program's window over that corner, front to back (Xbox Game Bar's capture box is the other suspect),
//   from the screen_probe command (src-tauri/src/eternal/screen_probe.rs).
// Lines start with "white box probe". It only reads and logs, and stops after those few looks.
import { api } from "../../api";
import { useStore } from "../../store";
import { core } from "../coreApi";
import { useMediaPage } from "../media/open";

const POINTS: [number, number][] = [[.03, .82], [.06, .9], [.1, .94], [.16, .86], [.24, .92], [.06, .97]];

function describe(element: Element | null): string {
  if (!element) return "nothing";
  const rect = element.getBoundingClientRect();
  const classes = typeof element.className === "string" ? element.className.trim().split(/\s+/).filter(Boolean).slice(0, 4).join(".") : "";
  const style = getComputedStyle(element);
  const outline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0 ? ` outline ${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor}` : "";
  const border = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== "none" ? ` border ${style.borderTopWidth} ${style.borderTopColor}` : "";
  const shadow = style.boxShadow && style.boxShadow !== "none" ? ` shadow ${style.boxShadow.slice(0, 60)}` : "";
  return `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${classes ? `.${classes}` : ""} at ${Math.round(rect.left)},${Math.round(rect.top)} ${Math.round(rect.width)}x${Math.round(rect.height)}${outline}${border}${shadow}`;
}

/** A light colour (white-ish outline or border), from a computed rgb()/rgba() value. */
function light(color: string) {
  const [r, g, b, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return a > .2 && r > 170 && g > 170 && b > 170;
}

function look(reason: string) {
  try {
    const width = window.innerWidth, height = window.innerHeight;
    const lines: string[] = [];
    const tops = new Set<string>();
    for (const [x, y] of POINTS) tops.add(describe(document.elementFromPoint(width * x, height * y)));
    lines.push(`on top there: ${[...tops].join(" | ")}`);
    // Anything in the corner drawn with a light edge: the box Vonn saw has a white outline.
    const edged: string[] = [];
    for (const element of document.body.querySelectorAll("*")) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12 || rect.right < 0 || rect.left > width / 3 || rect.bottom < height / 2 || rect.top > height) continue;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden" || style.display === "none" || parseFloat(style.opacity) === 0) continue;
      const outlined = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0 && light(style.outlineColor);
      const bordered = style.borderTopStyle !== "none" && parseFloat(style.borderTopWidth) > 0 && light(style.borderTopColor);
      if (outlined || bordered) edged.push(describe(element));
      if (edged.length >= 8) break;
    }
    lines.push(edged.length ? `light edges there: ${edged.join(" | ")}` : "no element with a light edge there");
    const focused = document.activeElement;
    const ring = focused && focused !== document.body ? (focused.matches(":focus-visible") ? " (focus ring drawn)" : " (no focus ring)") : "";
    lines.push(`focus: ${focused === document.body ? "the page" : describe(focused)}${ring}`);
    lines.forEach((line) => api.log("info", `white box probe (${reason}): ${line}`));
  } catch (error) {
    api.log("warn", `white box probe (${reason}): couldn't look (${String(error)})`);
  }
  void core("screen_probe", { reason }).catch(() => {});
}

let started = false;
export function watchWhiteBox() {
  if (started || new URLSearchParams(location.search).get("overlay")) return;
  started = true;
  window.setTimeout(() => look("8 s after start"), 8_000);
  window.setTimeout(() => look("30 s after start"), 30_000);
  const seen = new Set<string>();
  const first = (where: string) => {
    if (seen.has(where)) return;
    seen.add(where);
    window.setTimeout(() => look(`${where} opened`), 1500);
  };
  const stopCenter = useStore.subscribe((state) => { if (state.overlay === "menu") { first("control center"); stopCenter(); } });
  const stopMedia = useMediaPage.subscribe((state) => { if (state.open) { first("media page"); stopMedia(); } });
}
