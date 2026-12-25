// Core 3.3.0: the Friends tab's icon, two people as on board T25Friends, drawn in Aster's icon style (stroked 24px paths),
// and each service's own mark in its colour, the one place that draws them for the page, the widget and the notices.
import { SourceIcon } from "../../components/Glyph";
import { DiscordMark } from "../../components/DiscordParts";
import type { FriendsService } from "./friendsRules";
import "./friends.css";

/** The icon kind HomeMediaIcon draws as the two people (one line there, marked `Core`). */
export const FRIENDS_ICON = "core-friends";

export function FriendsIcon() {
  return <svg className="aster-icon core-friends-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8.6" cy="8" r="3.3" />
    <path d="M2.6 19.4v-1a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v1" />
    <circle cx="17" cy="8.8" r="2.4" />
    <path d="M17.4 13.6a4 4 0 0 1 4 4v1.4" />
  </svg>;
}

/** A service's mark on its own colour: Discord's, Steam's or Xbox's. */
export function ServiceMark({ service }: { service: FriendsService }) {
  return <span className={`core-fmark is-${service}`} aria-hidden="true">{service === "discord" ? <DiscordMark /> : <SourceIcon source={service} />}</span>;
}
