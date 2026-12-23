// Core 2.5.0 (his 2.4.0 tour, "PIP opens home then core, it can just go straight to core"): a screen that opens the Control
// Center for a reason can ask for the widget it should land on (pipHome.ts asks for the Player card, where the video
// docks). The Control Center takes the request once as it opens (one hook in QuickMenu.tsx); without one it opens as
// always. A leaf with no imports.

let wanted: { id: string; at: number } | null = null;

/** The next Control Center to open lands on widget `id` (within two seconds, else the request lapses). */
export function requestWidgetFocus(id: string) { wanted = { id, at: Date.now() }; }

/** The Control Center as it opens: the widget asked for, once. */
export function takeWidgetFocus(): string | null {
  const request = wanted;
  wanted = null;
  return request && Date.now() - request.at < 2000 ? request.id : null;
}
