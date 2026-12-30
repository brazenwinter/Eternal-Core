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
    // 3.1.0 (U2): the album's and the first artist's browse ids, so "Go to album" and "Go to artist" work for the song
    // playing and for Up next (they were read and thrown away before).
    const artistRun = runs.find((run) => /^(UC|MPLA|FEmusic_library_privately_owned_artist)/.test(browse(run)));
    const entry = { id: `${renderer.videoId}#${copy}`, uri: `/watch?v=${renderer.videoId}`, title: clip(text(renderer.title)),
      artist: (artists.length ? artists.join(", ") : clip(byline.split(" • ")[0])) || null, album: album ? clip(album.text, 160) : null,
      art: art(renderer.thumbnail?.thumbnails), canRemove: true,
      albumId: album ? clip(browse(album), 160) || null : null, artistId: artistRun ? clip(browse(artistRun), 160) || null : null };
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
  /** Core's queue: the song playing and Up next (`limit` at most; `total` counts them all). `radio`: the song ids Core
   *  added as the radio that follows a list (3.1.0, U4); they carry `radio: true` for the "Radio continues" label. */
  function queueOf(items, playingId, limit = 200, radio = null) {
    const entries = entriesOf(items);
    if (radio && radio.size) for (const entry of entries) if (entry && radio.has(entry.id.split("#")[0])) entry.radio = true;
    const at = selectedIndex(items, playingId);
    const next = entries.slice(at + 1).filter(Boolean);
    // Core 4.0.0 (tour 12): whether this queue follows the song playing (its selected item is that song or its other
    // version). Where it doesn't, its Up next isn't what plays next, and Core keeps its own list on screen.
    return { current: at >= 0 ? entries[at] : null, next: next.slice(0, limit), total: next.length, follows: follows(items, playingId, at) };
  }
  /** Whether the queue's item `at` (its selected one) is the song playing or its other version. Nothing playing: yes. */
  function follows(items, playingId, at = selectedIndex(items, playingId)) {
    if (!playingId) return true;
    const renderer = rendererOf(items[at]);
    return !!renderer && (renderer.videoId === playingId || twins(items, renderer.videoId, playingId));
  }
  /** Core 4.0.0 (his 3.5.0 tour 12, "skipping songs is buggy, like it refreshes the whole player"; his log: 31 of about
   *  40 Next presses went to a new radio or a leftover list, another song than the one on screen, and the player swapped
   *  itself again 1.4 to 2.5 s later). Core's list is the only one: Core names the song by its id and the page only
   *  chooses how to get there. "here": it already plays. "queue": it is in YouTube Music's own queue and that queue
   *  follows the song playing, so the queue's own pick plays it (about a quarter of a second on his PC). "list": anywhere
   *  else, YouTube Music's own navigation to that id with Core's list around it. Never the app's radio and never the
   *  player's own next, which pick a song by themselves. Pure. */
  function gotoPlan({ items, playingId, target }) {
    if (!ID.test(target ?? "")) return { kind: "none" };
    const list = Array.isArray(items) ? items : [];
    if (target === playingId || twins(list, target, playingId)) return { kind: "here" };
    if (playingId && follows(list, playingId)) {
      const selected = selectedIndex(list, playingId);
      // The nearest copy after the song playing (a list can hold a song twice), else any copy.
      const after = list.findIndex((item, index) => index > selected && idsOf(item).includes(target));
      const at = after >= 0 ? after : list.findIndex((item) => idsOf(item).includes(target));
      if (at >= 0) return { kind: "queue", at };
    }
    return { kind: "list" };
  }
  /** Core 4.0.0 (tour 13, "randomly stops playing when in background"; his log: quiet at 2:54, 3:12 and 5:55 PM, each
   *  time after a song outside YouTube Music's list): what plays when a song has ended and nothing new started. The
   *  queue's next item when the queue follows that song ("queue"), else the first of Core's songs still to come
   *  ("list"), else nothing (Core's list is done; the radio that follows a list takes it from there). Repeat-one, a song
   *  Core paused or stopped: nothing. Pure. */
  function endedPlan({ items, playingId, repeat, held, stopped, tail }) {
    if (held || stopped || repeat === "one" || !ID.test(playingId ?? "")) return { kind: "none" };
    const list = Array.isArray(items) ? items : [];
    const selected = selectedIndex(list, playingId);
    if (selected >= 0 && follows(list, playingId, selected)) {
      const next = list.findIndex((item, index) => index > selected && !!rendererOf(item));
      if (next >= 0) return { kind: "queue", at: next, target: rendererOf(list[next]).videoId };
      if (repeat === "all" && list.length > 1 && rendererOf(list[0])) return { kind: "queue", at: 0, target: rendererOf(list[0]).videoId };
    }
    const first = (Array.isArray(tail) ? tail : []).find((id) => ID.test(id ?? ""));
    return first ? { kind: "list", target: first } : { kind: "none" };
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
  /** 3.1.0 (U1, "full player song art doesn't load"): the song's picture, and where it came from. The queue entry for
   *  the id playing first; else the queue item that is this song's other version (`twinArt`); else the picture
   *  YouTube Music gives the system's media controls (`mediaArt`, navigator.mediaSession); else the video's own
   *  thumbnail on YouTube's image server (never for an upload, whose id has none). Pure. */
  function coverOf({ entryArt, twinArt, mediaArt, videoId, upload }) {
    const good = (url) => typeof url === "string" && url.startsWith("https://") ? url.slice(0, 800) : null;
    if (good(entryArt)) return { cover: good(entryArt), from: "page" };
    if (good(twinArt)) return { cover: good(twinArt), from: "page" };
    if (good(mediaArt)) return { cover: good(mediaArt), from: "mediaSession" };
    if (!upload && ID.test(videoId ?? "")) return { cover: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, from: "thumbnail" };
    return { cover: null, from: "none" };
  }
  /** The biggest picture in navigator.mediaSession's artwork list (YouTube Music fills it for the song playing). */
  function mediaArtOf(metadata) {
    const list = Array.isArray(metadata?.artwork) ? metadata.artwork : [];
    const size = (item) => Number(String(item?.sizes ?? "").split(/[x\s]/i)[0]) || 0;
    const best = list.filter((item) => typeof item?.src === "string" && item.src.startsWith("https://"))
      .reduce((a, b) => (!a || size(b) >= size(a) ? b : a), null);
    return best ? best.src.slice(0, 800) : null;
  }
  /** Whether Core should add the radio of the last song in Up next (3.1.0, U4, "There should always be an up next
   *  song"): Core's own list has nothing left to add (`tail`), Up next has one song or none after the one playing
   *  (`left`), repeat is off, Core isn't stopped or checking quietly, and that song's radio wasn't added already
   *  (`seeded`). Pure. */
  function radioDue({ tail, left, repeat, stopped, silent, seed, seeded }) {
    if (stopped || silent || repeat !== "off" || (Number(tail) || 0) > 0) return false;
    if (!ID.test(seed ?? "") || seed === seeded) return false;
    return (Number(left) || 0) <= 1;
  }
  /** The songs of a radio answer (YouTube Music's /next with playlistId RDAMVM<id>), the seed and ids already in Up
   *  next left out. Pure. */
  function radioIds(answer, skip) {
    const out = [];
    const seen = new Set(skip ?? []);
    const walk = (node, depth) => {
      if (!node || depth > 30 || out.length >= 50) return;
      if (Array.isArray(node)) { for (const child of node) walk(child, depth + 1); return; }
      if (typeof node !== "object") return;
      const id = node.playlistPanelVideoRenderer?.videoId;
      if (ID.test(id ?? "")) { if (!seen.has(id)) { seen.add(id); out.push(id); } return; }
      // A song/video pair's other version is the same song: never a second entry.
      for (const [key, value] of Object.entries(node)) if (key !== "counterpart") walk(value, depth + 1);
    };
    // The radio's own list (its playlist panel) where the answer has one, else the whole answer.
    const find = (node, depth) => {
      if (!node || typeof node !== "object" || depth > 30) return null;
      if (node.playlistPanelRenderer) return node.playlistPanelRenderer;
      for (const value of Object.values(node)) { const found = find(value, depth + 1); if (found) return found; }
      return null;
    };
    const panel = find(answer, 0);
    walk(panel?.contents ?? answer?.contents ?? answer, 0);
    return out;
  }
  /** The queue entry that holds `videoId` as its other version (the song/video pair), or null. Pure. */
  function twinEntryOf(items, videoId) {
    if (!ID.test(videoId ?? "")) return null;
    const list = Array.isArray(items) ? items : [];
    const item = list.find((candidate) => idsOf(candidate).includes(videoId));
    return item ? entryOf(rendererOf(item), 0) : null;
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
    const upload = !!(shown ? shown.upload : entry?.upload ?? p.twin?.upload);
    const picture = shown ? { cover: shown.art ?? null, from: shown.art ? "core" : "none" }
      : coverOf({ entryArt: entry?.art, twinArt: p.twin?.art, mediaArt: p.mediaArt, videoId, upload });
    const ids = shown ? { albumId: shown.albumId ?? null, artistId: shown.artistId ?? null }
      : { albumId: entry?.albumId ?? p.twin?.albumId ?? null, artistId: entry?.artistId ?? p.twin?.artistId ?? null };
    return {
      id: entry?.id ?? `${shown ? want : videoId}#0`, videoId: shown ? want : videoId,
      title: clip(shown ? shown.title : entry?.title || p.data?.title || ""),
      artist: (shown ? shown.artist : entry?.artist ?? clip(p.data?.author)) || null,
      album: (shown ? shown.album : entry?.album ?? p.twin?.album) ?? null, cover: picture.cover, artFrom: picture.from, ...ids,
      duration, elapsed: shown ? 0 : Math.max(0, Number(p.time) || 0), volume: Math.min(1, Math.max(0, Number(p.volume ?? 100) / 100)),
      playing: state === "playing" || state === "loading", loading: state === "loading",
      shuffle: !!p.shuffle, repeat: p.repeat ?? "off", canShuffle: true, canRepeat: true,
      notice: p.elsewhere ? ELSEWHERE_LINE : p.ad ? AD_LINE : null,
      upload, elsewhere: !!p.elsewhere, ad: !!p.ad, engine: "page",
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
  /** 3.2.0 (M1, "next song not working"): where Next or Previous goes. The bar's own Next button did nothing on the
   *  owner's PC and nothing checked it, so both now take the path choosing a song in Up next takes (it works there):
   *  "queue" picks item `at` (`target`) in the app's own queue, then checks it started. "restart": Previous more than
   *  3 s into a song (or with nothing before it) starts it again. "list": Previous from the first song of Up next goes
   *  to the song before it in Core's list. "api": no song to pick (the end of Up next), so the player's own Next. */
  /** 3.3.0 (N5, the tour's Next: 3 s by navigation, then three more skips in a row): where the app's queue doesn't
   *  follow the song that plays (its selected item is another song: Core's list isn't YouTube Music's queue), a pick in
   *  that queue never starts anything. There Next drives the page's own next first ("own": the player's nextVideo,
   *  checked), then YouTube Music's navigation to the same song. */
  function queueFollows(items, playingId) {
    if (!playingId) return true;
    const renderer = rendererOf(items[selectedIndex(items, playingId)]);
    if (!renderer?.videoId) return true;
    return renderer.videoId === playingId || twins(items, renderer.videoId, playingId);
  }
  /** 3.4.0 (tour 8): Next at the end of YouTube Music's queue, or when the song playing isn't in it, follows Core's own
   *  Up next ("tail", the rest of Core's list) and, when that is empty too, the radio for the song playing ("radio"),
   *  never the player's own next button (which started the same song again). */
  function stepPlan({ items, playingId, direction, repeat, time, before, tail }) {
    const selected = selectedIndex(items, playingId);
    const follows = queueFollows(items, playingId);
    const pick = (at) => {
      const renderer = rendererOf(items[at]);
      if (!renderer?.videoId) return null;
      return follows ? { kind: "queue", at, target: renderer.videoId } : { kind: "own", at, target: renderer.videoId };
    };
    if (direction < 0) {
      if (Number(time) > 3) return { kind: "restart" };
      if (selected > 0) return pick(selected - 1) ?? { kind: "api" };
      return Number(before) > 0 ? { kind: "list" } : { kind: "restart" };
    }
    if (selected >= 0 && selected + 1 < items.length) return pick(selected + 1) ?? { kind: "api" };
    if (selected >= 0 && repeat === "all" && items.length > 1) return pick(0) ?? { kind: "api" };
    if (Number(tail) > 0) return { kind: "tail" };
    return ID.test(playingId ?? "") ? { kind: "radio", target: null } : { kind: "api" };
  }
  /** 3.3.0 (N5): whether a Next or Previous press goes ahead. "pending": one is still on its way (no result yet, under
   *  6 s): presses made meanwhile merge into it, so four quick presses never skip four songs. "late": the press reached
   *  the page more than 3 s after Core sent it (`sentAt`, ms), so it would land on whatever plays by then. Else null.
   *  The page only writes a result down when it checks (1.2 s and later), so a step whose new song (`playing`, with the
   *  player's `state` playing or paused) is already there has arrived, and the next press goes ahead. */
  function stepMerge({ step, at, sentAt, playing, state }) {
    if (Number(sentAt) > 0 && at - Number(sentAt) > 3000) return "late";
    if (step && playing && playing !== step.from && (state === 1 || state === 2)) return null;
    if (step && step.result == null && at - Number(step.at) < 6000) return "pending";
    return null;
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

  /** Core 3.3.0 (his 3.2.0 tour P5): the <video>'s volume for a fade. `base` is YouTube Music's own volume (0 to 100),
   *  which the fade never changes; `gain` (0 to 1) is Core's transient level on top of it. */
  function gainedVolume(base, gain) {
    const level = Math.min(100, Math.max(0, Number(base) || 0)) / 100;
    const share = Math.min(1, Math.max(0, Number.isFinite(Number(gain)) ? Number(gain) : 1));
    return Math.round(level * share * 1000) / 1000;
  }

  /** Core 4.0.0 (tour 14): the gain levels of a skip fade, one every `stepMs`, from `from` to `to` over `ms`. The last
   *  step lands on `to` exactly at `ms`; a fade of 0 ms is one step straight to `to`. */
  function fadeSteps(from, to, ms, stepMs = 30) {
    const a = Math.min(1, Math.max(0, Number.isFinite(Number(from)) ? Number(from) : 1));
    const b = Math.min(1, Math.max(0, Number.isFinite(Number(to)) ? Number(to) : 1));
    const span = Math.max(0, Math.min(2000, Number(ms) || 0));
    const count = Math.max(1, Math.ceil(span / Math.max(10, stepMs)));
    const out = [];
    for (let i = 1; i <= count; i++) out.push({ at: Math.round((span * i) / count), gain: Math.round((a + ((b - a) * i) / count) * 1000) / 1000 });
    return out;
  }

  const map = { fadeSteps, gotoPlan, endedPlan, follows, gainedVolume, rendererOf, selectedIndex, entryOf, entriesOf, queueOf, locate, repeatOf, stateOf, nowOf, queueSteps, stepPlan, queueFollows, stepMerge, addAction, gapOf,
    idsOf, twins, startOf, reloadDue, coverOf, mediaArtOf, radioDue, radioIds, twinEntryOf, ELSEWHERE_LINE, AD_LINE };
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
    // 3.3.0 (N6, "page messages never reach Core"): sent as text, never as an object. The window's first listener
    // (Tauri's own, added when the window is made) reads every message as text and fails on an object; WebView2 then
    // stops and Core's listener, added after it, never hears a word. Aster's own page bridges send text for the same
    // reason (discord_calls.js, youtube_site_navigation.js).
    try { view.postMessage(JSON.stringify({ coreYtm: 1, ...message })); P.sent++; return true; }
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
  /** One of the player bar's own buttons (shuffle, repeat; Next and Previous only as a last resort), pressed as a
   *  click would. */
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
    pressAt: Number(kept.pressAt) || 0, silent: null, sig: "", qsig: "", ad: false, elsewhere: false, last: null, ended: null, tickAt: 0, filling: false, skipToken: 0, skipOwned: false,
    // 3.1.0 (U4): the songs Core added as radio after a list, and the song whose radio was added last.
    radio: new Set(Array.isArray(kept.radio) ? kept.radio.filter((id) => ID.test(id)) : []), seeded: ID.test(kept.seeded ?? "") ? kept.seeded : null, radioing: false, radioLast: null,
    // 3.2.0 (M1): the last Next or Previous (which way it went, from and to, and how it ended), for Core's reads.
    step: null, stepToken: 0,
    // 3.3.0 (P5): Core's fade level on top of YouTube Music's own volume, and that volume as it was when the fade began.
    // `gainOwn` is the level the player itself had put on the <video> (`gainOn`), `gainSet` what the fade last put there.
    gain: 1, gainBase: null, gaining: false, gainSaid: -1, gainOn: null, gainOwn: 1, gainSet: -1,
  };
  function keep() {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ want: S.want, wantItem: S.wantItem, token: S.token, start: S.start, held: S.held, way: S.way,
        began: S.began, tail: S.tail.slice(0, 20_000), before: S.before.slice(-200), shuffle: S.shuffle, arranged: S.arranged, stopped: S.stopped,
        from: S.from, pressAt: S.pressAt, started: S.started, reloads: P.reloads, ring: P.ring.slice(-30),
        radio: [...S.radio].slice(-400), seeded: S.seeded }));
    } catch { /* this load keeps it */ }
  }

  // ---- What Core is told ----
  function snapshot() {
    // Stopped by Core (the backup took over, or the self-check ended with nothing to put back): nothing is loaded.
    if (S.stopped) return { now: null, queue: { current: null, next: [], total: 0 } };
    const player = movie();
    const data = player?.getVideoData?.() ?? {};
    const all = items();
    const queue = queueOf(all, data.video_id ?? null, 200, S.radio);
    const matches = queue.current && queue.current.uri === `/watch?v=${data.video_id}`;
    let mediaArt = null;
    try { mediaArt = matches ? null : mediaArtOf(root.navigator?.mediaSession?.metadata); } catch { mediaArt = null; }
    const nowValue = nowOf({ code: code(), data, time: player?.getCurrentTime?.(), duration: player?.getDuration?.(),
      volume: S.silent ? S.silent.volume : S.gainBase ?? player?.getVolume?.(), entry: queue.current, shuffle: S.shuffle, repeat: repeatNow(),
      ad: S.ad, elsewhere: S.elsewhere, want: S.want, wantItem: S.wantItem,
      twin: matches ? null : twinEntryOf(all, data.video_id), mediaArt });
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
      arranged: false, pressAt: now(), began: now(), elsewhere: false, stopped: false, from: current, failed: null, radio: new Set(), seeded: null });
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
      if (all.length === last && follows(all, playingId())) break;
      last = all.length;
      await sleep(150);
      if (token !== S.token) return;
    }
    const all = items();
    const selected = selectedIndex(all, playingId());
    // 4.0.0 (tour 12): a queue whose selected item is another song isn't this song's queue: Core's list isn't poured into
    // it (it stays the page's to play next, ytm_player.js `endedPlan`, and Core's screens keep their own list).
    if (selected < 0 || !follows(all, playingId(), selected)) { say("Up next: the song isn't in YouTube Music's queue; the app's own list stays and Core's list plays after it"); return; }
    for (let index = all.length - 1; index > selected; index--) dispatch({ type: "REMOVE_ITEM", payload: index });
    await topUp(token, 100);
    await radioCheck(token);
    publish(true);
  }
  /** 3.1.0 (U4): when Core's list has run out (or was one song), YouTube Music's radio for the last song in Up next
   *  joins the end, as the app's own Autoplay does: /next with playlistId RDAMVM<id>, then the songs' own queue items
   *  (get_queue, the same items Core's lists use). Up to 25 songs at a time; it runs again when they run low. */
  async function radioCheck(token) {
    if (S.radioing || token !== S.token) return;
    const all = items();
    const selected = selectedIndex(all, playingId());
    if (selected < 0) return;
    const queued = all.map(rendererOf).filter(Boolean).map((renderer) => renderer.videoId);
    const seed = queued[queued.length - 1] ?? playingId();
    if (!radioDue({ tail: S.tail.length, left: all.length - selected - 1, repeat: repeatNow(), stopped: S.stopped, silent: !!S.silent, seed, seeded: S.seeded })) return;
    if (!store()) return;
    S.radioing = true;
    S.seeded = seed;
    keep();
    try {
      const net = app()?.networkManager;
      if (typeof net?.fetch !== "function") { say("Up next: the radio couldn't be asked for (YouTube Music's client isn't ready)"); return; }
      const answer = await net.fetch("/next", { videoId: seed, playlistId: `RDAMVM${seed}`, isAudioOnly: true,
        enablePersistentPlaylistPanel: true, tunerSettingValue: "AUTOMIX_SETTING_NORMAL" });
      if (token !== S.token) return;
      const ids = radioIds(answer, queued).slice(0, 25);
      if (!ids.length) { say(`Up next: radio after ${seed} came back empty`); return; }
      const contents = await contentsFor(ids);
      if (token !== S.token) return;
      if (addItems(contents, items().length)) {
        for (const id of ids) S.radio.add(id);
        remember(`up next: radio added after ${seed} (${contents.length} songs)`);
        S.radioLast = { seed, count: contents.length };
        post({ kind: "radio", seed, count: contents.length });
      }
      keep();
      publish(true);
    } catch (error) {
      say(`Up next: the radio after ${seed} couldn't be added (${clip(error?.message ?? error, 120)})`);
    } finally { S.radioing = false; }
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
  /** The songs of Up next from item `at` on, then the rest of Core's list (each with whether it is an upload). */
  function songsFrom(all, at) {
    return [...all.slice(Math.max(0, at)).map(rendererOf).filter(Boolean).map((renderer) => ({ id: renderer.videoId,
      upload: renderer.navigationEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType === UPLOAD })),
    ...S.tail.map((id) => ({ id }))];
  }
  /** The queue's selected item back on the song that really plays (a pick that didn't start leaves it one ahead). */
  function restoreIndex(from) {
    const all = items();
    const at = all.findIndex((item) => rendererOf(item)?.videoId === from);
    if (at >= 0 && selectedIndex(all, null) !== at) dispatch({ type: "SET_INDEX", payload: at });
  }
  /** 3.2.0 (M1): Next (1) and Previous (-1), checked. A pick in the queue gets 2.5 s, then the song starts through
   *  YouTube Music's own navigation (as a pick in Up next that didn't start does); if after that nothing new plays,
   *  the queue goes back to the song playing and Core is sent the real Up next. Every way and ending is written down
   *  (the ring, so a read carries it, and a message where those reach Core). */
  function step(direction) {
    const player = movie();
    const all = items();
    const from = playingId();
    const what = direction > 0 ? "next" : "previous";
    const plan = stepPlan({ items: all, playingId: from, direction, repeat: repeatNow(), time: player?.getCurrentTime?.() ?? 0, before: S.before.length, tail: S.tail.length });
    const mine = ++S.stepToken;
    S.step = { what, way: plan.kind, from, to: plan.target ?? null, at: now(), result: null };
    const moved = (target) => { const id = playingId(); return !!id && id !== from && (!target || id === target || twins(items(), target, id)); };
    const done = (result, line) => { if (S.step && mine === S.stepToken) { S.step.result = result; say(`${what}: ${line}`); keep(); } };
    if (plan.kind === "restart") { player?.seekTo?.(0, true); done("restarted", "started the song again"); return; }
    if (plan.kind === "list") {
      // The first song of Up next, started from the middle of a list: the song before it in that list.
      const selected = selectedIndex(all, from);
      const list = [...S.before.map((id) => ({ id })), ...songsFrom(all, selected < 0 ? 0 : selected)];
      playList({ list, index: S.before.length - 1, token: S.token });
      done("asked", `the song before this one in Core's list (${S.want ?? "?"}), through YouTube Music's own navigation`);
      return;
    }
    if (plan.kind === "tail") {
      // 3.4.0 (tour 8): the rest of Core's own Up next, from its first song.
      const list = S.tail.map((id) => ({ id }));
      playList({ list, index: 0, token: S.token });
      done("asked", `the next song in Core's Up next (${S.want ?? "?"}), as YouTube Music's queue had ended`);
      return;
    }
    if (plan.kind === "radio") {
      // 3.4.0 (tour 8): nothing left in Core's Up next: the radio for the song playing, its first song started.
      (async () => {
        try {
          const net = app()?.networkManager;
          if (typeof net?.fetch !== "function") { done("stuck", "the radio couldn't be asked for (YouTube Music's client isn't ready)"); publish(true); return; }
          const answer = await net.fetch("/next", { videoId: from, playlistId: `RDAMVM${from}`, isAudioOnly: true,
            enablePersistentPlaylistPanel: true, tunerSettingValue: "AUTOMIX_SETTING_NORMAL" });
          if (mine !== S.stepToken) return;
          const ids = radioIds(answer, [from]).slice(0, 25);
          if (!ids.length) { done("stuck", `the radio after ${from} came back empty`); publish(true); return; }
          playList({ list: ids.map((id) => ({ id })), index: 0, token: S.token });
          remember(`up next: Next started the radio after ${from} (${ids.length} songs)`);
          done("asked", `the radio after ${from} (${ids[0]}), as Core's Up next was empty`);
        } catch (error) {
          if (mine === S.stepToken) { done("stuck", `the radio after ${from} couldn't be asked for (${clip(error?.message ?? error, 120)})`); publish(true); }
        }
      })();
      return;
    }
    if (plan.kind === "api") {
      if (direction > 0) player?.nextVideo?.(); else player?.previousVideo?.();
      setTimeout(() => {
        if (mine !== S.stepToken) return;
        if (moved(null)) { done("moved", `by the player's own button, ${from ?? "none"} → ${playingId()}, ${now() - S.step.at} ms`); return; }
        if (!barPress(direction > 0 ? "next-button" : "previous-button")) { done("stuck", `didn't move (end of Up next; still ${from ?? "none"})`); publish(true); return; }
        setTimeout(() => {
          if (mine !== S.stepToken) return;
          if (moved(null)) done("moved", `by the bar's button, ${from ?? "none"} → ${playingId()}, ${now() - S.step.at} ms`);
          else { done("stuck", `didn't move (end of Up next; still ${from ?? "none"})`); publish(true); }
        }, 2500);
      }, 2500);
      return;
    }
    const { at, target } = plan;
    /** The song through YouTube Music's own navigation (its 4 s fallback opens the song's own address, as for any
     *  start); if after that nothing new plays, the queue goes back on the song playing and Core gets the real Up next. */
    const navigation = (line) => {
      restoreIndex(from);
      S.step.way = "navigation";
      say(`${what}: ${line}; trying YouTube Music's own navigation`);
      const now0 = items();
      const selected = selectedIndex(now0, playingId());
      const ahead = direction > 0 ? songsFrom(now0, selected + 1) : songsFrom(now0, Math.max(0, selected - 1));
      const listed = ahead.findIndex((song) => song.id === target);
      const list = listed > 0 ? ahead.slice(listed) : ahead.length && ahead[0].id === target ? ahead : [{ id: target }, ...ahead];
      const before = from ? [...S.before, from] : [...S.before];
      playList({ list: direction > 0 ? [...before.map((id) => ({ id })), ...list] : list, index: direction > 0 ? before.length : 0, token: S.token });
      setTimeout(() => {
        if (mine !== S.stepToken) return;
        if (moved(target)) { done("moved", `by navigation, ${from ?? "none"} → ${playingId()}, ${now() - S.step.at} ms`); return; }
        if (playingId() === from) {
          // Nothing new plays: Up next as it really is, for Core's screens too.
          S.want = null; S.wantItem = null;
          restoreIndex(from);
          done("stuck", `didn't move (player state ${code()}, still ${from ?? "none"}); Up next put back`);
          publish(true);
        } else done("moved", `${from ?? "none"} → ${playingId() ?? "none"} (not the song asked for, ${target})`);
      }, 6000);
    };
    if (plan.kind === "own") {
      // 3.3.0 (N5): the app's queue doesn't follow this song, so a pick in it would start nothing: the player's own
      // next first, checked after 1.2 s, then navigation to the same song.
      if (direction > 0) player?.nextVideo?.(); else player?.previousVideo?.();
      setTimeout(() => {
        if (mine !== S.stepToken) return;
        if (moved(null)) { done("moved", `by the page's own ${what}, ${from ?? "none"} → ${playingId()}, ${now() - S.step.at} ms (the queue didn't follow this song)`); return; }
        navigation(`the page's own ${what} didn't move (the queue didn't follow this song, player state ${code()})`);
      }, 1200);
      return;
    }
    // "queue": the same pick choosing a song in Up next makes. 3.3.0 (N5): checked after 1.5 s (a pick that works
    // sounds in about 0.3 s on his PC), where 3.2.0 waited 2.5 s before the navigation that worked.
    dispatch({ type: "SET_INDEX", payload: at });
    setTimeout(() => {
      if (mine !== S.stepToken) return;
      if (moved(target)) { done("moved", `by queue, ${from ?? "none"} → ${playingId()}, ${now() - S.step.at} ms`); return; }
      navigation(`picking ${target} in Up next didn't start it (player state ${code()}, playing ${playingId() ?? "none"})`);
    }, 1500);
  }
  /** Core 4.0.0 (tour 14): the skip fade. A press lowers the song over Core's fade time (`skipFade`, 0 to 1) and the song
   *  it asked for comes up over the same time once it plays (`skipFadeIn`). It rides the same gain as the launch fade but
   *  never takes it over: while that fade holds the level, a skip plays at once with no fade of its own. Any pause, stop
   *  or 4 s without the asked song puts the level back in full. */
  function rampTo(to, ms, then) {
    const mine = ++S.skipToken;
    const steps = fadeSteps(S.gain ?? 1, to, ms);
    const begun = now();
    const tick = () => {
      if (mine !== S.skipToken) return;
      const gone = now() - begun;
      let level = steps[steps.length - 1].gain;
      for (const step of steps) if (step.at >= gone) { level = step.gain; break; }
      gainTo(level);
      if (gone >= steps[steps.length - 1].at) { then?.(); return; }
      setTimeout(tick, 30);
    };
    tick();
  }
  function skipFade(value, ms) {
    if (S.gainBase != null && !S.skipOwned) return false;
    const to = Math.min(1, Math.max(0, Number(value)));
    if (!Number.isFinite(to)) return false;
    S.skipOwned = to < 1;
    rampTo(to, ms, () => { if (to >= 1) S.skipOwned = false; });
    return true;
  }
  function skipFadeEnd(why) {
    if (!S.skipOwned) return;
    S.skipToken++;
    S.skipOwned = false;
    gainTo(1);
    if (why) say(`skip fade: level back in full (${why})`);
  }
  function skipFadeIn(id, ms) {
    if (!S.skipOwned) return;
    const span = Math.max(0, Math.min(2000, Number(ms) || 0));
    if (!span || !ID.test(id ?? "")) { skipFadeEnd(); return; }
    const mine = ++S.skipToken;
    const begun = now();
    const wait = () => {
      if (mine !== S.skipToken) return;
      const playing = playingId();
      if (playing && (playing === id || twins(items(), id, playing)) && code() === 1) {
        rampTo(1, span, () => { S.skipOwned = false; });
        return;
      }
      if (now() - begun > 4000) { skipFadeEnd(`${id} didn't play within 4 s`); return; }
      setTimeout(wait, 40);
    };
    wait();
  }
  /** Core 4.0.0 (tour 12): plays the song Core names (`id`), Core's own `list` around it (`index` is its place there:
   *  the songs before it are what Previous goes back through, the songs after it Up next). The queue's own pick where
   *  YouTube Music's queue follows the song playing and holds it; else YouTube Music's own navigation to that id (as
   *  any start, with its 4 s fallback to the song's own address). Never the app's radio or the player's own next. Each
   *  ending is written down: what was asked and what plays. */
  function goto({ id, list, index, what, fadeIn }) {
    const player = movie();
    const all = items();
    const from = playingId();
    const plan = gotoPlan({ items: all, playingId: from, target: id });
    const label = ["next", "previous", "up next", "song ended"].includes(what) ? what : "next";
    const mine = ++S.stepToken;
    S.step = { what: label, way: `goto-${plan.kind}`, from, to: ID.test(id ?? "") ? id : null, at: now(), result: null };
    S.held = false; S.stopped = false; S.pressAt = now();
    skipFadeIn(id, fadeIn);
    const arrived = () => { const playing = playingId(); return !!playing && (playing === id || twins(items(), id, playing)); };
    const done = (result, line) => { if (S.step && mine === S.stepToken) { S.step.result = result; say(`${label}: ${line}`); keep(); } };
    const byList = (why) => {
      const songs = (Array.isArray(list) ? list : []).filter((item) => ID.test(item?.id ?? "")).map(slim);
      let at = Math.max(0, Math.min(Number(index) || 0, songs.length - 1));
      if (songs[at]?.id !== id) { const found = songs.findIndex((song) => song.id === id); if (found >= 0) at = found; else { songs.splice(at, 0, { id }); } }
      // Songs of Core's list the page holds back (beyond what Core's screens were sent) still follow.
      const listed = new Set(songs.map((song) => song.id));
      for (const extra of S.tail) if (!listed.has(extra)) songs.push({ id: extra });
      S.step.way = "goto-list";
      remember(`${label}: ${why}; asking YouTube Music for ${id} by its id`);
      playList({ list: songs, index: at, token: S.token });
      setTimeout(() => {
        if (mine !== S.stepToken) return;
        if (arrived()) done("moved", `asked ${id}, playing ${playingId()} (YouTube Music's own navigation), ${now() - S.step.at} ms`);
        else done("stuck", `asked ${id}, still ${playingId() ?? "nothing"} after 6 s (player state ${code()})`);
      }, 6000);
    };
    if (plan.kind === "none") { done("stuck", "no song was named"); publish(true); return false; }
    if (plan.kind === "here") {
      if (!playingNow()) player?.playVideo?.();
      done("moved", `asked ${id}, which already plays`);
      publish(true);
      return true;
    }
    if (plan.kind === "queue") {
      dispatch({ type: "SET_INDEX", payload: plan.at });
      setTimeout(() => {
        if (mine !== S.stepToken) return;
        if (arrived()) { done("moved", `asked ${id}, playing ${playingId()} (YouTube Music's own queue), ${now() - S.step.at} ms`); return; }
        restoreIndex(from);
        byList(`picking ${id} in YouTube Music's queue didn't start it (playing ${playingId() ?? "nothing"})`);
      }, 1500);
      schedule();
      return true;
    }
    byList(from ? `${id} isn't in a YouTube Music queue that follows ${from}` : `nothing plays yet`);
    return true;
  }
  /** Core 4.0.0 (tour 13): a song ended and, 1.5 s on, nothing new plays: the page starts the next song itself (the
   *  queue's next item, else the first of Core's songs still to come). Every such start is written down. */
  let endedTimer = 0;
  function onEnded() {
    const ended = playingId();
    if (endedTimer) root.clearTimeout?.(endedTimer);
    endedTimer = setTimeout(() => {
      endedTimer = 0;
      if (playingId() !== ended || code() !== 0) return;
      const plan = endedPlan({ items: items(), playingId: ended, repeat: repeatNow(), held: S.held, stopped: S.stopped, tail: S.tail });
      if (plan.kind === "none") { say(`song ended: ${ended ?? "?"} ended and nothing comes after it in Core's list`); publish(true); return; }
      say(`song ended: nothing started after ${ended}; playing ${plan.target} (${plan.kind === "queue" ? "next in YouTube Music's queue" : "next in Core's list"})`);
      post({ kind: "ended", from: ended, to: plan.target, way: plan.kind });
      if (plan.kind === "queue") {
        dispatch({ type: "SET_INDEX", payload: plan.at });
        setTimeout(() => { if (playingId() === ended) { movie()?.playVideo?.(); } }, 1500);
        schedule();
        return;
      }
      playList({ list: S.tail.map((id) => ({ id })), index: 0, token: S.token });
    }, 1500);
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
  /** 3.3.0 (P5): sets the <video>'s own volume to the level the player gave it times Core's fade level, without moving
   *  YouTube Music's slider or its saved volume. Applied again whenever the player resets the element. The player's level
   *  is read from the <video> itself, not worked out from the slider: YouTube plays loud songs under the slider's level
   *  (its loudness levelling), and a fade that ended on the slider's own number left such a song louder than before. */
  function holdGain() {
    const element = media();
    if (!element || S.gainBase == null) return;
    if (element !== S.gainOn || Math.abs(element.volume - S.gainSet) >= 0.004) { S.gainOn = element; S.gainOwn = element.volume; }
    const want = gainedVolume(S.gainOwn * 100, S.gain);
    S.gainSet = want;
    if (Math.abs(element.volume - want) < 0.0005) return;
    S.gaining = true;
    try { element.volume = want; } catch { /* a page without a player */ }
    S.gaining = false;
  }
  /** The fade is over: the player's own level back on the <video>, unless the player has set a new one meanwhile. */
  function endGain(base) {
    const player = movie();
    if (!S.silent) player?.setVolume?.(base);
    const element = media();
    if (element && element === S.gainOn && Math.abs(element.volume - S.gainSet) < 0.004) element.volume = S.gainOwn;
    S.gainOn = null; S.gainSet = -1;
  }
  function gainTo(value) {
    const gain = Math.min(1, Math.max(0, Number(value)));
    if (!Number.isFinite(gain)) return false;
    const player = movie();
    if (gain < 1 && S.gainBase == null) S.gainBase = S.silent ? S.silent.volume : Number(player?.getVolume?.() ?? 100);
    S.gain = gain;
    // One ring line per quarter, so a read of the page shows the fade landed on the <video> itself.
    const quarter = Math.round(gain * 4);
    if (quarter !== S.gainSaid) {
      S.gainSaid = quarter;
      remember(`gain ${gain.toFixed(2)} on YouTube Music's volume ${S.gainBase ?? "as it is"}`);
    }
    if (gain >= 1) {
      const base = S.gainBase;
      S.gainBase = null;
      S.gainSaid = -1;
      if (base != null) endGain(base);
      return true;
    }
    holdGain();
    return true;
  }
  function control({ action, value, sentAt, ms }) {
    const player = movie();
    switch (action) {
      // 3.3.0 (P5): many times a second during a fade, so it publishes nothing and keeps nothing.
      case "gain": return gainTo(value);
      // Core 4.0.0 (tour 14): the skip fade's lowering on a press; `value` is the level, `ms` the time it takes.
      case "skipFade": return skipFade(value, ms);
      case "play": S.held = false; S.stopped = false; takeBack(); player?.playVideo?.(); break;
      case "pause": S.held = true; skipFadeEnd("paused"); player?.pauseVideo?.(); break;
      case "toggle": return control({ action: playingNow() && !S.elsewhere ? "pause" : "play" });
      case "next": case "previous": {
        // 3.3.0 (N5): a press while one is on its way merges into it; a press that arrives late is dropped.
        const merged = stepMerge({ step: S.step, at: now(), sentAt: sentAt, playing: playingId(), state: code() });
        if (merged) { say(`${action}: ${merged === "late" ? `reached the page ${now() - Number(sentAt)} ms after the press; dropped` : "pressed again while the last press is on its way; merged into it"}`); return true; }
        S.held = false; S.pressAt = now(); step(action === "next" ? 1 : -1); break;
      }
      case "seek": player?.seekTo?.(Math.max(0, Number(value) || 0), true); break;
      case "volume": {
        const level = Math.round(Math.min(100, Math.max(0, Number(value) || 0)));
        if (S.silent) { S.silent.volume = level; break; }
        // 3.3.0 (join review): a volume change during a fade becomes the fade's base, so the fade keeps going from it and
        // its end doesn't put the old volume back (the snapshot reports the base while a fade runs).
        if (S.gainBase != null) S.gainBase = level;
        player?.setVolume?.(level);
        if (level > 0) player?.unMute?.();
        break;
      }
      case "shuffle": shuffleTo(!!value); break;
      case "repeat": repeatTo(value); break;
      case "silent": silence(!!value); break;
      case "stop": skipFadeEnd("stopped"); S.held = true; S.stopped = true; S.want = null; S.wantItem = null; S.tail = []; player?.pauseVideo?.(); break;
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
    if (change.action === "remove" && S.arranged) setTimeout(() => void radioCheck(S.token), 300);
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
    if (state === 0) onEnded(); // 4.0.0 (tour 13): the player's own word that the song ended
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
    else if (S.arranged) void radioCheck(S.token);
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
      element.addEventListener("volumechange", () => { if (!S.gaining && S.gainBase != null) holdGain(); }); // 3.3.0 (P5)
      element.addEventListener("ended", () => { S.ended = { id: playingId(), at: now() }; onEnded(); }); // 4.0.0 (tour 13)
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
    holdGain(); // 3.3.0 (P5): a new song's element starts at the player's own volume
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
      if (name === "goto") return goto(value); // 4.0.0 (tour 12)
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
        radio: S.radioLast ?? null, step: S.step,
      };
    },
  };
  install();
  return true;
})()
