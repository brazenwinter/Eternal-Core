// Core 3.0.0 (review item M2): the page frame. frame.css is the one stylesheet that says where every page ends and that
// pages carry no grey boxes; it overrides each page's own CSS, so it has to come after all of them. Pages are loaded on
// demand and Vite appends their stylesheets to <head> as they arrive, so an ordinary import would sit before them. Here
// the frame's CSS goes into one <style id="core-frame"> that is moved back to the end of <head> whenever a stylesheet is
// added after it. Every rule in it is scoped to Core's look (:root:not(.core-aster-mode)), so Aster mode needs nothing
// here. It also marks <html> with .core-in-setup while setup runs, because setup still shows Aster's full footer.
import frameCss from "./frame.css?inline";
import { useStore } from "../../store";

export const FRAME_STYLE_ID = "core-frame";

/** True when a node added to <head> is a stylesheet that could land after the frame's. */
export function isStyleNode(node: { nodeName: string }): boolean {
  return node.nodeName === "STYLE" || node.nodeName === "LINK";
}

/** Puts the frame's <style> last in <head> (once), and keeps it last as page stylesheets arrive. */
export function mountFrame(doc: Document = document): () => void {
  let style = doc.getElementById(FRAME_STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement("style");
    style.id = FRAME_STYLE_ID;
    style.textContent = frameCss;
  }
  const own = style;
  const keepLast = () => { if (doc.head.lastElementChild !== own) doc.head.appendChild(own); };
  keepLast();
  const watcher = new MutationObserver((records) => {
    if (records.some((record) => Array.from(record.addedNodes).some((node) => node !== own && isStyleNode(node)))) keepLast();
  });
  watcher.observe(doc.head, { childList: true });
  const root = doc.documentElement;
  const markSetup = (step: number | null | undefined) => root.classList.toggle("core-in-setup", step != null);
  markSetup(useStore.getState().setupStep);
  const unsubscribe = useStore.subscribe((state, previous) => { if (state.setupStep !== previous.setupStep) markSetup(state.setupStep); });
  return () => { watcher.disconnect(); unsubscribe(); };
}
