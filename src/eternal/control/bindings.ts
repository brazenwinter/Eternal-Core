// The words for Core Control's bindings: Xbox buttons and sticks, keyboard keys, mouse buttons and wheel, media keys,
// Core's own actions, or nothing (Mark II spec › What you can change in 2.0.0; media and Core actions since 2.5.0).
// The data lives in bindingData.ts (plain, for node tests); the grouped list is pickerModel.ts.
import { t } from "../../i18n";
import { CORE_ACTIONS, KEYS, MEDIA, MOUSE, PAD, STICK, TRIGGERS, defaultBinding, isRemap, normalBinding } from "./bindingData";

export { KEYS, defaultBinding, isRemap, normalBinding };

export type Choice = { value: string; label: string; group: "pad" | "stick" | "key" | "mouse" | "media" | "core" | "none" };

export function bindingLabel(binding: string | undefined): string {
  if (!binding || binding === "none") return t("Nothing");
  const value = normalBinding(binding);
  const [kind, rest] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
  if (kind === "pad") return t([...PAD, ...TRIGGERS].find(([id]) => id === rest)?.[1] ?? rest.toUpperCase());
  if (kind === "stick") return t(STICK.find(([id]) => id === rest)?.[1] ?? rest);
  if (kind === "key") {
    const vk = Number(rest);
    const media = MEDIA.find(([code]) => code === vk)?.[1];
    if (media) return t(media);
    return KEYS.find(([code]) => code === vk)?.[1] ?? t("Key {n}", { n: rest });
  }
  if (kind === "mouse") return t(MOUSE.find(([id]) => id === rest)?.[1] ?? rest);
  if (kind === "core") return t(CORE_ACTIONS.find(([id]) => id === rest)?.[1] ?? rest);
  return binding;
}

/** Everything a control can send, in one list (the Control Center card's small list; the page uses the grouped picker). */
export function choices(): Choice[] {
  return [
    ...[...PAD, ...TRIGGERS].map(([id, label]) => ({ value: `pad:${id}`, label: t(label), group: "pad" as const })),
    ...STICK.map(([id, label]) => ({ value: `stick:${id}`, label: t(label), group: "stick" as const })),
    ...KEYS.map(([vk, label]) => ({ value: `key:${vk}`, label, group: "key" as const })),
    ...MOUSE.map(([id, label]) => ({ value: `mouse:${id}`, label: t(label), group: "mouse" as const })),
    ...MEDIA.map(([vk, label]) => ({ value: `key:${vk}`, label: t(label), group: "media" as const })),
    ...CORE_ACTIONS.map(([id, label]) => ({ value: `core:${id}`, label: t(label), group: "core" as const })),
    { value: "none", label: t("Nothing"), group: "none" as const },
  ];
}

/** The headings the one-list choices are grouped under. */
export function choiceGroups(): Record<Choice["group"], string> {
  return { pad: t("Buttons"), stick: t("Sticks"), key: t("Keyboard"), mouse: t("Mouse"), media: t("Media"), core: t("Core actions"), none: t("Nothing") };
}
