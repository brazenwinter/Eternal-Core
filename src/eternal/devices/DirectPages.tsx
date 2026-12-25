// Core 3.3.0 (board T25SteamSignIn), over Settings and wherever a direct download needs them: Sign in to Steam by QR code, what
// a Ubisoft sign-in does said before it, and the one small game a store is tried on first. Core never sees a password: Steam's
// stays in his phone's app, Ubisoft's goes to Ubisoft's own page. What Core keeps is in Windows' Credential Manager.
// The board's "New code in 0:24": Steam doesn't say how long a code lasts, so there is no countdown; a code that runs out is
// replaced by itself (aurelia_steam.rs sends the new one).
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import qrcode from "qrcode-generator";
import { isTauri } from "../../api";
import { useHints } from "../../components/Hints";
import { errorText, t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { toast, useStore } from "../../store";
import { onSteamDownloadsQr, steamDownloadsCancelSignIn, steamDownloadsSignIn } from "../../steamDownloads";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { useMeanings } from "../controls/useMeanings";
import { CURVE, SEC } from "../look/motion";
import { SavePage } from "../saves/SavesPage";
import { OptionsSheet } from "../ui/OptionsSheet";
import { bytesWords, trialGames, type DirectStore } from "./directRules";
import { closeDirectPage, refreshDirect, tryDirect, turnedOn, useDirectPage } from "./directStores";
import "./direct.css";

const PRIORITY = Layer.modal + 4;

const SHIELD = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z" /><path d="m9 12 2 2 4-4" /></svg>;

type Phase = "asking" | "code" | "scanned" | "done" | "failed";

function SteamPage() {
  const [phase, setPhase] = useState<Phase>("asking");
  const [url, setUrl] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  const [attempt, setAttempt] = useState(0);
  const finished = useRef(false);

  useEffect(() => {
    let live = true;
    setPhase("asking");
    setUrl(null);
    const events = onSteamDownloadsQr((event) => {
      if (!live) return;
      if (event.step === "code") { setUrl(event.url); setPhase("code"); } else setPhase("scanned");
    });
    void events.ready.then(() => live ? steamDownloadsSignIn() : Promise.reject(null)).then(async (status) => {
      if (!live) return;
      finished.current = true;
      await refreshDirect();
      if (!status.sameAccount) {
        setWhy(t("That is another Steam account than the one Core shows. Scan with the account your games are on."));
        return setPhase("failed");
      }
      setPhase("done");
      window.setTimeout(() => {
        if (!live) return;
        closeDirectPage();
        void turnedOn("steam", true).catch((error) => toast(errorText(error), "warn"));
      }, 1400);
    }, (error) => {
      if (!live || error === null) return;
      setWhy(errorText(error));
      setPhase("failed");
    });
    return () => {
      live = false;
      events.stop();
      if (!finished.current) void steamDownloadsCancelSignIn();
    };
  }, [attempt]);

  const qr = useMemo(() => {
    if (!url) return null;
    const code = qrcode(0, "M");
    code.addData(url);
    code.make();
    return code.createDataURL(8, 0);
  }, [url]);

  const press = () => {
    if (phase === "failed") { finished.current = false; setAttempt((n) => n + 1); } else if (phase !== "done") closeDirectPage();
  };
  useInput((action: Action, repeat, step) => {
    if (step === "release") return "silent";
    if (action === "a" && !repeat) { press(); return; }
    if (action === "up" || action === "down" || action === "left" || action === "right") return "edge";
    return false;
  }, PRIORITY);
  useMeanings("screen", { back: () => { if (phase !== "done") closeDirectPage(); } }, PRIORITY);
  useHints(phase === "done" ? [] : phase === "failed" ? [["a", "New code"], ["b", "Not now"]] : [["a", "Select"], ["b", "Back"]], PRIORITY);

  return <SavePage label={t("Sign in to Steam")}>
    <div className="core-sv-crumb">{t("Settings  ›  Library  ›  Direct downloads")}</div>
    <h1 className="core-sv-title">{t("Sign in to Steam")}</h1>
    <div className="core-dd-steam">
      <div>
        <ol className="core-dd-steps">
          <li><i>1</i><div><b>{t("Open the Steam app on your phone")}</b><small>{t("Signed in to the account your games are on")}</small></div></li>
          <li><i>2</i><div><b>{t("Tap Steam Guard, then Scan a QR code")}</b><small>{t("The shield at the bottom of the app")}</small></div></li>
          <li><i>3</i><div><b>{t("Point it at the code and approve")}</b><small>{t("It shows there as Core. This page moves on by itself")}</small></div></li>
        </ol>
        <div className="core-dd-keeps">{SHIELD}<div><b>{t("Your password stays in the Steam app")}</b><small>{t("Core keeps only the sign-in, locked with a key in Windows' own Credential Manager")}</small></div></div>
        {phase !== "done" && <span className="core-dd-button core-sv-focus is-focused" role="button" data-ui-click="" onClick={press}>{phase === "failed" ? t("New code") : t("Not now")}</span>}
      </div>
      <div className="core-dd-side" aria-live="polite">
        <div className={`core-dd-qr${phase === "code" && qr ? "" : " is-none"}`}>
          <AnimatePresence mode="wait" initial={false}>
            {phase === "code" && qr
              ? <motion.img key={url} src={qr} alt={t("A code your phone can scan")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }} />
              : <motion.span key={phase} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
                {phase === "asking" ? t("Asking Steam for a code…") : phase === "scanned" ? t("Scanned. Approve it on your phone") : phase === "done" ? t("Signed in") : why}</motion.span>}
          </AnimatePresence>
        </div>
        <p>{phase === "code" ? t("A code that runs out is replaced by itself") : "\u00a0"}</p>
      </div>
    </div>
  </SavePage>;
}

/** A small dialog with two buttons side by side, the first in focus. */
function UbisoftWarning({ answer }: { answer: (go: boolean) => void }) {
  const [focus, setFocus] = useState(0);
  const reduced = useReducedMotion();
  useInput((action: Action, repeat, phase) => {
    if (phase === "release") return "silent";
    if (action === "left" || action === "right") { const next = action === "right" ? 1 : 0; if (next === focus) return "edge"; setFocus(next); return; }
    if (repeat) return "silent";
    if (action === "a") { answer(focus === 0); return; }
    if (action === "b") { answer(false); return; }
    return "silent";
  }, PRIORITY);
  useHints([["a", "Select"], ["b", "Not now"]], PRIORITY);
  return <motion.div className="core-sv-scrim" role="dialog" aria-modal="true" aria-label={t("Sign in to Ubisoft")}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    <motion.section className="core-sv-dialog" initial={reduced ? false : { y: 16 }} animate={{ y: 0 }} transition={{ duration: SEC.move, ease: CURVE.out }}>
      <h2>{t("Sign in to Ubisoft")}</h2>
      <p className="core-dd-strong">{t("This can sign Ubisoft Connect out on this PC.")}</p>
      <p>{t("You'd sign in there again the next time a game opens it. Your password goes to Ubisoft's own page. Core never sees it.")}</p>
      <div className="core-dd-two">
        {[t("Open Ubisoft's page"), t("Not now")].map((label, index) => <span key={label} role="button" data-ui-click=""
          className={`core-dd-button core-sv-focus${index === 0 ? " is-primary" : ""}${focus === index ? " is-focused" : ""}`} onClick={() => answer(index === 0)}>{label}</span>)}
      </div>
    </motion.section>
  </motion.div>;
}

/** His games of a store that could be the one to try: owned, not installed, not lent, nothing under way. */
function candidates(store: DirectStore): Game[] {
  const { games, installs } = useStore.getState();
  return games.filter((game) => game.source === store && !game.installed && !installs[game.id] && !game.hidden && game.kind !== "app"
    && !(game.steamFamilyCopies ?? 0) && !game.steamLicenseRevoked && !(game.tags ?? []).includes("store"));
}

function Pick({ store, open }: { store: DirectStore; open: boolean }) {
  const games = useMemo(() => candidates(store), [store]);
  const [sizes, setSizes] = useState<Record<string, number> | null>(store === "steam" && isTauri ? null : {});
  useEffect(() => {
    if (sizes) return;
    let live = true;
    const ids = games.map((game) => game.steamAppId ?? Number(game.sourceId)).filter((id) => Number.isInteger(id) && id > 0);
    void core<Record<string, number>>("steam_sizes_known", { appids: ids }).catch(() => ({}))
      .then((known) => { if (live) setSizes(Object.fromEntries(Object.entries(known).map(([id, bytes]) => [`steam:${id}`, bytes]))); });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const list = trialGames(games, sizes ?? {});
  const app = store === "steam" ? "Steam" : "Ubisoft Connect";
  return <OptionsSheet open={open && !!sizes} title={t("One game first")} context={store === "steam" ? "Steam" : "Ubisoft"} priority={PRIORITY} onClose={closeDirectPage}
    note={list.length ? t("Core downloads this one itself. {app} still does every other game, until this one started once and again after a Windows restart.", { app })
      : t("There is no game here that you own and haven't installed. Uninstall a small one, then pick it here.")}
    sections={[{ rows: list.map(({ game, bytes }) => ({ id: game.id, label: game.name, sub: bytes ? bytesWords(bytes) : undefined,
      run: () => { void tryDirect(store, game).catch((error) => toast(errorText(error), "warn")); return "stay" as const; } })) }]} />;
}

/** Mounted once (CoreViews). */
export function DirectLayer() {
  const page = useDirectPage((state) => state.page);
  // The list stays mounted while it slides out.
  const [last, setLast] = useState<DirectStore | null>(null);
  useEffect(() => { if (page?.kind === "pick") setLast(page.store); }, [page]);
  const store = page?.kind === "pick" ? page.store : last;
  const [round, setRound] = useState(0);
  useEffect(() => { if (page?.kind === "pick") setRound((n) => n + 1); }, [page]);
  return <>
    <AnimatePresence>
      {page?.kind === "steam" && <SteamPage key="steam" />}
      {page?.kind === "ubisoft" && <UbisoftWarning key="ubisoft" answer={page.answer} />}
    </AnimatePresence>
    {store && <Pick key={`${store}:${round}`} store={store} open={page?.kind === "pick"} />}
  </>;
}
