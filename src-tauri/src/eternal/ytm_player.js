// Core 2.4.0 (the owner's choice, 22 Dec: "Yes, I have Premium"): YouTube Music's own player, inside Core's hidden
// signed-in page (eternal/ytm_page.rs), plays every YouTube Music song, upload and podcast episode. Core drives the web
// app's own player (its #movie_player element's API and the player bar's own buttons) and the app's own queue (its
// queue store, with the actions the app's own buttons use), and listens to the page's own events (the player's state
// and song changes, the queue store, the <video>'s time, the player's ad class, YouTube Music's dialogs), posting each
// change to Core (eternal/ytm_player.rs) through WebView2's message channel. Nothing polls for state: a tick once a
// second carries the time while a song plays.
//
// The sign-in never leaves the page: nothing here reads, copies or posts a cookie, a token or any account detail. What
// is posted is what Core shows (titles, artist names, artwork addresses, ids, times) and plain words for Core's log.
//
// Core 2.5.0 (2.4.0 tour: the page never answered Core once): Core no longer waits for the page to speak. It reads
// the page's state (`peek`, through eval like the library) twice a second while a song starts and once a second while
// one plays; the page's own messages are a speed-up. A start counts when the player plays the song or its other
// version (YouTube Music pairs a song's audio and video under two ids); a retry never restarts a song that plays; the
// page reloads on a song's own address only when nothing new is loaded. `post` counts what it sent and what failed,
// and `say` lines also go into a 30-line ring that a read can carry, so a silent page still explains itself.
//
// Pure helpers first (`__coreYtmMap`, loaded by src/eternal/music/ytmPagePlayer.test.mjs in a stand-in realm), then
// the driver, which only runs in music.youtube.com's top frame. The page's init script installs it on every load.
(() => {
  const root = typeof window !== "undefined" ? window : globalThis;

  // ---- Pure: what the page has, in Core's shapes ----
  const ID = /^[0-9A-Za-z_-]{11}$/;
  const UPLOAD = "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK";
  const EPISODE = "MUSIC_VIDEO_TYPE_PODCAST_EPISODE";
  const ELSEWHERE_LINE = "YouTube Music is playing on another device. Resume here takes it back.";
  const AD_LINE = "YouTube Music is playing an ad.";
  const text = (value) => value?.runs?.map((run) => run.text ?? "").join("") ?? value?.simpleText ?? "";
  const clip = (value, size = 240) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, size);
  const seconds = (value) => {
    const parts = String(value ?? "").split(":").map(Number);
    if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
    return parts.reduce((sum, n) => sum * 60 + n, 0);
  };
  /** The sharpest picture of a thumbnail list, asked bigger from Google's image server where it can resize. */
  function art(list) {
    const items = (Array.isArray(list) ? list : []).filter((item) => typeof item?.url === "string" && item.url.startsWith("https://"));
    if (!items.length) return null;
    const best = items.reduce((a, b) => ((b.width ?? 0) * (b.height ?? 0) >= (a.width ?? 0) * (a.height ?? 0) ? b : a));
    let url = best.url;
    if (/googleusercontent\.com|ggpht\.com/.test(url)) url = url.replace(/=w\d+-h\d+(-[a-z0-9-]+)?/i, "=w544-h544-l90-rj").replace(/=s\d+/, "=s544");
    return url.slice(0, 800);
  }
  const videoType = (endpoint) => endpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType ?? "";

  /** A queue item's own renderer (a song, or the song side of a song/video pair), or null. */
  function rendererOf(item) {
    const renderer = item?.playlistPanelVideoRenderer ?? item?.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer
      ?? (typeof item?.videoId === "string" ? item : null);
    return renderer && ID.test(renderer.videoId ?? "") ? renderer : null;
  }
  /** Every id one queue item stands for: the song and its other version (YouTube Music's song/video pair). */
  function idsOf(item) {
    const ids = [];
    const add = (renderer) => { if (renderer && ID.test(renderer.videoId ?? "") && !ids.includes(renderer.videoId)) ids.push(renderer.videoId); };
    add(rendererOf(item));
    for (const other of item?.playlistPanelVideoWrapperRenderer?.counterpart ?? []) add(other?.counterpartRenderer?.playlistPanelVideoRenderer);
    return ids;
  }
  /** Whether `a` and `b` are one song's two versions in the queue. */
  function twins(items, a, b) {
    if (!a || !b || a === b) return false;
    return (Array.isArray(items) ? items : []).some((item) => { const ids = idsOf(item); return ids.includes(a) && ids.includes(b); });
  }
  /** Whether the song Core asked for (`want`) has started, and how: "asked" (its own id), "twin" (its other version),
   *  "changed" (the player moved on from the song before the press to another id after it), or null. Asked paused
   *  (`held`), a loaded song counts. */
  function startOf({ code, id, want, from, held, twin, changed }) {
    if (!want || !id) return null;
    if (!(code === 1 || (held && (code === 2 || code === 5)))) return null;
    if (id === want) return "asked";
    if (twin) return "twin";
    if (changed && id !== from) return "changed";
    return null;
  }
  /** Whether the page should open the asked song's own address 4 s after the press: only when nothing new is loaded
   *  (no player, nothing started, or still the song from before the press). Never when the song, its other version,
   *  or any new song plays. */
  function reloadDue({ code, id, want, from, twin }) {
    if (!want || id === want || twin) return false;
    if (!id || code === -2 || code === -1 || code === 5) return true;
    return id === from;
  }
  /** Where the song playing is in the queue: the item YouTube Music marks selected, else the first with its id. */
  function selectedIndex(items, playingId) {
    const renderers = items.map(rendererOf);
    let at = renderers.findIndex((renderer) => renderer?.selected === true);
    if (at < 0 && playingId) at = renderers.findIndex((renderer) => renderer?.videoId === playingId);
    return at;
  }
  /** Core's entry for one queue item. `id` is the song's id and which of its copies this is ("abc#0"), so it stays
   *  the same while the rest of the queue moves. */
  function entryOf(renderer, copy = 0) {
    if (!renderer) return null;
    const runs = renderer.longBylineText?.runs ?? renderer.shortBylineText?.runs ?? [];
    const browse = (run) => String(run?.navigationEndpoint?.browseEndpoint?.browseId ?? "");
    const artists = runs.filter((run) => /^(UC|MPLA|FEmusic_library_privately_owned_artist)/.test(browse(run))).map((run) => clip(run.text, 80));
    const album = runs.find((run) => /^(MPRE|FEmusic_library_privately_owned_release)/.test(browse(run)));
    const byline = text(renderer.longBylineText ?? renderer.shortBylineText);
    const type = videoType(renderer.navigationEndpoint);
    const entry = { id: `${renderer.videoId}#${copy}`, uri: `/watch?v=${renderer.videoId}`, title: clip(text(renderer.title)),
      artist: (artists.length ? artists.join(", ") : clip(byline.split(" • ")[0])) || null, album: album ? clip(album.text, 160) : null,
      art: art(renderer.thumbnail?.thumbnails), canRemove: true };
    const length = seconds(text(renderer.lengthText));
    if (length > 0) entry.seconds = length;
    if (type === UPLOAD) entry.upload = true;
    if (type === EPISODE) entry.episode = true;
    return entry;
  }
  /** Every queue item as Core's entries, in order (null where an item isn't a song). */
  function entriesOf(items) {
    const copies = new Map();
    return items.map((item) => {
      const renderer = rendererOf(item);
      if (!renderer) return null;
      const copy = copies.get(renderer.videoId) ?? 0;
      copies.set(renderer.videoId, copy + 1);
      return entryOf(renderer, copy);
    });
  }
  /** Core's queue: the song playing and Up next (`limit` at most; `total` counts them all). */
  function queueOf(items, playingId, limit = 200) {
    const entries = entriesOf(items);
    const at = selectedIndex(items, playingId);
    const next = entries.slice(at + 1).filter(Boolean);
    return { current: at >= 0 ? entries[at] : null, next: next.slice(0, limit), total: next.length };
  }
  /** Where Core's entry id ("abc#1": the second copy of abc in the queue) is, or -1. */
  function locate(items, id) {
    const [video, copy] = String(id ?? "").split("#");
    let seen = 0;
    for (let index = 0; index < items.length; index++) {
      if (rendererOf(items[index])?.videoId !== video) continue;
      if (seen === (Number(copy) || 0)) return index;
      seen++;
    }
    return -1;
  }
  /** Repeat as Core names it, from YouTube Music's own word for it ("REPEAT_MODE_ONE", "ALL", "Repeat off"…). */
  function repeatOf(value) {
    const word = String(value ?? "").toUpperCase();
    if (/\bONE\b|_ONE\b/.test(word)) return "one";
    if (/\bALL\b|_ALL\b/.test(word)) return "all";
    return "off";
  }
  /** The player's state (YouTube's codes: -1 not started, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued) in
   *  Core's words. `want`: a song Core asked for that the page doesn't have yet. */
  function stateOf(code, playingId, want) {
    if (want && playingId !== want) return "loading";
    if (code === 1) return "playing";
    if (code === 3) return "loading";
    if (code === -1) return want ? "loading" : "paused";
    if (code === 0) return "ended";
    return "paused";
  }
  /** What plays, in the shape Core's screens read (playerEngine.ts YtmNow, the backup player's snapshot). */
  function nowOf(p) {
    const videoId = ID.test(p?.data?.video_id ?? "") ? p.data.video_id : null;
    const want = ID.test(p?.want ?? "") ? p.want : null;
    if (!videoId && !want) return null;
    // While the page hasn't got the song Core asked for, the song shown is that one (from Core's own list).
    const shown = want && videoId !== want ? p.wantItem ?? { id: want } : null;
    const entry = !shown && p.entry && p.entry.uri === `/watch?v=${videoId}` ? p.entry : null;
    const state = p.elsewhere ? "paused" : stateOf(Number(p.code), videoId, want);
    const duration = !shown && Number(p.duration) > 0 ? Number(p.duration) : entry?.seconds ?? shown?.seconds ?? 0;
    return {
      id: entry?.id ?? `${shown ? want : videoId}#0`, videoId: shown ? want : videoId,
      title: clip(shown ? shown.title : entry?.title || p.data?.title || ""),
      artist: (shown ? shown.artist : entry?.artist ?? clip(p.data?.author)) || null,
      album: (shown ? shown.album : entry?.album) ?? null, cover: (shown ? shown.art : entry?.art) ?? null,
      duration, elapsed: shown ? 0 : Math.max(0, Number(p.time) || 0), volume: Math.min(1, Math.max(0, Number(p.volume ?? 100) / 100)),
      playing: state === "playing" || state === "loading", loading: state === "loading",
      shuffle: !!p.shuffle, repeat: p.repeat ?? "off", canShuffle: true, canRepeat: true,
      notice: p.elsewhere ? ELSEWHERE_LINE : p.ad ? AD_LINE : null,
      upload: !!(shown ? shown.upload : entry?.upload), elsewhere: !!p.elsewhere, ad: !!p.ad, engine: "page",
    };
  }
  /** The queue store's own actions for one of Core's Up next changes (Core's `to` counts Up next from the song after
   *  the one playing). "next" and "add" first need the song's queue item from YouTube Music (`fetch`). */
  function queueSteps(change, items, playingId) {
    const selected = selectedIndex(items, playingId);
    if (change?.action === "next" || change?.action === "add") {
      return { fetch: true, insertAt: change.action === "next" ? selected + 1 : items.length, steps: [] };
    }
    const at = locate(items, change?.id);
    if (at < 0) return { missing: true, steps: [] };
    if (at === selected) return { steps: [] };
    if (change.action === "remove") return { steps: [{ type: "REMOVE_ITEM", payload: at }] };
    if (change.action === "jump") return { steps: [{ type: "SET_INDEX", payload: at }], target: rendererOf(items[at]).videoId, at };
    if (change.action === "move") {
      const after = items.length - selected - 1;
      const to = selected + 1 + Math.max(0, Math.min(Number(change.to) || 0, after - 1));
      return { steps: to === at ? [] : [{ type: "MOVE_ITEM", payload: { fromIndex: at, toIndex: to } }] };
    }
    return { steps: [] };
  }
  /** The queue store's action that puts YouTube Music's own items for some songs at `index`. */
  const addAction = (contents, index, nextId) => ({ type: "ADD_ITEMS",
    payload: { nextQueueItemId: Number(nextId) || 0, index, items: contents, shuffleEnabled: false, shouldAssignIds: true } });
  /** How long the next song took to sound after the last one ended (ms), or null when this wasn't a song running on
   *  into the next by itself (a press, a seek, a song that didn't reach its end). */
  function gapOf(last, nowAt, id, pressAt, endedAt) {
    if (!last?.id || last.id === id || nowAt - pressAt < 3000) return null;
    const left = Number(last.d) - Number(last.t);
    const end = endedAt?.id === last.id ? endedAt.at : Number.isFinite(left) && left < 2.5 ? last.at + Math.max(0, left) * 1000 : null;
    if (end == null || nowAt - end > 20_000) return null;
    return Math.max(0, Math.round(nowAt - end));
  }

  const map = { rendererOf, selectedIndex, entryOf, entriesOf, queueOf, locate, repeatOf, stateOf, nowOf, queueSteps, addAction, gapOf,
    idsOf, twins, startOf, reloadDue, ELSEWHERE_LINE, AD_LINE };
  root.__coreYtmMap = map;

  // ---- The driver (music.youtube.com's top frame only) ----
  if (typeof document === "undefined" || typeof location === "undefined") return null;
  if (location.origin !== "https://music.youtube.com" || (root.top && root.top !== root)) return null;
  if (root.__coreYtmPlayer?.v === 1) return true;

  const now = () => Date.now();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // What Core asked for, kept across a reload of the page (a song started through its own address).
  const KEY = "__corePlayer";
  const kept = (() => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? "null") ?? {}; } catch { return {}; } })();
  /** Posts sent and failed (with the last error's name), the page's reloads, and its last 30 lines (kept across a
   *  reload), for Core's reads: plain words only. */
  const P = { sent: 0, failed: 0, error: "", reloads: Number(kept.reloads) || 0, tries: 0,
    ring: Array.isArray(kept.ring) ? kept.ring.filter((line) => typeof line === "string").slice(-30) : [] };
  const post = (message) => {
    const view = root.chrome?.webview;
    if (typeof view?.postMessage !== "function") { P.failed++; P.error = "no chrome.webview"; return false; }
    try { view.postMessage({ coreYtm: 1, ...message }); P.sent++; return true; }
    catch (error) { P.failed++; P.error = clip(error?.name ?? error, 60); return false; }
  };
  const remember = (line) => {
    P.ring.push(`${new Date(now()).toISOString().slice(11, 19)} ${clip(line, 200)}`);
    if (P.ring.length > 30) P.ring.splice(0, P.ring.length - 30);
  };
  const say = (line) => { remember(line); post({ kind: "log", text: clip(line, 300) }); };
  const app = () => document.querySelector("ytmusic-app");
  const movie = () => document.querySelector("#movie_player");
  const media = () => movie()?.querySelector?.("video") ?? document.querySelector("video.html5-main-video");
  const queueElement = () => document.querySelector("ytmusic-player-queue#queue") ?? document.querySelector("ytmusic-player-queue");
  const bar = () => document.querySelector("ytmusic-player-bar");
  const shown = (element) => !!element && element.getClientRects?.().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const playingId = () => movie()?.getVideoData?.()?.video_id ?? null;
  const code = () => Number(movie()?.getPlayerState?.() ?? -2);

  /** The app's queue store (the one its own queue buttons change), or null. */
  function store() {
    const element = queueElement();
    for (const candidate of [element?.queue?.store?.store, element?.queue?.store, element?.store]) {
      if (typeof candidate?.getState === "function" && typeof candidate?.dispatch === "function") return candidate;
    }
    return null;
  }
  function queueState() { try { return store()?.getState?.()?.queue ?? null; } catch { return null; } }
  /** The queue's items: the store's, else what the queue panel has drawn. */
  function items() {
    const state = queueState();
    if (Array.isArray(state?.items)) return state.items;
    return [...(queueElement()?.querySelectorAll?.("ytmusic-player-queue-item") ?? [])].map((element) => element.data).filter(Boolean);
  }
  let missingStore = false;
  /** One of the queue store's actions, as the app's own queue buttons send it. */
  function dispatch(action) {
    const element = queueElement();
    try {
      if (typeof element?.dispatch === "function") { element.dispatch(action); return true; }
      const target = store();
      if (target) { target.dispatch(action); return true; }
    } catch (error) { say(`queue ${action.type} failed: ${error?.message ?? error}`); return false; }
    if (!missingStore) { missingStore = true; say("YouTube Music's queue store wasn't found; Up next is the app's own list"); }
    return false;
  }
  /** One of the player bar's own buttons (next-button, previous-button, shuffle, repeat), pressed as a click would. */
  function barPress(name) {
    const button = bar()?.querySelector?.(`.${name}`);
    if (!button) return false;
    (button.querySelector?.("button") ?? button).click?.();
    return true;
  }
  const repeatNow = () => repeatOf(queueState()?.repeatMode ?? bar()?.repeatMode_ ?? bar()?.querySelector?.(".repeat")?.getAttribute?.("title") ?? "");

  const S = {
    want: ID.test(kept.want ?? "") ? kept.want : null, wantItem: kept.wantItem ?? null, token: Number(kept.token) || 0,
    start: Number(kept.start) || 0, held: !!kept.held, way: kept.way ?? null, began: Number(kept.began) || now(),
    tail: Array.isArray(kept.tail) ? kept.tail.filter((id) => ID.test(id)) : [], before: Array.isArray(kept.before) ? kept.before.filter((id) => ID.test(id)) : [],
    shuffle: !!kept.shuffle, arranged: !!kept.arranged, stopped: !!kept.stopped,
    from: ID.test(kept.from ?? "") ? kept.from : null, songAt: 0, started: kept.started ?? null, failed: null,
    pressAt: Number(kept.pressAt) || 0, silent: null, sig: "", qsig: "", ad: false, elsewhere: false, last: null, ended: null, tickAt: 0, filling: false,
  };
  function keep() {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ want: S.want, wantItem: S.wantItem, token: S.token, start: S.start, held: S.held, way: S.way,
        began: S.began, tail: S.tail.slice(0, 20_000), before: S.before.slice(-200), shuffle: S.shuffle, arranged: S.arranged, stopped: S.stopped,
        from: S.from, pressAt: S.pressAt, started: S.started, reloads: P.reloads, ring: P.ring.slice(-30) }));
    } catch { /* this load keeps it */ }
  }

  // ---- What Core is told ----
  function snapshot() {
    // Stopped by Core (the backup took over, or the self-check ended with nothing to put back): nothing is loaded.
    if (S.stopped) return { now: null, queue: { current: null, next: [], total: 0 } };
    const player = movie();
    const data = player?.getVideoData?.() ?? {};
    const queue = queueOf(items(), data.video_id ?? null);
    const nowValue = nowOf({ code: code(), data, time: player?.getCurrentTime?.(), duration: player?.getDuration?.(),
      volume: S.silent ? S.silent.volume : player?.getVolume?.(), entry: queue.current, shuffle: S.shuffle, repeat: repeatNow(),
      ad: S.ad, elsewhere: S.elsewhere, want: S.want, wantItem: S.wantItem });
    return { now: nowValue, queue };
  }
  /** Tells Core what plays (and Up next when it changed). `force`: whatever changed. */
  function publish(force = false) {
    const { now: nowValue, queue } = snapshot();
    const sig = nowValue ? JSON.stringify({ ...nowValue, elapsed: 0 }) : "none";
    const qsig = [queue.current?.id ?? "", queue.total, ...queue.next.map((entry) => entry.id)].join(",");
    const queueChanged = qsig !== S.qsig;
    if (!force && sig === S.sig && !queueChanged) return;
    S.sig = sig; S.qsig = qsig;
    post({ kind: "state", now: nowValue, ...(queueChanged || force ? { queue } : {}) });
  }
  let pending = 0;
  const schedule = () => { if (!pending) pending = setTimeout(() => { pending = 0; publish(); }, 40); };

  // ---- Playing a list ----
  /** YouTube Music's own navigation to a song, as a click on it does (its player and queue take it). */
  function navigate(id, upload) {
    const watchEndpoint = { videoId: id };
    if (upload) watchEndpoint.watchEndpointMusicSupportedConfigs = { watchEndpointMusicConfig: { musicVideoType: UPLOAD } };
    const target = app();
    if (!target) return false;
    try { target.dispatchEvent(new CustomEvent("yt-navigate", { bubbles: true, composed: true, detail: { endpoint: { watchEndpoint } } })); return true; }
    catch { return false; }
  }
  const slim = (item) => ({ id: item.id, title: clip(item.title), artist: clip(item.artist, 160) || null, album: clip(item.album, 160) || null,
    art: typeof item.art === "string" && item.art.startsWith("https://") ? item.art.slice(0, 800) : null, seconds: Number(item.seconds) || undefined,
    upload: !!item.upload });

  /** Plays `list[index]` now, the rest of the list as YouTube Music's own Up next. The song starts through the app's
   *  own navigation (a song it already has just plays on); 4 s later, if the app hasn't taken it, through the song's
   *  own address. Once it plays, the app's own radio after it is replaced by Core's list ([`arrange`]). */
  /** A start that failed: told to Core, and kept for its reads. */
  function fail(token, reason) {
    S.failed = { token: Number(token) || 0, reason: clip(reason, 160) };
    remember(`failed: ${S.failed.reason}`);
    post({ kind: "failed", token: S.failed.token, reason: S.failed.reason });
  }
  /** Opens the asked song's own address (a reload of the page), mirrored into the ring so a read still shows it. */
  function reload(id, why) {
    P.reloads++;
    S.way = "address";
    say(`reloading on the song's own address (asked ${id}, playing ${playingId() ?? "none"})${why ? `: ${why}` : ""}`);
    keep();
    location.assign("https://music.youtube.com/watch?v=" + id);
  }
  function playList({ list, index, start, token, paused, retry }) {
    const songs = (Array.isArray(list) ? list : []).filter((item) => ID.test(item?.id ?? ""));
    const at = Math.max(0, Math.min(Number(index) || 0, songs.length - 1));
    const chosen = songs[at];
    if (!chosen) { fail(token, "no song to play"); return false; }
    const current = playingId();
    Object.assign(S, { token: Number(token) || 0, want: chosen.id, wantItem: slim(chosen), start: Math.max(0, Number(start) || 0), held: !!paused,
      before: songs.slice(Math.max(0, at - 200), at).map((item) => item.id), tail: songs.slice(at + 1).map((item) => item.id),
      arranged: false, pressAt: now(), began: now(), elsewhere: false, stopped: false, from: current, failed: null });
    hook();
    const player = movie();
    const twin = twins(items(), chosen.id, current);
    if (current === chosen.id || (twin && [1, 2, 3].includes(code()))) {
      S.way = "here";
      // A retry never restarts a song that already plays (2.4.0 tour: the opening repeated on every try).
      if (retry && [1, 3].includes(code())) { S.start = 0; say(`${chosen.id}: already playing; the retry leaves it be`); }
      else player?.seekTo?.(S.start, true);
      keep();
      if (!S.held) player?.playVideo?.();
      checkStarted(code());
    } else if (navigate(chosen.id, chosen.upload)) {
      S.way = "queue";
      keep();
      const mine = S.token;
      setTimeout(() => {
        if (S.token !== mine || !S.want) return;
        const id = playingId();
        const state = { code: code(), id, want: S.want, from: S.from, twin: twins(items(), S.want, id) };
        if (!reloadDue(state)) {
          if (id !== S.want) remember(`${S.want}: not reloading at 4 s (player state ${state.code}, playing ${id ?? "none"})`);
          return;
        }
        reload(S.want, "YouTube Music's queue didn't take it in 4 s");
      }, 4000);
    } else {
      reload(chosen.id, "YouTube Music's app wasn't there to take it");
    }
    publish(true);
    return true;
  }
  /** The song Core asked for has started (or, asked paused, is loaded): tell Core, then set Up next. */
  function checkStarted(state) {
    if (!S.want) return;
    const player = movie();
    const id = player?.getVideoData?.()?.video_id ?? null;
    const how = startOf({ code: state, id, want: S.want, from: S.from, held: S.held, twin: twins(items(), S.want, id), changed: S.songAt > S.pressAt });
    if (!how) return;
    if (how !== "asked") say(`${S.want}: YouTube Music plays it as ${id} (${how === "twin" ? "its other version" : "another id after the press"}); following that`);
    if (S.start >= 1) player.seekTo?.(S.start, true);
    if (S.held && state === 1) player.pauseVideo?.();
    S.started = { token: S.token, id, asked: S.want, ms: Math.max(0, now() - S.began), way: S.way, how };
    post({ kind: "started", ...S.started });
    S.want = null; S.wantItem = null; S.start = 0;
    keep();
    void arrange(S.token);
  }
  /** Up next becomes Core's list: what the app queued after the song (its own radio) goes, and Core's next songs
   *  come in 100 at a time (the rest follow as the queue runs low, [`topUp`]). */
  async function arrange(token) {
    if (S.arranged || token !== S.token) return;
    S.arranged = true;
    keep();
    if (!store()) { say("Up next: YouTube Music's queue store wasn't found; the app's own radio plays after this song"); return; }
    // The app fills its queue a moment after the song starts: wait until it settles (5 s at most).
    let last = -1;
    for (let waited = 0; waited < 5000; waited += 150) {
      const all = items();
      if (all.length === last && selectedIndex(all, playingId()) >= 0) break;
      last = all.length;
      await sleep(150);
      if (token !== S.token) return;
    }
    const all = items();
    const selected = selectedIndex(all, playingId());
    if (selected < 0) { say("Up next: the song isn't in YouTube Music's queue; the app's own list stays"); return; }
    for (let index = all.length - 1; index > selected; index--) dispatch({ type: "REMOVE_ITEM", payload: index });
    await topUp(token, 100);
    publish(true);
  }
  /** YouTube Music's own queue items for some songs (50 to a request, as the app asks for them). */
  async function contentsFor(ids) {
    const found = [];
    for (let index = 0; index < ids.length; index += 50) {
      let answer = null;
      for (let waited = 0; waited < 10_000; waited += 200) {
        const net = app()?.networkManager;
        if (typeof net?.fetch === "function") { answer = await net.fetch("/music/get_queue", { videoIds: ids.slice(index, index + 50) }); break; }
        await sleep(200);
      }
      for (const data of answer?.queueDatas ?? []) if (rendererOf(data?.content)) found.push(data.content);
    }
    return found;
  }
  function addItems(contents, index) {
    if (!contents.length) return true;
    const before = items().length;
    if (!dispatch(addAction(contents, Math.max(0, Math.min(index, before)), queueState()?.nextQueueItemId))) return false;
    if (items().length <= before) { say("Up next didn't take the songs (YouTube Music's queue may have changed)"); return false; }
    return true;
  }
  /** The next `count` songs of Core's list join the end of the queue. */
  async function topUp(token, count = 50) {
    if (!S.tail.length || S.filling) return;
    S.filling = true;
    try {
      const ids = S.tail.slice(0, count);
      const contents = await contentsFor(ids);
      if (token !== S.token) return;
      if (addItems(contents, items().length)) S.tail = S.tail.slice(ids.length);
      else S.tail = [];
      keep();
    } catch (error) {
      say(`Up next: the songs after this one couldn't be added (${clip(error?.message ?? error, 120)})`);
    } finally { S.filling = false; }
  }

  // ---- Buttons ----
  const playingNow = () => [1, 3].includes(code());
  /** YouTube Music's "playing on another device" (its dialog or its message), from what the page shows; only yes or
   *  no leaves the page. */
  const ELSEWHERE = /another (location|device)|being used (in|on) another|playing (on|in) another|somewhere else|elsewhere/i;
  const PLACES = "tp-yt-paper-dialog, tp-yt-paper-toast, yt-notification-action-renderer, ytmusic-message-renderer, [role=dialog], [role=alert]";
  function elsewhereShown() {
    for (const place of document.querySelectorAll(PLACES)) if (shown(place) && ELSEWHERE.test(place.textContent ?? "")) return place;
    return null;
  }
  /** "Video paused. Continue watching?": YouTube Music's are-you-still-there dialog. */
  const stillThere = () => shown(document.querySelector("ytmusic-you-there-renderer"));
  /** Resume here: YouTube Music's own button on its "another device" dialog where it shows one, then play. */
  function takeBack() {
    const place = elsewhereShown();
    const buttons = place ? [...(place.querySelectorAll?.("button, yt-button-renderer, tp-yt-paper-button") ?? [])] : [];
    buttons[buttons.length - 1]?.click?.();
    if (S.elsewhere) { S.elsewhere = false; post({ kind: "elsewhere", on: false }); }
  }
  function previous() {
    const player = movie();
    const all = items();
    const selected = selectedIndex(all, playingId());
    if (Number(player?.getCurrentTime?.() ?? 0) > 3 || selected > 0 || !S.before.length) {
      if (!barPress("previous-button")) player?.previousVideo?.();
      return;
    }
    // The first song of Up next, started from the middle of a list: the song before it in that list.
    const upNext = all.slice(selected < 0 ? 0 : selected).map(rendererOf).filter(Boolean).map((renderer) => ({ id: renderer.videoId }));
    const list = [...S.before.map((id) => ({ id })), ...upNext, ...S.tail.map((id) => ({ id }))];
    playList({ list, index: S.before.length - 1, token: S.token });
  }
  function shuffleTo(on) {
    if (on && !S.shuffle) {
      barPress("shuffle");
      for (let index = S.tail.length - 1; index > 0; index--) {
        const other = Math.floor(Math.random() * (index + 1));
        [S.tail[index], S.tail[other]] = [S.tail[other], S.tail[index]];
      }
    }
    S.shuffle = on;
    keep();
  }
  function repeatTo(mode) {
    const want = repeatOf(mode);
    for (let presses = 0; presses < 3 && repeatNow() !== want; presses++) barPress("repeat");
    if (repeatNow() !== want) say(`repeat: YouTube Music stayed on ${repeatNow()} (asked ${want})`);
  }
  /** Core's self-check plays songs silently: the page's own volume comes back as it was after. */
  function silence(on) {
    const player = movie();
    if (on && !S.silent && player) { S.silent = { volume: Number(player.getVolume?.() ?? 100), muted: !!player.isMuted?.() }; player.mute?.(); }
    else if (!on && S.silent) {
      if (!S.silent.muted) player?.unMute?.();
      player?.setVolume?.(S.silent.volume);
      S.silent = null;
    }
  }
  function control({ action, value }) {
    const player = movie();
    switch (action) {
      case "play": S.held = false; S.stopped = false; takeBack(); player?.playVideo?.(); break;
      case "pause": S.held = true; player?.pauseVideo?.(); break;
      case "toggle": return control({ action: playingNow() && !S.elsewhere ? "pause" : "play" });
      case "next": S.held = false; S.pressAt = now(); if (!barPress("next-button")) player?.nextVideo?.(); break;
      case "previous": S.held = false; S.pressAt = now(); previous(); break;
      case "seek": player?.seekTo?.(Math.max(0, Number(value) || 0), true); break;
      case "volume": {
        const level = Math.round(Math.min(100, Math.max(0, Number(value) || 0)));
        if (S.silent) { S.silent.volume = level; break; }
        player?.setVolume?.(level);
        if (level > 0) player?.unMute?.();
        break;
      }
      case "shuffle": shuffleTo(!!value); break;
      case "repeat": repeatTo(value); break;
      case "silent": silence(!!value); break;
      case "stop": S.held = true; S.stopped = true; S.want = null; S.wantItem = null; S.tail = []; player?.pauseVideo?.(); break;
      default: return false;
    }
    keep();
    schedule();
    return true;
  }
  async function queue(change) {
    const all = items();
    const plan = queueSteps(change, all, playingId());
    if (plan.fetch) {
      if (!ID.test(change.video ?? "")) return false;
      try { addItems(await contentsFor([change.video]), plan.insertAt); }
      catch (error) { say(`Up next: ${change.video} couldn't be added (${clip(error?.message ?? error, 120)})`); }
      schedule();
      return true;
    }
    if (plan.missing) { say(`Up next: ${change?.action} found no such song`); publish(true); return false; }
    for (const step of plan.steps) dispatch(step);
    if (change.action === "jump") {
      S.held = false;
      S.pressAt = now();
      const { target, at } = plan;
      // Choosing a song in the queue makes the app play it; where it doesn't, the song starts through the app's own
      // navigation with the rest of Up next after it.
      setTimeout(() => {
        if (playingId() === target) return;
        say("Up next: choosing a song didn't start it; starting it through YouTube Music's own navigation");
        const list = [...items().slice(at).map(rendererOf).filter(Boolean).map((renderer) => ({ id: renderer.videoId })), ...S.tail.map((id) => ({ id }))];
        playList({ list, index: 0, token: S.token });
      }, 2500);
    }
    schedule();
    return true;
  }

  // ---- The page's own events ----
  function elsewhereCheck() {
    const away = !!elsewhereShown();
    if (away !== S.elsewhere) { S.elsewhere = away; post({ kind: "elsewhere", on: away }); schedule(); }
    if (!away && !S.held && stillThere()) { movie()?.playVideo?.(); say("answered YouTube Music's are-you-still-there for you (Core is the one listening)"); }
  }
  function adCheck() {
    const classes = movie()?.classList;
    const ad = !!classes && (classes.contains("ad-showing") || classes.contains("ad-interrupting"));
    if (ad !== S.ad) { S.ad = ad; post({ kind: "ad", on: ad, id: playingId() }); schedule(); }
  }
  function onState(state) {
    // Stopped by Core: anything the app starts by itself stays silent.
    if (S.stopped && state === 1) { movie()?.pauseVideo?.(); return; }
    checkStarted(state);
    if (state === 1 && S.elsewhere) { S.elsewhere = false; post({ kind: "elsewhere", on: false }); }
    schedule();
  }
  function onSong() {
    S.songAt = now();
    hook();
    checkStarted(code());
    adCheck();
    schedule();
    // Up next is running low: the next songs of Core's list join it.
    const all = items();
    if (S.tail.length && all.length - selectedIndex(all, playingId()) - 1 < 15) void topUp(S.token);
  }
  function onTime() {
    const element = media();
    const id = playingId();
    if (!element || !id) return;
    if (element.currentTime > 0) {
      const gap = gapOf(S.last, now(), id, S.pressAt, S.ended);
      if (gap != null) post({ kind: "gap", ms: gap, from: S.last.id, to: id });
      S.last = { id, t: element.currentTime, d: element.duration, at: now() };
    }
  }
  let elementHooked = null;
  /** Listens to the player, its <video>, the queue store and YouTube Music's dialogs (once each). */
  function hook() {
    const player = movie();
    if (player && !player.__coreHooked && typeof player.addEventListener === "function") {
      player.__coreHooked = true;
      player.addEventListener("onStateChange", (state) => onState(Number(state)));
      player.addEventListener("onVideoDataChange", () => onSong());
      player.addEventListener("onVolumeChange", () => schedule());
      player.addEventListener("onError", (error) => {
        post({ kind: "error", code: Number(error) || 0, id: playingId() });
        if (S.want) fail(S.token, `the player reported error ${Number(error) || 0}`);
        schedule();
      });
      if (typeof MutationObserver === "function") new MutationObserver(adCheck).observe(player, { attributes: true, attributeFilter: ["class"] });
    }
    const element = media();
    if (element && element !== elementHooked) {
      elementHooked = element;
      element.addEventListener("timeupdate", onTime);
      element.addEventListener("ended", () => { S.ended = { id: playingId(), at: now() }; });
      element.addEventListener("pause", () => setTimeout(() => {
        if (S.held || code() !== 2) return;
        elsewhereCheck();
        if (!S.elsewhere && !stillThere()) post({ kind: "paused", hidden: !!document.hidden, visibility: String(document.visibilityState ?? "") });
      }, 300));
    }
    const target = store();
    if (target && !target.__coreHooked && typeof target.subscribe === "function") { target.__coreHooked = true; target.subscribe(schedule); }
    const popups = document.querySelector("ytmusic-popup-container");
    if (popups && !popups.__coreHooked && typeof MutationObserver === "function") {
      popups.__coreHooked = true;
      let waiting = 0;
      new MutationObserver(() => { if (!waiting) waiting = setTimeout(() => { waiting = 0; elsewhereCheck(); }, 200); })
        .observe(popups, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style"] });
    }
    return !!player;
  }
  /** Once a second: the time while a song plays, and whether WebView2 held the page's timers back. */
  function tick() {
    hook();
    const at = now();
    const playing = playingNow();
    if (S.tickAt && playing && at - S.tickAt > 4000) post({ kind: "throttled", ms: at - S.tickAt - 1000, hidden: !!document.hidden });
    S.tickAt = at;
    if (S.want) checkStarted(code());
    if (playing) post({ kind: "state", now: snapshot().now });
    else if (!S.held && code() === 2) elsewhereCheck();
  }

  // 2.5.0: the driver installs once YouTube Music's app is in the page, without waiting for its player (which may only
  // appear once something plays), and never gives up; the player is hooked whenever it appears (tick, run, peek).
  let installed = false;
  let installTimer = 0;
  function install() {
    if (installed || installTimer) return;
    P.tries++;
    hook();
    if (!app()) {
      installTimer = setTimeout(() => { installTimer = 0; install(); }, P.tries < 50 ? 200 : 1500);
      return;
    }
    installed = true;
    document.addEventListener?.("visibilitychange", () => post({ kind: "visibility", hidden: !!document.hidden }));
    document.addEventListener?.("freeze", () => post({ kind: "frozen" }));
    document.addEventListener?.("resume", () => post({ kind: "resumed" }));
    setInterval(tick, 1000);
    post({ kind: "hello", signedIn: root.ytcfg?.get?.("LOGGED_IN") === true, carrying: !!S.want, hidden: !!document.hidden });
    // After a reload through a song's own address, the song may already be playing.
    checkStarted(code());
    publish(true);
  }

  root.__coreYtmPlayer = {
    v: 1,
    run(name, args) {
      if (!installed) install();
      hook();
      const value = args ?? {};
      if (name === "playList") return playList(value);
      if (name === "control") return control(value);
      if (name === "queue") { void queue(value); return true; }
      if (name === "publish") { publish(true); return true; }
      // The self-check: one message up, to see whether the page's messages reach Core.
      if (name === "ping") return post({ kind: "pong", n: Number(value.n) || 0 });
      return false;
    },
    /** 2.5.0: Core's read of the page (eval, the way the library loads): what plays and Up next as the screens show
     *  them, the last start or failure Core asked about, and plain facts about the driver for Core's log. Nothing from
     *  the account. `qsig`: the Up next Core has; the queue comes only when it differs. `ring`: the last 30 lines. */
    peek(args) {
      if (!installed) install();
      hook();
      if (S.want) checkStarted(code());
      const { now: nowValue, queue } = snapshot();
      const qsig = [queue.current?.id ?? "", queue.total, ...queue.next.map((entry) => entry.id)].join(",");
      const id = playingId();
      const want = S.want;
      return {
        v: 1, installed, tries: P.tries, app: !!app(), player: !!movie(), video: !!media(), code: code(), id, want, from: S.from,
        twin: !!want && !!id && twins(items(), want, id), hidden: !!document.hidden, visibility: clip(document.visibilityState ?? "", 20),
        ticks: S.tickAt > 0 && now() - S.tickAt < 3500, sent: P.sent, failedPosts: P.failed, postError: P.error, reloads: P.reloads,
        token: S.token, held: !!S.held, stopped: !!S.stopped, started: S.started, failed: S.failed, way: S.way,
        now: nowValue, qsig, ...(qsig !== String(args?.qsig ?? "") ? { queue } : {}), ...(args?.ring ? { ring: P.ring.slice(-30) } : {}),
      };
    },
  };
  install();
  return true;
})()
