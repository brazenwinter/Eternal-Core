// Core 3.0.0: Core's own small pictures for radial picks (M3Radial: "Pictures come from Core's own set") and button sets (M3Sets).
// Line icons on a 24 box, drawn with the stroke so they take the accent. Picking a picture names the pick until you rename it.
export const PICK_ICONS: [string, string, string][] = [
  ["sword", "Sword", "M14.5 3.5 20 3l-.5 5.5L9 19l-2-2zM5 15l4 4M4 20l2.5-2.5"],
  ["bow", "Bow", "M6 3c6 3 9 9 6 18M6 3l12 18M3 12h8M9 9l2 3-2 3"],
  ["potion", "Potion", "M9 3h6M10 3v5l-4 6a4 4 0 0 0 3.5 6h5A4 4 0 0 0 18 14l-4-6V3M7.5 14h9"],
  ["map", "Map", "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"],
  ["torch", "Torch", "M10 11h4l-1 10h-2zM12 3c2 2 3 3.5 3 5a3 3 0 0 1-6 0c0-1.5 1-3 3-5z"],
  ["bag", "Bag", "M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2"],
  ["shield", "Shield", "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"],
  ["bomb", "Bomb", "M11 21a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM15 7l2-2M18 3l1 1M16 2v1"],
  ["heal", "Heal", "M12 21s-8-5-8-11a4.5 4.5 0 0 1 8-3 4.5 4.5 0 0 1 8 3c0 6-8 11-8 11zM12 9v5M9.5 11.5h5"],
  ["gun", "Gun", "M3 9h15l2 2v2H11l-2 5H6l1-5H3z"],
  ["key", "Key", "M8 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 11h9M18 11v3M21 11v2"],
  ["magic", "Spell", "M5 19 15 9M14 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1zM19 11l.7 1.3L21 13l-1.3.7L19 15l-.7-1.3L17 13l1.3-.7z"],
  ["star", "Star", "M12 3l2.6 5.6L20 9.3l-4 4.1.9 5.6L12 16.3 7.1 19l.9-5.6-4-4.1 5.4-.7z"],
  ["dot", "Pick", "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"],
];
export const SET_ICONS: [string, string, string][] = [
  ["walk", "Gameplay", "M13 4a1.5 1.5 0 1 0 0 .01M10 21l2-6 3 3v3M9 12l2-4 4 2 2 3M11 8l-3 3"],
  ["menu", "Menus", "M4 6h16M4 12h16M4 18h10"],
  ["car", "Car", "M5 16h14v-4l-2-5H7l-2 5zM5 16v2M19 16v2M7 13h.01M17 13h.01"],
  ["plane", "Plane", "M3 13l7-2 4-7 2 1-2 6 6 2v2l-7-1-2 5h-2l1-5-7 1z"],
  ["star", "Star", "M12 3l2.6 5.6L20 9.3l-4 4.1.9 5.6L12 16.3 7.1 19l.9-5.6-4-4.1 5.4-.7z"],
];

export function LineIcon({ path, className }: { path: string; className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

export const pickIcon = (id: string) => PICK_ICONS.find(([key]) => key === id) ?? PICK_ICONS[PICK_ICONS.length - 1];
export const setIcon = (id: string) => SET_ICONS.find(([key]) => key === id) ?? SET_ICONS[SET_ICONS.length - 1];
