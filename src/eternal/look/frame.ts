// Core 3.0.0 (review item M2): the page frame. frame.css is the one stylesheet that says where every page ends and that
// pages carry no grey boxes; it overrides each page's own CSS, so it has to come after all of them. Pages are loaded on
// demand and Vite appends their stylesheets to <head> as they arrive, so an ordinary import would sit before them. Here
// the frame's stylesheet is one <link id="core-frame"> that is moved back to the end of <head> whenever a stylesheet is
// added after it. Every rule in it is scoped to Core's look (:root:not(.core-aster-mode)), so Aster mode needs nothing
// here. It also marks <html> with .core-in-setup while setup runs, because setup still shows Aster's full footer.
// Core 3.5.0 (tour item 1): it was a <style> filled at run time, which the content security policy refuses (Tauri adds a
// nonce to style-src, and then 'unsafe-inline' no longer counts), so on his PC the frame never applied. Now Vite bundles
// frame.css like Core's other CSS, as a file of the app's own ('self'), and the page links it.
import frameHref from "./frame.css?url";
import { useStore } from "../../store";

export const FRAME_STYLE_ID = "core-frame";

/** True when a node added to <head> is a stylesheet that could land after the frame's. */
export function isStyleNode(node: { nodeName: string }): boolean {
  return node.nodeName === "STYLE" || node.nodeName === "LINK";
}

/** Puts the frame's stylesheet last in <head> (once), and keeps it last as page stylesheets arrive. */
export function mountFrame(doc: Document = document): () => void {
  let link = doc.getElementById(FRAME_STYLE_ID) as HTMLLinkElement | null;
  if (!link) {
    link = doc.createElement("link");
    link.id = FRAME_STYLE_ID;
    link.rel = "stylesheet";
    link.href = frameHref;
  }
  const own = link;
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
