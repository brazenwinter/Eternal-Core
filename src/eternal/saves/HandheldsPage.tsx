// Core 3.1.0 (board M31Handhelds, "Your handhelds, in Core"): the Thor and the Portal as RomM knows them: when each was
// last here, whether it has every newest save, whether it streams from this PC, and what it sent last. A opens one; its own
// page has its saves by day, the games waiting for a choice, streaming with a PIN, and where to remove it in RomM.
// Read only: nothing here changes a handheld in RomM (Core never deletes on the server).
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { toast, useStore } from "../../store";
import { useMeanings } from "../controls/useMeanings";
import { SEC } from "../look/motion";
import { pairDevice, refreshVibepollo, useVibepollo } from "../streaming/vibepollo";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { DeviceArt, DeviceIcon, kindOf, type DeviceKind } from "./handheldArt";
import { handheldSaves, lastHere, streamsFromHere, whenShort, dayWords } from "./savesModel";
import { Cover, PAGE_PRIORITY, SavePage } from "./SavesPage";
import { closeSavePage, loadHandhelds, nowSeconds, openAllSaves, openPair, useSaveScreens, type Handheld } from "./screens";

const asKind = (kind: string): DeviceKind => kindOf(null, kind) === "server" ? "other" : kindOf(null, kind);

function streamWord(ready: boolean | null) {
  if (ready === null) return { label: t("Set up in Streaming"), tone: "core-sv-dim" };
  return ready ? { label: t("Ready"), tone: "core-sv-good" } : { label: t("Not set up"), tone: "core-sv-ask" };
}

export function HandheldsPage({ open: initialOpen }: { open?: string }) {
  const data = useSaveScreens((state) => state.handhelds);
  const loading = useSaveScreens((state) => state.loading === "handhelds");
  const clients = useVibepollo((state) => state.clients);
  const games = useStore((state) => state.games);
  const [focus, setFocus] = useState(0);
  const [open, setOpen] = useState<string | null>(initialOpen ?? null);
  const [options, setOptions] = useState(false);
  const [pin, setPin] = useState<Handheld | null>(null);
  useEffect(() => { void refreshVibepollo(); }, []);
  const list = data?.list ?? [];
  const opened = list.find((device) => device.id === open) ?? null;
  const now = nowSeconds();
  const byTitle = useMemo(() => new Map(games.map((game) => [game.name.toLowerCase(), game])), [games]);
  const active = !opened && !options && !pin;
  useInput((action: Action, _repeat, phase) => {
    if (phase === "release") return false;
    if (action === "left" || action === "right") {
      const next = Math.max(0, Math.min(list.length - 1, focus + (action === "right" ? 1 : -1)));
      if (next === focus) return "edge";
      setFocus(next);
      return;
    }
    if (action === "a") {
      if (!data?.configured) { openPair(); return; }
      const device = list[focus];
      if (device) setOpen(device.id);
      return;
    }
    return false;
  }, PAGE_PRIORITY, active);
  useMeanings("screen", { back: () => closeSavePage(), options: () => setOptions(true) }, PAGE_PRIORITY, active);
  useHints([...(list.length || !data?.configured ? [["a", data?.configured === false ? "Connect" : "Open"] as ["a", string]] : []), ["x", "Options"], ["b", "Back"]], PAGE_PRIORITY, active);

  return <SavePage label={t("Your handhelds")}>
    <div className="core-sv-crumb">{opened ? t("Handhelds") : t("Settings  ›  Emulation")}</div>
    <h1 className="core-sv-title">{opened ? opened.short : t("Handhelds")}</h1>
    {!opened && (data && !data.configured ? <div className="core-sv-empty">
      <h2>{t("Connect Core to RomM first")}</h2>
      <p className="core-sv-quiet">{t("Your handhelds show up here once Core can read your server. A connects with a code, no password.")}</p>
    </div> : data?.problem ? <div className="core-sv-empty">
      <h2>{t(data.problem)}</h2>
      <p className="core-sv-quiet">{t("Core shows your handhelds again when your server answers.")}</p>
    </div> : !list.length ? <div className="core-sv-empty">
      <h2>{loading || !data ? t("Looking for your handhelds…") : t("No handheld has synced yet")}</h2>
      {!loading && data && <p className="core-sv-quiet">{t("Play through Cocoon on a handheld. After its first save, your server lists it and it shows up here.")}</p>}
    </div> : <>
      <div className="core-sv-hands">
        {list.map((device, index) => {
          const saves = handheldSaves(device, t);
          const stream = streamWord(streamsFromHere(device, clients));
          return <section key={device.id} className={`core-sv-hand${index === focus ? " is-focused" : ""}`} aria-label={device.short}
            role="button" data-ui-click="" onClick={() => { setFocus(index); setOpen(device.id); }}>
            <div className="core-sv-hand-top">
              <DeviceArt kind={asKind(device.kind)} width={device.kind === "portal" ? 240 : 220} />
              <div>
                <h2>{device.short}</h2>
                <div className="core-sv-hand-seen">{lastHere(device.lastSeen, now, t)}</div>
                <div className="core-sv-hand-row">{t("Saves")}<b className={saves.tone === "good" ? "core-sv-good" : saves.tone === "ask" ? "" : "core-sv-dim"}>{saves.label}</b></div>
                <div className="core-sv-hand-row">{t("Streams from this PC")}<b className={stream.tone}>{stream.label}</b></div>
              </div>
            </div>
            <hr />
            <div className="core-sv-hand-recent">
              <h3>{t("Last saves from it")}</h3>
              {device.recent.length ? <ul>{device.recent.slice(0, 2).map((recent) => <li key={`${recent.romId}-${recent.at}`}>
                <Cover game={byTitle.get(recent.title.toLowerCase())} title={recent.title} />
                <div><b>{recent.title || t("A game")}</b><small>{whenShort(recent.at, now, t)}</small></div>
              </li>)}</ul> : <p className="core-sv-quiet core-sv-dim">{t("Nothing your server can trace to it yet.")}</p>}
            </div>
          </section>;
        })}
      </div>
      <p className="core-sv-hands-note">{t("Play through Cocoon on a handheld. That is what sends its saves.")}</p>
    </>)}
    <AnimatePresence>{opened && <OneHandheld key={opened.id} device={opened} onBack={() => setOpen(null)} onPin={() => setPin(opened)} blocked={!!pin || options} />}</AnimatePresence>
    <AnimatePresence>{pin && <PinPanel key="pin" device={pin} onClose={() => setPin(null)} />}</AnimatePresence>
    <OptionsSheet open={options} title={t("Handhelds")} onClose={() => setOptions(false)} priority={Layer.modal}
      sections={[{ rows: [
        { id: "again", label: t("Look again"), sub: t("Asks your server for its device list"), icon: SHEET_ICONS.refresh, run: () => { void loadHandhelds(); void refreshVibepollo(); } },
        { id: "pair", label: t("Connect to RomM"), sub: t("With a code, no password"), icon: SHEET_ICONS.key, run: () => openPair() },
      ] }]} />
  </SavePage>;
}

// ---- One handheld opened ----

type Row = { id: string; label: string; sub: string; value?: { label: string; tone: string }; icon: DeviceKind | "list" | "choose" | "remove"; run: () => void };

function OneHandheld({ device, onBack, onPin, blocked }: { device: Handheld; onBack: () => void; onPin: () => void; blocked: boolean }) {
  const clients = useVibepollo((state) => state.clients);
  const login = useVibepollo((state) => state.host?.login);
  const [focus, setFocus] = useState(0);
  const [removeInfo, setRemoveInfo] = useState(false);
  const now = nowSeconds();
  const ready = streamsFromHere(device, clients);
  const rows: Row[] = [
    { id: "saves", label: t("Every save from it"), sub: t(device.thisMonth === 1 ? "1 this month" : "{n} this month", { n: String(device.thisMonth) }), icon: "list", run: () => setFocus(0) },
    { id: "choose", label: t("Saves to choose between"), sub: device.toChoose ? t(device.toChoose === 1 ? "1 game" : "{n} games", { n: String(device.toChoose) }) : t("None"),
      icon: "choose", run: () => { if (device.toChoose) openAllSaves(); else toast(t("Nothing from the {device} waits for a choice.", { device: device.short }), "info"); } },
    { id: "stream", label: t("Play a PC game on it"), sub: t("Streams from here"), value: streamWord(ready), icon: asKind(device.kind),
      run: () => { if (!login) toast(t("Sign in to Vibepollo in Settings › Streaming first, then pair the {device} here.", { device: device.short }), "info"); else onPin(); } },
    { id: "remove", label: t("Remove from RomM"), sub: t("It asks to connect again"), icon: "remove", run: () => setRemoveInfo(true) },
  ];
  const active = !blocked && !removeInfo;
  useInput((action: Action, _repeat, phase) => {
    if (phase === "release") return false;
    if (action === "up" || action === "down") {
      const next = Math.max(0, Math.min(rows.length - 1, focus + (action === "down" ? 1 : -1)));
      if (next === focus) return "edge";
      setFocus(next);
      return;
    }
    if (action === "a") { rows[focus]?.run(); return; }
    return false;
  }, PAGE_PRIORITY + 1, active);
  useMeanings("item", { back: onBack }, PAGE_PRIORITY + 1, active);
  useHints([["a", "Select"], ["b", "Back"]], PAGE_PRIORITY + 1, active);
  const days = groupByDay(device.recent, now);
  return <motion.div className="core-sv-one" style={{ position: "absolute", inset: "11.5rem 0 0 0", background: "#000", marginTop: 0 }}
    initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: SEC.move }}>
    <div>
      {rows.map((row, index) => <div key={row.id} className={`core-sv-one-row core-sv-focus${index === focus ? " is-focused" : ""}`} role="button" data-ui-click=""
        onClick={() => { setFocus(index); row.run(); }}>
        {row.icon === "list" ? <svg viewBox="0 0 44 34" fill="none" aria-hidden="true"><path d="M12 8h22M12 17h22M12 26h22" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
          : row.icon === "choose" ? <svg viewBox="0 0 44 34" fill="none" aria-hidden="true"><rect x="6" y="6" width="14" height="22" rx="3" stroke="currentColor" strokeWidth="2" /><rect x="24" y="6" width="14" height="22" rx="3" stroke="currentColor" strokeWidth="2" /></svg>
          : row.icon === "remove" ? <svg viewBox="0 0 44 34" fill="none" aria-hidden="true"><path d="M14 9h16M18 9V6h8v3M15 9l1.4 19h11.2L29 9" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
          : <DeviceIcon kind={row.icon} />}
        <div><b>{row.label}</b><small>{row.sub}</small></div>
        {row.value && <em className={row.value.tone}>{row.value.label}</em>}
      </div>)}
    </div>
    <div className="core-sv-one-art">
      <DeviceArt kind={asKind(device.kind)} width={device.kind === "thor" ? 360 : 380} view={device.kind === "thor" ? "top" : "front"} />
      <div className="core-sv-quiet">{lastHere(device.lastSeen, now, t)}</div>
      {focus === 0 && <div className="core-sv-one-days" style={{ alignSelf: "stretch", maxHeight: "18rem", overflow: "hidden" }}>
        {days.length ? days.map(([day, saves]) => <div key={day}><h3>{day}</h3>{saves.map((save) => <p key={`${save.romId}-${save.at}`}>{save.title || t("A game")}</p>)}</div>)
          : <p className="core-sv-quiet core-sv-dim">{t("Nothing your server can trace to it yet.")}</p>}
      </div>}
    </div>
    <OptionsSheet open={removeInfo} title={t("Remove from RomM")} context={device.short} onClose={() => setRemoveInfo(false)} priority={Layer.modal}
      note={t("Core never removes anything on your server.")}
      sections={[{ rows: [{ id: "ok", label: t("Do it in RomM"), sub: t("Open your RomM's page, then your devices, and remove the {device}. It asks to connect again next time.", { device: device.short }),
        icon: SHEET_ICONS.external, run: () => {} }] }]} />
  </motion.div>;
}

function groupByDay(saves: Handheld["recent"], now: number): [string, Handheld["recent"]][] {
  const out: [string, Handheld["recent"]][] = [];
  for (const save of saves.slice(0, 12)) {
    const day = dayWords(save.at, now, t);
    const last = out[out.length - 1];
    if (last && last[0] === day) last[1].push(save); else out.push([day, [save]]);
  }
  return out;
}

// ---- Streaming set up with a PIN ----

function PinPanel({ device, onClose }: { device: Handheld; onClose: () => void }) {
  const [digits, setDigits] = useState([0, 0, 0, 0]);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const priority = Layer.modal + 2;
  useInput((action: Action, _repeat, phase) => {
    if (phase === "release") return "silent";
    if (action === "left" || action === "right") { setAt((index) => Math.max(0, Math.min(3, index + (action === "right" ? 1 : -1)))); return; }
    if (action === "up" || action === "down") { setDigits((list) => list.map((digit, index) => index === at ? (digit + (action === "up" ? 1 : 9)) % 10 : digit)); return; }
    if (action === "a" && !busy) {
      setBusy(true);
      void pairDevice(digits.join("")).finally(() => { setBusy(false); void refreshVibepollo(); onClose(); });
      return;
    }
    if (action === "b") { onClose(); return; }
    return "silent";
  }, priority);
  useHints([["a", busy ? "Pairing…" : "Pair"], ["b", "Cancel"]], priority);
  return <motion.div className="core-sv-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    <motion.section className="core-sv-pin" initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: SEC.move }} aria-label={t("Type the PIN it shows")}>
      <DeviceArt kind={asKind(device.kind)} width={360} />
      <div>
        <h2>{t("Type the PIN it shows")}</h2>
        <p>{t("Open Moonlight on the {device} and pick this PC. It shows four numbers.", { device: device.short })}</p>
        <div className="core-sv-digits">{digits.map((digit, index) => <span key={index} className={`core-sv-digit core-sv-focus${index === at ? " is-focused" : ""}`}>{digit}</span>)}</div>
        <p>{t("Then it's set up for good.")}</p>
        <div style={{ marginTop: "2rem" }}><span className="core-sv-button" role="button" data-ui-click="" onClick={onClose}>{t("Cancel")}</span></div>
      </div>
    </motion.section>
  </motion.div>;
}
