// The Music tab in Aster mode (Core 1.3.0's, kept as it was; YTMusicSignIn.dc.html and YTMusicHome.dc.html): two sources, "On this PC"
// (Aster's local music, shown once a music folder is set) and YouTube Music, always there. Signed out,
// YouTube Music shows a sign-in prompt that opens Core's own sign-in (MusicAccount, the same one Settings ›
// Accounts › YouTube Music uses, in the "youtube-music-webview" profile); signed in, Aster's YouTube Music
// tab. LB and RB step on to the other source at the ends of each source's own tabs.
// CoreMusicTab.tsx shows it in Aster mode; Core 1.4.0's own Music tab is CoreMusic.tsx.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AsterIcon } from "../../components/AsterIcon";
import { useHints, type Hint } from "../../components/Hints";
import { MusicAccount } from "../../components/MusicAccount";
import { musicFolders } from "../../homeMedia";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useServiceLinks } from "../../serviceLinks";
import { useStore } from "../../store";
import { LocalMusicBigPicture } from "../../views/LocalMusicBigPicture";
import { YouTubeMusicTab } from "../../views/YouTubeMusicTab";
import { chooseMusicSource, useCoreMusic, type CoreMusicSource } from "./source";
import "./core-music.css";

const LABELS: Record<CoreMusicSource, { label: string; icon: string }> = {
  local: { label: "On this PC", icon: "music" },
  youtubeMusic: { label: "YouTube Music", icon: "youtubeMusic" },
};

export function AsterMusicSources({ active, selectedFolderId, setHomeWaiting }: {
  active: boolean; selectedFolderId?: string | null; setHomeWaiting: (waiting: boolean) => void;
}) {
  const hasFolder = useStore((state) => musicFolders(state.settings?.aster).some((folder) => folder.path.trim().length > 0));
  const linked = useServiceLinks((links) => links.youtubeMusic);
  const chosen = useCoreMusic((state) => state.source);
  const signIn = useCoreMusic((state) => state.signIn);
  const [account, setAccount] = useState(false);
  const sources: CoreMusicSource[] = hasFolder ? ["local", "youtubeMusic"] : ["youtubeMusic"];
  const shown: CoreMusicSource = sources.includes(chosen) ? chosen : sources[0];
  const signInPage = shown === "youtubeMusic" && !linked;

  // A folder opened from Home is local music.
  useEffect(() => { if (selectedFolderId && hasFolder) chooseMusicSource("local"); }, [selectedFolderId, hasFolder]);
  // The sign-in page has no Home loader; the two sources' own tabs do (Aster 1.2).
  useLayoutEffect(() => { if (signInPage) setHomeWaiting(false); }, [signInPage, setHomeWaiting]);
  // The Music widget asked for the sign-in.
  const seenSignIn = useRef(signIn);
  useEffect(() => {
    if (signIn === seenSignIn.current) return;
    seenSignIn.current = signIn;
    if (!linked) setAccount(true);
  }, [signIn, linked]);
  useEffect(() => { if (linked) setAccount(false); }, [linked]);

  useInput((action, repeat) => {
    if (action !== "lb" && action !== "rb") return false;
    const next = sources[sources.indexOf(shown) + (action === "lb" ? -1 : 1)];
    if (!signInPage) {
      // The source's own tabs (in the top bar) come first; at their end, the next source.
      const tabs = [...document.querySelectorAll<HTMLElement>('.section-ribbon-outlet [role="tab"]:not([aria-hidden="true"])')];
      if (!tabs.length) return false;
      const selected = tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
      const edge = action === "lb" ? selected <= 0 : selected >= tabs.length - 1;
      if (!edge || !next) return false;
    }
    if (!next) return "edge";
    if (!repeat) chooseMusicSource(next);
    return;
  }, Layer.view + 2, active && sources.length > 1 && !account);

  return <div className={`core-music-tab${sources.length > 1 ? " has-sources" : ""}`}>
    {sources.length > 1 && <nav className="core-music-sources" aria-label={t("Music sources")}>
      {sources.map((id) => <button key={id} type="button" tabIndex={-1} className={`core-music-source${id === shown ? " is-on" : ""}`}
        aria-pressed={id === shown} onClick={() => chooseMusicSource(id)}>
        <AsterIcon name={LABELS[id].icon} /><span>{t(LABELS[id].label)}</span>
      </button>)}
    </nav>}
    {shown === "local" ? <LocalMusicBigPicture active={active} selectedFolderId={selectedFolderId} setHomeWaiting={setHomeWaiting} />
      : linked ? <YouTubeMusicTab active={active} setHomeWaiting={setHomeWaiting} />
      : <YouTubeMusicSignIn active={active && !account} sources={sources.length} openSignIn={() => setAccount(true)}
        notNow={() => hasFolder ? chooseMusicSource("local") : useStore.setState({ view: "home", detailsId: null })} />}
    {account && active && <MusicAccount provider="youtubeMusic" startPairing completion="stay"
      onConnected={() => setAccount(false)} onClose={() => setAccount(false)} />}
  </div>;
}

/** YouTube Music, signed out: what signing in gives, Sign in and Not now. */
function YouTubeMusicSignIn({ active, sources, openSignIn, notNow }: {
  active: boolean; sources: number; openSignIn: () => void; notNow: () => void;
}) {
  const [focus, setFocus] = useState<"signin" | "later">("signin");
  const buttons = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) buttons.current?.querySelector<HTMLElement>(`[data-signin="${focus}"]`)?.focus({ preventScroll: true });
  }, [active, focus]);
  useInput((action, repeat) => {
    if (action === "left" || action === "right") {
      const next = action === "left" ? "signin" : "later";
      if (next === focus) return "edge";
      setFocus(next);
      return;
    }
    if (action === "a" && !repeat) { (focus === "signin" ? openSignIn : notNow)(); return; }
    return false;
  }, Layer.view + 1, active);
  const hints: Hint[] = [["a", focus === "signin" ? "Sign in" : "Not now"], ...(sources > 1 ? [[["lb", "rb"], "Sources"] as Hint] : [])];
  useHints(hints, Layer.view + 1, active);
  return <main className="aster-tab-page core-ytm-signin" aria-label="YouTube Music">
    <div className="core-ytm-signin-copy">
      <AsterIcon name="youtubeMusic" />
      <h1>YouTube Music</h1>
      <p>{t("Sign in once and your library, mixes and playlists play here and in the Music widget.")}</p>
      <div className="core-ytm-signin-actions" ref={buttons}>
        <button type="button" data-signin="signin" className={`core-ytm-button is-primary${focus === "signin" ? " is-focused" : ""}`}
          onFocus={() => setFocus("signin")} onClick={openSignIn}>{t("Sign in")}</button>
        <button type="button" data-signin="later" className={`core-ytm-button${focus === "later" ? " is-focused" : ""}`}
          onFocus={() => setFocus("later")} onClick={notNow}>{t("Not now")}</button>
      </div>
      <p className="core-ytm-signin-note">{t("You sign in on Google's own page. Core keeps the sign-in on this PC and never sees your password.")}</p>
    </div>
    <div className="core-ytm-signin-card" aria-hidden="true">
      <div className="core-ytm-signin-bar"><span>accounts.google.com</span><small>{t("After pressing Sign in")}</small></div>
      <div className="core-ytm-signin-hint">
        <strong>{t("Google's sign-in page opens here")}</strong>
        <span>{t("You type your email, password and any code on it with the on-screen keyboard. When Google says you're in, the window closes and YouTube Music fills in.")}</span>
      </div>
    </div>
  </main>;
}
