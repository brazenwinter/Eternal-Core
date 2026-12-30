// Core 2.3.0, the Discord widget pins anything (his 2.2.0 tour note "discord ( should be able to pin different things
// here)", board T22Discord): a friend, a group chat, a server, a text channel or a voice channel, first on the card in
// the order he sets, then who's online, then one line about the pin in focus.
//
// - Pinning: X › Pin to Control Center on a row of the Discord tab (a conversation, a server, a channel); X on a pin in
//   the widget unpins it or moves it. Aster's own friend pins (the tab's pin button) show here too.
// - A on a pin: a chat opens in the Discord tab, a server opens on its channels, a voice channel joins (the same join the
//   tab's Join voice uses, discord.ts joinDiscordVoice). A on a face opens the conversation with that friend.
// - Everything comes from what Core's Discord page already reads (discord.ts, discordData.ts). No token is ever read.
// Pins live in Core's own settings (eternal.discordPins), each with the Discord account it was pinned on, so another
// account's pins never show.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { t, errorText } from "../../i18n";
import { useInput } from "../../input";
import { toast, useStore } from "../../store";
import { api } from "../../api";
import {
  discordChannels, discordSnapshot, joinDiscordVoice, openDiscordLink, openDiscordTab, pinDiscordFriend, queueDiscordConversation,
  rememberDiscordChannels, visibleDiscordPins, DISCORD_HOME, type DiscordEntry, type DiscordFriend, type DiscordLink, type DiscordWidgetState,
} from "../../discord";
import { discordApi, type DiscordChannels, type DiscordMessages } from "../../discordData";
import { discordContacts, discordWidgetPeople } from "../../discordContacts";
import { discordPlainText } from "../../components/DiscordMarkup";
import { activityOf, DiscordAvatar, DiscordIcon, DiscordMark, presenceOf } from "../../components/DiscordParts";
import { guardDiscordChannels } from "../discordGuard";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { useWidgetOptions, WidgetOptionsSheet, type SheetRow } from "./options";
import "./discordPins.css";
import { useAfterOpen } from "./openSteps"; // Core 4.0.0 (tour 26): first reads after the open motion

export type CoreDiscordPinKind = "friend" | "group" | "server" | "text" | "voice";
/** One pin. `id`: the conversation (friend, group), the server, or the channel; `guild`: a channel's server. */
export type CoreDiscordPin = { kind: CoreDiscordPinKind; id: string; guild?: string; name: string; server?: string; avatar?: string; account?: string };

const snowflake = /^[0-9]{16,20}$/;
const MAX_PINS = 12;

/** A pin that can be kept: ids Discord could have made, nothing else. */
export function validPin(pin: Partial<CoreDiscordPin> | null | undefined): pin is CoreDiscordPin {
  if (!pin || typeof pin.id !== "string" || !snowflake.test(pin.id) || typeof pin.name !== "string") return false;
  if (pin.kind === "text" || pin.kind === "voice") return typeof pin.guild === "string" && snowflake.test(pin.guild);
  return pin.kind === "friend" || pin.kind === "group" || pin.kind === "server";
}
const samePin = (a: { kind: string; id: string }, b: { kind: string; id: string }) => a.id === b.id && (a.kind === b.kind
  || (a.kind === "friend" || a.kind === "group") === (b.kind === "friend" || b.kind === "group"));

/** The pins of the account signed in: Core's own, then Aster's friend pins that aren't among them. */
export function shownPins(saved: readonly CoreDiscordPin[], asterLinks: DiscordLink[] | undefined, state: DiscordWidgetState | null, connected: boolean) {
  if (!connected || !state || state.requiresLogin) return [];
  const account = state.accountId;
  const mine = saved.filter((pin) => validPin(pin) && (!pin.account || !account || pin.account === account));
  const friends = visibleDiscordPins(asterLinks, state, connected).filter((link) => snowflake.test(link.id) && !mine.some((pin) => pin.id === link.id))
    .map((link): CoreDiscordPin => ({ kind: "friend", id: link.id, name: link.name, avatar: link.avatar, account }));
  return [...mine, ...friends];
}

/** Pins a place, or unpins it when it's pinned. Answers whether it is pinned now, or null when nothing changed (4.0.0,
 *  code check N0335: a thirteenth pin is refused, and no "Unpinned" follows the refusal). */
export async function toggleDiscordPin(pin: CoreDiscordPin): Promise<boolean | null> {
  if (!validPin(pin)) return null;
  const saved = eternalSettings().discordPins;
  const links = useStore.getState().settings?.aster?.discordLinks ?? [];
  const here = saved.some((entry) => samePin(entry, pin)) || links.some((link) => link.id === pin.id && (pin.kind === "friend" || pin.kind === "group"));
  if (here) { await unpin(pin); return false; }
  if (saved.length >= MAX_PINS) { toast(t("Twelve pins is the most. Unpin one first."), "warn"); return null; }
  await setEternal({ discordPins: [...saved, { ...pin, name: pin.name.slice(0, 100) }] });
  api.log("info", `[core:discord] pinned a ${pin.kind}`);
  return true;
}

async function unpin(pin: CoreDiscordPin) {
  const saved = eternalSettings().discordPins;
  await setEternal({ discordPins: saved.filter((entry) => !samePin(entry, pin)) });
  // A friend pinned with the Discord tab's own pin button is Aster's: take it off there too (that call toggles).
  const links = useStore.getState().settings?.aster?.discordLinks ?? [];
  const aster = links.find((link) => link.id === pin.id);
  if (aster && (pin.kind === "friend" || pin.kind === "group")) await pinDiscordFriend(aster);
}

/** Moves a pin one place left or right in the order shown; the whole shown order is kept from then on. */
/** 4.0.0 (code check N0336): a pin change that couldn't be saved says so. */
const saveFailed = (error: unknown) => toast(errorText(error), "warn");

async function movePin(shown: CoreDiscordPin[], pin: CoreDiscordPin, step: -1 | 1) {
  const at = shown.findIndex((entry) => samePin(entry, pin));
  const to = at + step;
  if (at < 0 || to < 0 || to >= shown.length) return;
  const next = [...shown];
  [next[at], next[to]] = [next[to], next[at]];
  const account = discordSnapshot()?.accountId;
  const others = eternalSettings().discordPins.filter((entry) => account && entry.account && entry.account !== account);
  await setEternal({ discordPins: [...next, ...others].slice(0, MAX_PINS * 2) });
}

/** The pin's page on discord.com; a server opens on its first text channel Core knows, or not at all (Discord's links
 *  always name a channel). */
export function pinPlace(pin: CoreDiscordPin): string | null {
  if (pin.kind === "friend" || pin.kind === "group") return DISCORD_HOME + "/" + pin.id;
  if (pin.kind === "server") {
    const first = discordChannels(pin.id)?.find((entry) => !entry.kind || entry.kind === "text");
    return first ? `https://discord.com/channels/${pin.id}/${first.id}` : null;
  }
  return `https://discord.com/channels/${pin.guild}/${pin.id}`;
}

// ---- Opening a server or a channel in the Discord tab ----
// The tab reads this when it opens (views/DiscordTab.tsx, one line beside its own queued conversation).
let pendingPlace: { guild: string; channel?: string } | undefined;
export function takeCoreDiscordPlace() { const place = pendingPlace; pendingPlace = undefined; return place; }
export function openDiscordPlace(guild: string, channel?: string) {
  if (!snowflake.test(guild) || (channel && !snowflake.test(channel))) return;
  pendingPlace = { guild, channel };
  openDiscordTab();
}

/** A on a pin: chats open in the tab, a server on its channels, a voice channel joins. */
export function openPin(pin: CoreDiscordPin, leave: (action: () => void, restore?: boolean, showMain?: boolean) => void) {
  if (pin.kind === "voice" && pin.guild) {
    api.log("info", "[core:discord] joining a pinned voice channel");
    void joinDiscordVoice(pin.guild, pin.id).then((joined) => { if (joined) toast(t("Joined {name}", { name: pin.name }), "good", "discord"); });
    return;
  }
  leave(() => {
    if (pin.kind === "friend" || pin.kind === "group") { queueDiscordConversation(pin.id); openDiscordTab(); }
    else if (pin.kind === "server") openDiscordPlace(pin.id);
    else if (pin.guild) openDiscordPlace(pin.guild, pin.id);
  }, false, true);
}

// ---- The channels of pinned servers, read while the card is on screen ----
const channelListeners = new Set<() => void>();
let channelsVersion = 0;
function useChannelsVersion() {
  return useSyncExternalStore((listener) => { channelListeners.add(listener); return () => { channelListeners.delete(listener); }; }, () => channelsVersion);
}
async function readChannels(guild: string) {
  const answer = await discordApi<DiscordChannels>("channels", { guild }).catch(() => null);
  if (!answer || answer.guild !== guild || !Array.isArray(answer.channels)) return;
  const meta = answer as DiscordChannels & { route?: string; rolesKnown?: boolean };
  const channels = guardDiscordChannels(guild, answer.channels, discordChannels(guild), meta.route, meta.rolesKnown);
  if (channels === answer.channels) rememberDiscordChannels(guild, answer.channels);
  channelsVersion++;
  channelListeners.forEach((listener) => listener());
}
function useWatchPinnedChannels(guilds: string[], on: boolean) {
  const key = guilds.join(",");
  const settled = useAfterOpen(); // 4.0.0 (tour 26)
  useEffect(() => {
    if (!on || !key || !settled) return;
    let live = true;
    const all = key.split(",");
    const tick = async () => { for (const guild of all) { if (!live) return; await readChannels(guild); } };
    void tick();
    const timer = window.setInterval(() => void tick(), 20_000);
    return () => { live = false; window.clearInterval(timer); };
  }, [key, on, settled]);
}

/** The last message of the text channel in focus, read again every 15 s while it stays in focus. */
function useLastMessage(pin: CoreDiscordPin | undefined, on: boolean) {
  const [last, setLast] = useState<{ key: string; author: string; text: string; time?: string } | null>(null);
  const key = pin?.kind === "text" && pin.guild ? pin.guild + "/" + pin.id : "";
  const settled = useAfterOpen(); // 4.0.0 (tour 26)
  useEffect(() => {
    if (!on || !key || !pin?.guild || !settled) return;
    let live = true;
    const read = () => void discordApi<DiscordMessages>("messages", { guild: pin.guild, channel: pin.id }).then((answer) => {
      const message = answer?.channel === pin.id ? answer.messages?.at(-1) : undefined;
      if (!live || !message) return;
      const text = message.text ? discordPlainText(message.text.replace(/\|\|[\s\S]*?(?:\|\||$)/g, "•••"), message.refs) : message.images?.length ? t("Image") : "";
      setLast({ key, author: message.author, text, time: message.time });
    }, () => undefined);
    read();
    const timer = window.setInterval(read, 15_000);
    return () => { live = false; window.clearInterval(timer); };
  }, [key, on, settled]); // eslint-disable-line react-hooks/exhaustive-deps
  return last?.key === key ? last : null;
}

// ---- What a pin says ----
type PinView = { pin: CoreDiscordPin; badge?: number; status?: ReturnType<typeof presenceOf>; people?: { name: string; avatar?: string; speaking?: boolean }[];
  avatar?: string; kindLine: string; line: string };
const names = (list: { name: string }[]) => list.length === 1 ? list[0].name : list.length === 2 ? t("{a} and {b}", { a: list[0].name, b: list[1].name })
  : t("{a}, {b} and {n} more", { a: list[0].name, b: list[1].name, n: list.length - 2 });

function viewOf(pin: CoreDiscordPin, state: DiscordWidgetState | null): PinView {
  if (pin.kind === "friend" || pin.kind === "group") {
    const dm = state?.friends.find((friend) => friend.id === pin.id);
    const status = pin.kind === "friend" && dm ? presenceOf(dm) : undefined;
    const activity = dm ? activityOf(dm) : undefined;
    return { pin, badge: dm?.unread, status, avatar: dm?.avatar ?? pin.avatar, kindLine: t(pin.kind === "group" ? "Group chat" : "Friend"),
      line: dm?.unread ? t("{count} unread", { count: dm.unread }) : activity || (status === "online" ? t("Online") : status === "idle" ? t("Away")
        : status === "dnd" ? t("Do not disturb") : pin.kind === "group" ? t("Group chat") : t("Offline")) };
  }
  if (pin.kind === "server") {
    const guild = state?.guilds?.find((entry) => entry.id === pin.id);
    return { pin, badge: guild?.mentions, avatar: guild?.avatar ?? pin.avatar, kindLine: t("Server"),
      line: guild?.mentions ? t("{count} mentions", { count: guild.mentions }) : guild?.hasUnread ? t("New messages") : t("Nothing new") };
  }
  const channel: DiscordEntry | undefined = pin.guild ? discordChannels(pin.guild)?.find((entry) => entry.id === pin.id) : undefined;
  const server = state?.guilds?.find((entry) => entry.id === pin.guild)?.name ?? pin.server;
  if (pin.kind === "voice") {
    const people = channel?.voiceUsers ?? (channel?.users ?? []).map((name, at) => ({ name, avatar: channel?.userAvatars?.[at] ?? undefined, speaking: false }));
    const talking = people.filter((person) => person.speaking);
    return { pin, badge: people.length || undefined, people, kindLine: [t("Voice"), server].filter(Boolean).join(" · "),
      line: !people.length ? t("Nobody's in it") : talking.length ? t("{names} talking", { names: names(talking) })
        : people.length === 1 ? t("{name} is in it", { name: people[0].name }) : t("{names} are in it", { names: names(people) }) };
  }
  const count = channel?.mentions || (channel?.unread ?? 0);
  return { pin, badge: count || undefined, kindLine: [t("Text"), server].filter(Boolean).join(" · "),
    line: channel?.mentions ? t("{count} mentions", { count: channel.mentions }) : channel?.hasUnread ? t("New messages") : t("Nothing new") };
}

// ---- The card ----
type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;

/** The Discord card in Core mode, when no call is on (the call keeps Aster's own panel). */
export function CoreDiscordCard({ state, conversations, active, leave, priority }: {
  state: DiscordWidgetState | null; conversations: DiscordFriend[]; active: boolean; leave: Leave; priority: number;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const saved = useEternal("discordPins");
  const links = useStore((store) => store.settings?.aster?.discordLinks);
  const connected = useStore((store) => store.accounts?.discordLinked === true);
  const pins = useMemo(() => shownPins(saved, links, state, connected), [saved, links, state, connected]);
  const [focusKey, setFocusKey] = useState<string>("");
  useChannelsVersion();
  useWatchPinnedChannels([...new Set(pins.flatMap((pin) => pin.kind === "voice" || pin.kind === "text" ? [pin.guild!] : []))], active || pins.length > 0);

  const contacts = discordContacts(conversations, discordWidgetPeople(state));
  const online = contacts.people.filter((person) => { const status = presenceOf(person); return !!status && status !== "offline"; }).slice(0, 12);
  const views = pins.map((pin) => viewOf(pin, state));
  const focused = views.find((view) => "pin:" + view.pin.kind + ":" + view.pin.id === focusKey);
  const face = online.find((person) => "face:" + person.id === focusKey);
  const shown = focused ?? (face ? undefined : views[0]);
  const last = useLastMessage(shown?.pin, active);

  // Focus that fell off a pin that went away comes back to the card.
  useLayoutEffect(() => () => {
    const card = panel.current?.closest<HTMLElement>("[data-widget=discord]");
    if (card?.contains(card.ownerDocument.activeElement)) card.focus({ preventScroll: true });
  }, []);

  const options = useWidgetOptions("discord", active, priority);
  const rows: SheetRow[] = focused ? [
    { id: "unpin", title: t("Unpin"), icon: <DiscordIcon name="pin" />, press: () => void unpin(focused.pin).catch(saveFailed) }, // 4.0.0 (N0336)
    { id: "left", title: t("Move left"), disabled: views[0] === focused, stay: true, press: () => void movePin(pins, focused.pin, -1).catch(saveFailed) },
    { id: "right", title: t("Move right"), disabled: views[views.length - 1] === focused, stay: true, press: () => void movePin(pins, focused.pin, 1).catch(saveFailed) },
    { id: "open", title: t("Open in Discord"), icon: <DiscordMark />, press: () => {
      const pin = focused.pin;
      leave(() => { if (pin.kind === "friend" || pin.kind === "group") { queueDiscordConversation(pin.id); openDiscordTab(); }
        else openDiscordPlace(pin.kind === "server" ? pin.id : pin.guild!, pin.kind === "server" ? undefined : pin.id); }, false, true);
    } },
  ] : [
    { id: "tab", title: t("Open the Discord tab"), icon: <DiscordMark />, press: () => leave(openDiscordTab, false, true) },
    { id: "how", title: t("Pin something"), sub: t("X on any row in the Discord tab"), icon: <DiscordIcon name="pin" />, press: () => leave(openDiscordTab, false, true) },
  ];

  const keyOf = (pin: CoreDiscordPin) => "pin:" + pin.kind + ":" + pin.id;
  const time = last?.time ? new Date(last.time) : undefined;
  // Leaving the card's buttons (B) forgets the pin in focus, so X on the card gives the card's own options.
  // 3.3.0 (3.2.0 tour D1, "says the same thing twice"): with no pins the row keeps its one line, the foot line only shows
  // for something focused, and the friends online take the room the pins would have had.
  const quiet = !views.length && !face && !shown;
  return <div ref={panel} className={`core-dpins${views.length ? "" : " is-nopins"}`} onBlur={(event) => {
    if (options.open) return;
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFocusKey("");
  }}>
    <header className="core-dpins-head">
      <strong><DiscordMark />{t("Friends")}</strong>{/* 3.3.0 (T25FriendsServices): one Friends card, the mark says whose */}
      <span>{online.length ? t("{count} online", { count: online.length }) : ""}</span>
    </header>
    <p className="core-dpins-label">{t("Pinned")}</p>
    <div className="core-dpins-row" role="group" aria-label={t("Pinned")}>
      {views.length ? views.map((view) => <button key={keyOf(view.pin)} type="button" className={`core-dpin is-${view.pin.kind}`}
        data-cc-widget-control={"discord-" + keyOf(view.pin)} aria-current={view === shown || undefined}
        aria-label={[view.pin.name, view.kindLine, view.line].join(", ")}
        onFocus={(event) => { setFocusKey(keyOf(view.pin)); event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" }); }}
        onMouseEnter={() => setFocusKey(keyOf(view.pin))} onClick={() => openPin(view.pin, leave)}>
        <PinFace view={view} />
        <b>{view.pin.kind === "text" ? "#" + view.pin.name : view.pin.name}</b>
      </button>) : <p className="core-dpins-empty">{t("X on a chat, server or channel in the Discord tab pins it here.")}</p>}
    </div>
    <p className="core-dpins-label">{online.length ? t("Online · {count}", { count: online.length }) : t("Nobody online")}</p>
    <div className="core-dpins-faces" role="group" aria-label={t("Online")}>
      {online.map((person) => {
        const dm = contacts.match(person);
        return <button key={person.id} type="button" className="core-dpins-face" data-cc-widget-control={"discord-face:" + person.id}
          aria-label={[person.name, activityOf(person)].filter(Boolean).join(", ")} aria-current={face === person || undefined}
          onFocus={() => setFocusKey("face:" + person.id)} onMouseEnter={() => setFocusKey("face:" + person.id)}
          onClick={() => leave(() => { if (dm) queueDiscordConversation(dm.id); openDiscordTab(); }, false, true)}>
          <DiscordAvatar name={person.name} src={person.avatar ?? dm?.avatar} status={presenceOf(person)} />
        </button>;
      })}
    </div>
    {!quiet && <div className="core-dpins-line" aria-live="polite">
      {face ? <><span className="core-dpins-line-head"><b>{face.name}</b><small>{t("Friend")}</small></span>
          <span className="core-dpins-line-text">{activityOf(face) || t("Online")}</span></>
        : shown ? <><span className="core-dpins-line-head">
            <PinIcon kind={shown.pin.kind} /><b>{shown.pin.name}</b><small>{shown.pin.kind === "text" && shown.pin.server ? t("in {server}", { server: shown.pin.server }) : shown.kindLine}</small>
            {time && Number.isFinite(+time) && <time>{time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>}
            {active && <span className="core-dpins-a">{shown.pin.kind === "voice" ? t("Join") : t("Open")}</span>}
          </span>
          <span className="core-dpins-line-text">
            {shown.people?.length ? <span className="core-dpins-mini">{shown.people.slice(0, 4).map((person, at) =>
              <DiscordAvatar key={person.name + at} name={person.name} src={person.avatar} size="xs" />)}</span> : null}
            {last ? <><b>{last.author}:</b> {last.text}</> : shown.line}
          </span></>
        : null}
    </div>}
    {options.open && <WidgetOptionsSheet title={focused ? (focused.pin.kind === "text" ? "#" + focused.pin.name : focused.pin.name) : t("Discord")}
      meta={focused ? focused.kindLine : undefined} rows={rows} onClose={options.close} priority={priority + 5} anchor={panel} />}
  </div>;
}

function PinIcon({ kind }: { kind: CoreDiscordPinKind }) {
  return kind === "voice" ? <DiscordIcon name="speaker" /> : kind === "text" ? <span className="core-dpins-hash">#</span>
    : kind === "group" ? <DiscordIcon name="users" /> : kind === "server" ? <DiscordIcon name="globe" /> : <DiscordIcon name="user" />;
}

function PinFace({ view }: { view: PinView }) {
  const { pin } = view;
  if (pin.kind === "friend") return <DiscordAvatar name={pin.name} src={view.avatar} size="lg" status={view.status} badge={view.badge} />;
  if (pin.kind === "group") return <DiscordAvatar name={pin.name} src={view.avatar} size="lg" badge={view.badge} />;
  if (pin.kind === "server") return <DiscordAvatar name={pin.name} src={view.avatar} size="lg" square badge={view.badge} />;
  return <span className={`core-dpin-tile is-${pin.kind}`} aria-hidden="true">
    {pin.kind === "voice" ? <DiscordIcon name="speaker" /> : <span className="core-dpins-hash">#</span>}
    {!!view.badge && <em>{view.badge > 99 ? "99+" : view.badge}</em>}
  </span>;
}

// ---- The Discord tab: X › Pin to Control Center ----

/** What the tab knows about the row in focus, to make it a pin. */
export type DiscordTabPlaces = {
  account?: string; dms: (DiscordFriend & { users?: string[] })[]; guilds: DiscordEntry[]; guild?: DiscordEntry; channels?: DiscordEntry[];
};

/** The pin for a row of the Discord tab (its data-dc-key), or nothing for a row that can't be pinned. */
export function discordPinFor(key: string | undefined, places: DiscordTabPlaces): CoreDiscordPin | null {
  if (!key) return null;
  const [kind, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  if (!snowflake.test(id)) return null;
  if (kind === "dm") {
    const dm = places.dms.find((entry) => entry.id === id);
    if (!dm) return null;
    const group = !dm.recipientId && (dm.users?.length ?? 0) !== 1 && !/\/avatars\//.test(dm.avatar ?? "");
    return { kind: group ? "group" : "friend", id, name: dm.name, avatar: dm.avatar, account: places.account };
  }
  if (kind === "guild") {
    const guild = places.guilds.find((entry) => entry.id === id);
    return guild ? { kind: "server", id, name: guild.name, avatar: guild.avatar, account: places.account } : null;
  }
  if (kind === "ch" && places.guild) {
    const channel = places.channels?.find((entry) => entry.id === id);
    if (!channel) return null;
    const voice = channel.kind === "voice" || channel.kind === "stage";
    return { kind: voice ? "voice" : "text", id, guild: places.guild.id, server: places.guild.name, name: channel.name, account: places.account };
  }
  return null;
}

/**
 * X on a conversation, a server or a channel of the Discord tab opens a small sheet: Pin to Control Center (or Unpin),
 * Open in a browser. Drawn by the tab (one line in views/DiscordTab.tsx); it takes X only on those rows, so the tab's
 * own X (pictures) and every other button stay the tab's.
 */
export function CoreDiscordPinOptions({ root, priority, active, places }: {
  root: RefObject<HTMLElement | null>; priority: number; active: boolean; places: () => DiscordTabPlaces;
}) {
  const [sheet, setSheet] = useState<{ pin: CoreDiscordPin; row: HTMLElement } | null>(null);
  const saved = useEternal("discordPins");
  const links = useStore((store) => store.settings?.aster?.discordLinks);
  useInput((action, repeat) => {
    if (action !== "x") return false;
    const focused = root.current?.ownerDocument.activeElement;
    const row = focused instanceof HTMLElement && root.current?.contains(focused) ? focused.closest<HTMLElement>("[data-dc-key]") : null;
    const pin = discordPinFor(row?.dataset.dcKey, places());
    if (!row || !pin) return false;
    if (!repeat) setSheet({ pin, row });
    return "silent";
  }, priority + 1, active && !sheet);
  if (!sheet) return null;
  const { pin } = sheet;
  const pinned = saved.some((entry) => samePin(entry, pin)) || (!!links?.some((link) => link.id === pin.id) && (pin.kind === "friend" || pin.kind === "group"));
  const title = pin.kind === "text" ? "#" + pin.name : pin.name;
  const close = () => { setSheet(null); if (sheet.row.isConnected) sheet.row.focus({ preventScroll: true }); };
  return <WidgetOptionsSheet title={t("Options")} meta={title} anchor={root} priority={priority + 2} onClose={close} rows={[
    { id: "pin", title: t(pinned ? "Unpin from Control Center" : "Pin to Control Center"), icon: <DiscordIcon name="pin" />,
      press: () => void toggleDiscordPin(pin).then((now) => { if (now !== null) toast(t(now ? "Pinned to Control Center" : "Unpinned"), "good", "discord"); }, saveFailed) },
    { id: "browser", title: t("Open in a browser"), icon: <DiscordIcon name="globe" />, disabled: !pinPlace(pin), press: () => {
      const place = pinPlace(pin);
      if (place) void openDiscordLink(place);
    } },
  ]} />;
}
