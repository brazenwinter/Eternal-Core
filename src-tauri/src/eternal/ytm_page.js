// Core 2.0.0 (review "Music"): what Core asks of its own signed-in YouTube Music page (eternal/ytm_page.rs).
//
// Everything here runs inside music.youtube.com, in the hidden "ytmusic-core" window that shares the YouTube Music
// profile. Requests go through the page's own client (ytmusic-app's networkManager, the one YouTube Music's own
// buttons use), so the sign-in never leaves the page: nothing here reads, copies or returns a cookie, a token or
// any account detail. Answers are trimmed to what Core shows: titles, artwork, ids, lengths.
// Defined once per page load as window.__coreYtm; Rust calls window.__coreYtm.call(name, args).
(() => {
  if (location.origin !== "https://music.youtube.com") return null;
  if (window.__coreYtm?.v === 3) return true;

  const ID = /^[0-9A-Za-z_-]{11}$/;
  const text = (value) => value?.runs?.map((run) => run.text ?? "").join("") ?? value?.simpleText ?? "";
  const signedIn = () => window.ytcfg?.get?.("LOGGED_IN") === true;
  const app = () => document.querySelector("ytmusic-app");
  const clip = (value, size = 240) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, size);

  async function api(path, body) {
    const net = app()?.networkManager;
    const sep = path.includes("?") ? "&" : "?";
    if (typeof net?.fetch === "function") return await net.fetch(path + sep + "prettyPrint=false", body);
    // Before the app has mounted: the page's own address, with the page's own context (public answers).
    const context = window.ytcfg?.get?.("INNERTUBE_CONTEXT");
    if (!context) throw new Error("not-ready");
    const response = await fetch("/youtubei/v1" + path + sep + "prettyPrint=false", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json",
        "X-Youtube-Client-Name": String(window.ytcfg.get("INNERTUBE_CONTEXT_CLIENT_NAME") ?? 67),
        "X-Youtube-Client-Version": String(window.ytcfg.get("INNERTUBE_CLIENT_VERSION") ?? "") },
      body: JSON.stringify({ context, ...body }),
    });
    if (!response.ok) throw new Error("http-" + response.status);
    return await response.json();
  }

  /** The sharpest picture of a thumbnail list, asked bigger from Google's image server where it can resize. */
  function art(list) {
    const items = (Array.isArray(list) ? list : []).filter((item) => typeof item?.url === "string" && item.url.startsWith("https://"));
    if (!items.length) return null;
    const best = items.reduce((a, b) => ((b.width ?? 0) * (b.height ?? 0) >= (a.width ?? 0) * (a.height ?? 0) ? b : a));
    let url = best.url;
    if (/googleusercontent\.com|ggpht\.com/.test(url)) url = url.replace(/=w\d+-h\d+(-[a-z0-9-]+)?/i, "=w544-h544-l90-rj").replace(/=s\d+/, "=s544");
    return url.slice(0, 800);
  }
  const thumbs = (renderer) => renderer?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails
    ?? renderer?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails
    ?? renderer?.thumbnail?.thumbnails ?? renderer?.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails;
  const seconds = (value) => {
    const parts = String(value ?? "").split(":").map(Number);
    if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
    return parts.reduce((sum, n) => sum * 60 + n, 0);
  };
  /** "1 hr 2 min", "58 min", "45 sec" → seconds (podcast lengths). */
  const spoken = (value) => {
    const textValue = String(value ?? "");
    if (/^\d+(:\d+)+$/.test(textValue.trim())) return seconds(textValue);
    const hours = /(\d+)\s*(h|hr|hour)/i.exec(textValue)?.[1] ?? 0;
    const minutes = /(\d+)\s*(m|min)/i.exec(textValue)?.[1] ?? 0;
    const secs = /(\d+)\s*(s|sec)/i.exec(textValue)?.[1] ?? 0;
    return Number(hours) * 3600 + Number(minutes) * 60 + Number(secs);
  };
  const videoType = (endpoint) => endpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType ?? "";
  const pageType = (browse) => browse?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ?? "";

  /** Every object under `node` that has key `name` (depth-limited). */
  function collect(node, name, found = [], depth = 0) {
    if (!node || depth > 40 || found.length > 400) return found;
    if (Array.isArray(node)) { for (const child of node) collect(child, name, found, depth + 1); return found; }
    if (typeof node !== "object") return found;
    for (const [key, value] of Object.entries(node)) {
      if (key === name && value && typeof value === "object") found.push(value);
      else collect(value, name, found, depth + 1);
    }
    return found;
  }

  // ---- The player answer (the signed-in fast path) ----
  async function player({ id }) {
    if (!ID.test(id ?? "")) return { status: "ERROR", reason: "bad id", formats: [] };
    const answer = await api("/player", { videoId: id, racyCheckOk: true, contentCheckOk: true });
    const playability = answer?.playabilityStatus ?? {};
    const formats = [...(answer?.streamingData?.adaptiveFormats ?? []), ...(answer?.streamingData?.formats ?? [])]
      .filter((format) => typeof format?.url === "string" && format.url.startsWith("https://") && /^audio\//.test(format.mimeType ?? "")
        && !format.drmFamilies && !format.drmTrackType && !format.signatureCipher && !format.cipher)
      .map((format) => ({ url: format.url, mime: String(format.mimeType).split(";")[0], bitrate: Number(format.averageBitrate ?? format.bitrate ?? 0),
        ms: Number(format.approxDurationMs ?? 0) }))
      .slice(0, 12);
    const details = answer?.videoDetails ?? {};
    return {
      status: String(playability.status ?? ""),
      reason: clip(playability.reason ?? text(playability.errorScreen?.playerErrorMessageRenderer?.reason), 240),
      title: clip(details.title), author: clip(details.author), seconds: Number(details.lengthSeconds ?? 0),
      expires: Number(answer?.streamingData?.expiresInSeconds ?? 0), formats,
    };
  }

  // ---- Up next (radio continuation) ----
  function panel(answer) {
    const tabs = answer?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs ?? [];
    const list = tabs[0]?.tabRenderer?.content?.musicQueueRenderer?.content?.playlistPanelRenderer;
    const rows = (list?.contents ?? []).map((row) => row.playlistPanelVideoRenderer ?? row.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer)
      .filter(Boolean);
    const tracks = rows.map((video) => {
      const byline = (video.longBylineText?.runs ?? []).map((run) => run.text ?? "").join("");
      return { id: video.videoId, title: clip(text(video.title)), artist: clip(byline.split(" • ")[0]) || null, art: art(video.thumbnail?.thumbnails),
        seconds: seconds(text(video.lengthText)), episode: videoType(video.navigationEndpoint) === "MUSIC_VIDEO_TYPE_PODCAST_EPISODE" };
    }).filter((track) => ID.test(track.id ?? "") && track.title);
    return { playlistId: clip(list?.playlistId ?? "", 150), tracks: tracks.slice(0, 60) };
  }
  async function next({ videoId, playlistId }) {
    const body = { isAudioOnly: true, enablePersistentPlaylistPanel: true, tunerSettingValue: "AUTOMIX_SETTING_NORMAL" };
    if (ID.test(videoId ?? "")) body.videoId = videoId;
    if (playlistId) body.playlistId = String(playlistId).replace(/^VL/, "");
    return panel(await api("/next", body));
  }

  // ---- Speed dial ----
  const isMix = (list) => list.startsWith("RD") && !list.startsWith("RDCLAK");
  function tile(renderer) {
    const title = clip(text(renderer?.title));
    if (!title) return null;
    const subtitle = clip(text(renderer?.subtitle)) || null;
    const nav = renderer.navigationEndpoint ?? {};
    const play = renderer.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint ?? {};
    const picture = art(thumbs(renderer));
    const watch = nav.watchEndpoint ?? nav.watchPlaylistEndpoint;
    if (watch) {
      const video = watch.videoId ?? "", list = watch.playlistId ?? "";
      if (ID.test(video) && videoType(nav) === "MUSIC_VIDEO_TYPE_PODCAST_EPISODE") return { kind: "episode", id: video, title, subtitle, art: picture, path: "/watch?v=" + video };
      if (list && (!video || (isMix(list) && list !== "RDAMVM" + video))) return { kind: "station", id: list, title, subtitle, art: picture, path: "/playlist?list=" + encodeURIComponent(list), videoId: ID.test(video) ? video : null, playlistId: list };
      if (ID.test(video)) return { kind: "track", id: video, title, subtitle, art: picture, path: "/watch?v=" + video };
      return null;
    }
    const browse = nav.browseEndpoint;
    const id = String(browse?.browseId ?? "");
    if (!id) return null;
    const type = pageType(browse);
    const playVideo = play.watchEndpoint?.videoId ?? null;
    const playList = play.watchEndpoint?.playlistId ?? play.watchPlaylistEndpoint?.playlistId ?? null;
    if (type === "MUSIC_PAGE_TYPE_ALBUM" || type === "MUSIC_PAGE_TYPE_AUDIOBOOK" || id.startsWith("MPRE")) return { kind: "album", id, title, subtitle, art: picture, path: "/browse/" + id };
    if (type === "MUSIC_PAGE_TYPE_ARTIST" || type === "MUSIC_PAGE_TYPE_USER_CHANNEL" || type === "MUSIC_PAGE_TYPE_LIBRARY_ARTIST" || id.startsWith("UC") || id.startsWith("MPLA")) {
      const channel = id.startsWith("MPLA") ? id.slice(4) : id;
      return { kind: "artist", id: channel, title, subtitle, art: picture, path: "/browse/" + channel, videoId: playVideo, playlistId: playList };
    }
    if (type === "MUSIC_PAGE_TYPE_PODCAST_SHOW_DETAIL_PAGE" || id.startsWith("MPSP")) return { kind: "podcast", id, title, subtitle, art: picture, path: "/browse/" + id };
    if (type === "MUSIC_PAGE_TYPE_PLAYLIST" || id.startsWith("VL")) {
      const list = id.replace(/^VL/, "");
      return isMix(list) ? { kind: "station", id: list, title, subtitle, art: picture, path: "/playlist?list=" + encodeURIComponent(list), videoId: playVideo, playlistId: playList ?? list }
        : { kind: "playlist", id: list, title, subtitle, art: picture, path: "/playlist?list=" + encodeURIComponent(list) };
    }
    return null;
  }
  function menuIcons(renderer) {
    return (renderer?.menu?.menuRenderer?.items ?? []).map((item) => {
      const entry = item.toggleMenuServiceItemRenderer ?? item.menuServiceItemRenderer;
      return entry?.defaultIcon?.iconType ?? entry?.icon?.iconType;
    }).filter((icon) => typeof icon === "string");
  }
  function shelf(row) {
    if (row?.musicCarouselShelfRenderer) {
      const body = row.musicCarouselShelfRenderer;
      const header = body.header?.musicCarouselShelfBasicHeaderRenderer;
      return { grid: false, perColumn: Number(body.numItemsPerColumn ?? 1) || 1, entries: body.contents ?? [], title: text(header?.title), headerArt: !!art(thumbs(header)) };
    }
    if (row?.gridRenderer) {
      const body = row.gridRenderer;
      return { grid: true, perColumn: 0, entries: body.items ?? [], title: text(body.header?.gridHeaderRenderer?.title), headerArt: false };
    }
    return null;
  }
  /** Why a shelf is Speed dial (Awesome Mix's rules): laid out as Speed dial, and its tiles carry the pin entry,
   *  or it's named Speed dial with a picture in its header. Never Listen again or Quick picks. */
  function dialScore(row) {
    const body = shelf(row);
    if (!body) return 0;
    const tiles = body.entries.map((entry) => entry?.musicTwoRowItemRenderer).filter(Boolean);
    if (tiles.length < 2 || tiles.length * 5 < body.entries.length * 4) return 0;
    if (!body.grid && body.perColumn < 3) return 0;
    const name = body.title.trim().toLowerCase();
    if (name === "listen again" || name === "quick picks") return 0;
    const pins = tiles.filter((renderer) => menuIcons(renderer).some((icon) => icon === "KEEP" || icon === "KEEP_OFF")).length * 2 >= tiles.length;
    const titled = name === "speed dial";
    if (!pins && !(titled && body.headerArt)) return 0;
    return (pins ? 2 : 0) + (titled ? 1 : 0) + (body.headerArt ? 1 : 0);
  }
  function dialFrom(rows) {
    let best = null, score = 0;
    for (const row of rows) { const value = dialScore(row); if (value > score) { best = row; score = value; } }
    if (!best) return [];
    const seen = new Set();
    return shelf(best).entries.map((entry) => tile(entry?.musicTwoRowItemRenderer)).filter((item) => {
      if (!item || seen.has(item.kind + ":" + item.id)) return false;
      seen.add(item.kind + ":" + item.id);
      return true;
    }).slice(0, 27);
  }
  const homeRows = (answer) => (answer?.contents?.singleColumnBrowseResultsRenderer?.tabs ?? [])
    .flatMap((tab) => tab?.tabRenderer?.content?.sectionListRenderer?.contents ?? []);

  async function historyDial() {
    const answer = await api("/browse", { browseId: "FEmusic_history" });
    const items = [], seen = new Set();
    for (const row of collect(answer, "musicResponsiveListItemRenderer")) {
      const columns = (row.flexColumns ?? []).map((column) => column?.musicResponsiveListItemFlexColumnRenderer?.text);
      const title = clip(text(columns[0]));
      const video = row.playlistItemData?.videoId ?? row.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
      const byline = clip(text(columns[1])) || null;
      const albumRun = [...(columns[2]?.runs ?? []), ...(columns[1]?.runs ?? [])].find((run) => String(run?.navigationEndpoint?.browseEndpoint?.browseId ?? "").startsWith("MPRE"));
      const picture = art(thumbs(row));
      let item = null;
      if (albumRun) item = { kind: "album", id: albumRun.navigationEndpoint.browseEndpoint.browseId, title: clip(albumRun.text), subtitle: byline, art: picture, path: "/browse/" + albumRun.navigationEndpoint.browseEndpoint.browseId };
      else if (ID.test(video ?? "") && title) item = { kind: "track", id: video, title, subtitle: byline, art: picture, path: "/watch?v=" + video };
      if (!item || seen.has(item.kind + ":" + item.id)) continue;
      seen.add(item.kind + ":" + item.id);
      items.push(item);
      if (items.length >= 18) break;
    }
    return items;
  }

  async function speedDial() {
    if (!signedIn()) return { signedIn: false, source: "", items: [] };
    // What the page has drawn already, then the home feed as the page asks for it, then as the phone app asks.
    const drawn = [...document.querySelectorAll("ytmusic-carousel-shelf-renderer")].map((element) => element.data && { musicCarouselShelfRenderer: element.data }).filter(Boolean);
    let items = dialFrom(drawn);
    if (!items.length) { try { items = dialFrom(homeRows(await api("/browse", { browseId: "FEmusic_home" }))); } catch { /* next way */ } }
    if (!items.length) {
      try {
        const context = window.ytcfg?.get?.("INNERTUBE_CONTEXT");
        if (context?.client) {
          const mobile = { ...context, client: { ...context.client, clientName: "ANDROID_MUSIC", clientVersion: "7.27.52", platform: "MOBILE" } };
          items = dialFrom(collect(await api("/browse", { browseId: "FEmusic_home", context: mobile }), "musicCarouselShelfRenderer").map((body) => ({ musicCarouselShelfRenderer: body })));
        }
      } catch { /* history next */ }
    }
    if (items.length) return { signedIn: true, source: "speed_dial", items };
    try { items = await historyDial(); } catch { items = []; }
    return { signedIn: true, source: items.length ? "history" : "", items };
  }

  // ---- Podcasts ----
  function episode(renderer, flat) {
    if (!flat) {
      const video = renderer?.onTap?.watchEndpoint?.videoId;
      const title = clip(text(renderer?.title));
      if (!ID.test(video ?? "") || !title) return null;
      const progress = renderer.playbackProgress?.musicPlaybackProgressRenderer;
      const show = renderer.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId ?? null;
      return { id: video, title, date: clip(text(renderer.subtitle), 80) || null, seconds: spoken(text(progress?.durationText)),
        played: Number(progress?.playbackProgressPercentage ?? 0), summary: clip(text(renderer.description), 400) || null,
        art: art(thumbs(renderer)), show: null, showId: show };
    }
    const columns = (renderer.flexColumns ?? []).map((column) => column?.musicResponsiveListItemFlexColumnRenderer?.text);
    const video = renderer.playlistItemData?.videoId;
    const title = clip(text(columns[0]));
    if (!ID.test(video ?? "") || !title) return null;
    const showRun = columns[1]?.runs?.find((run) => run?.navigationEndpoint?.browseEndpoint);
    return { id: video, title, date: clip(text(columns[2]), 80) || null, seconds: 0, played: 0, summary: null, art: art(thumbs(renderer)),
      show: clip(showRun?.text ?? text(columns[1])) || null, showId: showRun?.navigationEndpoint?.browseEndpoint?.browseId ?? null };
  }
  function episodesIn(answer) {
    const list = [], seen = new Set();
    for (const renderer of collect(answer, "musicMultiRowListItemRenderer")) { const item = episode(renderer, false); if (item && !seen.has(item.id)) { seen.add(item.id); list.push(item); } }
    for (const renderer of collect(answer, "musicResponsiveListItemRenderer")) { const item = episode(renderer, true); if (item && !seen.has(item.id)) { seen.add(item.id); list.push(item); } }
    return list.slice(0, 100);
  }
  async function podcasts() {
    if (!signedIn()) return { signedIn: false, shows: [], later: [], fresh: [] };
    const read = async (browseId) => { try { return await api("/browse", { browseId }); } catch { return null; } };
    const [library, later, fresh] = await Promise.all([read("FEmusic_library_non_music_audio_list"), read("VLSE"), read("VLRDPN")]);
    const shows = [], seen = new Set();
    for (const renderer of collect(library, "musicTwoRowItemRenderer")) {
      const item = tile(renderer);
      const id = renderer?.navigationEndpoint?.browseEndpoint?.browseId ?? "";
      if (!item || !id.startsWith("MPSP") || seen.has(id)) continue; // the New episodes list (VLRDPN) has its own row
      seen.add(id);
      shows.push({ id, title: item.title, author: item.subtitle, art: item.art });
    }
    return { signedIn: true, shows: shows.slice(0, 60), later: episodesIn(later), fresh: episodesIn(fresh) };
  }
  async function show({ id }) {
    if (!/^MPSP[0-9A-Za-z_-]{1,150}$/.test(id ?? "")) return null;
    const answer = await api("/browse", { browseId: id });
    const header = collect(answer, "musicResponsiveHeaderRenderer")[0] ?? collect(answer, "musicDetailHeaderRenderer")[0];
    const description = collect(header, "musicDescriptionShelfRenderer")[0];
    return { id, title: clip(text(header?.title)), author: clip(text(header?.straplineTextOne) || text(header?.subtitle)) || null,
      description: clip(text(description?.description) || text(header?.description), 1200) || null, art: art(thumbs(header)),
      episodes: episodesIn(answer) };
  }

  // ---- Uploads play in this page ----
  // The page's own player plays the upload (it resolves it with its own sign-in); Core drives it and reads where it
  // is. While nothing is wanted, anything the page starts by itself is paused and silent.
  const state = { want: null, ended: false, error: null };
  const movie = () => document.querySelector("#movie_player");
  const video = () => document.querySelector("video");
  function guard() {
    const element = video();
    if (!element || element.__coreGuard) return;
    element.__coreGuard = true;
    element.addEventListener("play", () => {
      const playing = movie()?.getVideoData?.()?.video_id;
      if (!state.want || (playing && playing !== state.want)) { element.muted = true; element.pause(); }
    });
    element.addEventListener("ended", () => { if (state.want) { state.ended = true; element.pause(); } });
    element.addEventListener("error", () => { if (state.want) state.error = "media"; });
  }
  function pageLoad({ id, start, volume }) {
    const player = movie();
    if (!ID.test(id ?? "") || typeof player?.loadVideoById !== "function") return false;
    guard();
    state.want = id; state.ended = false; state.error = null;
    player.loadVideoById({ videoId: id, startSeconds: Math.max(0, Number(start) || 0) });
    player.setVolume?.(Math.round(Math.min(1, Math.max(0, Number(volume) || 0)) * 100));
    const element = video();
    if (element) element.muted = false;
    player.unMute?.();
    player.playVideo?.();
    return true;
  }
  function pageState() {
    guard();
    const player = movie();
    const element = video();
    const data = player?.getVideoData?.() ?? {};
    return { want: state.want, id: data.video_id ?? null, state: Number(player?.getPlayerState?.() ?? -2), time: Number(player?.getCurrentTime?.() ?? element?.currentTime ?? 0),
      duration: Number(player?.getDuration?.() ?? element?.duration ?? 0) || 0, ended: state.ended, error: state.error,
      paused: element ? element.paused : true, title: clip(data.title), author: clip(data.author) };
  }
  function pageControl({ action, value }) {
    const player = movie();
    const element = video();
    if (!player) return false;
    if (action === "play") { if (element) element.muted = false; player.playVideo?.(); }
    else if (action === "pause") player.pauseVideo?.();
    else if (action === "seek") player.seekTo?.(Math.max(0, Number(value) || 0), true);
    else if (action === "volume") player.setVolume?.(Math.round(Math.min(1, Math.max(0, Number(value) || 0)) * 100));
    else if (action === "stop") { state.want = null; state.ended = false; player.pauseVideo?.(); if (element) element.muted = true; }
    return true;
  }

  const calls = { player, next, speedDial, podcasts, show, pageLoad, pageState, pageControl, ready: () => ({ ready: !!app() && !!window.ytcfg, signedIn: signedIn() }) };
  window.__coreYtm = {
    v: 3,
    jobs: {},
    call(name, args) { const run = calls[name]; if (!run) throw new Error("unknown"); return run(args ?? {}); },
    start(job, name, args) {
      this.jobs[job] = { done: false };
      Promise.resolve().then(() => this.call(name, args)).then(
        (value) => { this.jobs[job] = { done: true, value: value ?? null }; },
        (error) => { this.jobs[job] = { done: true, error: String(error?.message ?? error).slice(0, 200) }; });
      return true;
    },
    take(job) {
      const entry = this.jobs[job];
      if (!entry?.done) return null;
      delete this.jobs[job];
      return entry;
    },
  };
  return true;
})()
