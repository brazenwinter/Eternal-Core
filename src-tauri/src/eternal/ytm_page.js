// Core 2.0.0 (review "Music"): what Core asks of its own signed-in YouTube Music page (eternal/ytm_page.rs).
//
// Everything here runs inside music.youtube.com, in the hidden "ytmusic-core" window that shares the YouTube Music
// profile. Requests go through the page's own client (ytmusic-app's networkManager, the one YouTube Music's own
// buttons use), so the sign-in never leaves the page: nothing here reads, copies or returns a cookie, a token or
// any account detail. Answers are trimmed to what Core shows: titles, artwork, ids, lengths.
// Defined once per page load as window.__coreYtm; Rust calls window.__coreYtm.call(name, args).
//
// Core 2.1.0 (2.0.0 tour, "Speed dial shows nothing, podcasts don't show"): the client is called the way YouTube
// Music's own code calls it (a bare endpoint such as "/browse"), after waiting for it to exist; there is no longer a
// signed-out fallback that quietly answered with empty lists, and a failed request is an error Core logs and shows.
(() => {
  if (location.origin !== "https://music.youtube.com") return null;
  if (window.__coreYtm?.v === 8) return true;

  const ID = /^[0-9A-Za-z_-]{11}$/;
  const text = (value) => value?.runs?.map((run) => run.text ?? "").join("") ?? value?.simpleText ?? "";
  const signedIn = () => window.ytcfg?.get?.("LOGGED_IN") === true;
  const app = () => document.querySelector("ytmusic-app");
  const clip = (value, size = 240) => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, size);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const UPLOAD = "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK";

  /** The page's own client, once YouTube Music has mounted it (10 s at most). */
  async function client() {
    for (let waited = 0; waited < 10_000; waited += 200) {
      const net = app()?.networkManager;
      if (typeof net?.fetch === "function") return net;
      await sleep(200);
    }
    throw new Error("YouTube Music's page client isn't ready");
  }
  /** One request through the page's client: the endpoint alone ("/browse"), as YouTube Music's own code asks;
   *  2.0.0's form with a query is tried once more before the error goes back to Core. */
  async function api(path, body) {
    const net = await client();
    try { return await net.fetch(path, body); }
    catch (first) {
      try { return await net.fetch(path + "?prettyPrint=false", body); }
      catch { throw new Error(clip(String(first?.message ?? first ?? "request failed"), 160) || "request failed"); }
    }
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
      if (ID.test(video)) return { kind: "track", id: video, title, subtitle, art: picture, path: "/watch?v=" + video, upload: videoType(nav) === UPLOAD || undefined };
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

  // Core 3.4.0 (the dated log): the history page's sections ("Today", "Yesterday", …) with each song's video id, title and
  // artist line, for the day's copy into Core's log. Days only: YouTube gives no times here.
  async function historyDays() {
    if (!signedIn()) return { signedIn: false, days: [] };
    const answer = await api("/browse", { browseId: "FEmusic_history" });
    const days = [];
    for (const shelf of collect(answer, "musicShelfRenderer")) {
      const title = clip(text(shelf.title));
      const items = [];
      for (const entry of shelf.contents ?? []) {
        const row = entry?.musicResponsiveListItemRenderer;
        if (!row) continue;
        const columns = (row.flexColumns ?? []).map((column) => column?.musicResponsiveListItemFlexColumnRenderer?.text);
        const video = row.playlistItemData?.videoId ?? row.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
        const name = clip(text(columns[0]));
        if (ID.test(video ?? "") && name) items.push({ id: video, title: name, byline: clip(text(columns[1])) || null });
        if (items.length >= 400) break;
      }
      if (title) days.push({ title, items });
      if (days.length >= 8) break;
    }
    return { signedIn: true, days };
  }

  async function speedDial() {
    if (!signedIn()) return { signedIn: false, source: "", items: [] };
    // What the page has drawn already, then the home feed as the page asks for it, then as the phone app asks,
    // then your listening history. 2.1.0: a failure is kept, and when every way failed it is the answer.
    let failure = null;
    const tryWay = async (way) => { try { return await way(); } catch (error) { failure ??= error; return []; } };
    const drawn = [...document.querySelectorAll("ytmusic-carousel-shelf-renderer")].map((element) => element.data && { musicCarouselShelfRenderer: element.data }).filter(Boolean);
    let items = dialFrom(drawn);
    if (!items.length) items = await tryWay(async () => dialFrom(homeRows(await api("/browse", { browseId: "FEmusic_home" }))));
    if (!items.length) {
      items = await tryWay(async () => {
        const context = window.ytcfg?.get?.("INNERTUBE_CONTEXT");
        if (!context?.client) return [];
        const mobile = { ...context, client: { ...context.client, clientName: "ANDROID_MUSIC", clientVersion: "7.27.52", platform: "MOBILE" } };
        return dialFrom(collect(await api("/browse", { browseId: "FEmusic_home", context: mobile }), "musicCarouselShelfRenderer").map((body) => ({ musicCarouselShelfRenderer: body })));
      });
    }
    if (items.length) return { signedIn: true, source: "speed_dial", items };
    items = await tryWay(historyDial);
    if (!items.length && failure) throw failure;
    return { signedIn: true, source: items.length ? "history" : "", items };
  }

  // ---- Home, as YouTube Music lays it out (2.1.0): its mood chips and its shelves ----
  /** A row of a list shelf (Quick picks, history, an upload list). */
  function listItem(row) {
    const columns = (row?.flexColumns ?? []).map((column) => column?.musicResponsiveListItemFlexColumnRenderer?.text);
    const title = clip(text(columns[0]));
    if (!title) return null;
    const play = row.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint;
    const video = row.playlistItemData?.videoId ?? play?.watchEndpoint?.videoId;
    const subtitle = clip(text(columns[1])) || null;
    const picture = art(thumbs(row));
    const type = videoType(play) || videoType(columns[0]?.runs?.[0]?.navigationEndpoint);
    if (ID.test(video ?? "")) {
      if (type === "MUSIC_VIDEO_TYPE_PODCAST_EPISODE") return { kind: "episode", id: video, title, subtitle, art: picture, path: "/watch?v=" + video };
      return { kind: "track", id: video, title, subtitle, art: picture, path: "/watch?v=" + video, seconds: seconds(text(row.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text)) || undefined,
        upload: type === UPLOAD || undefined };
    }
    return tile({ title: columns[0], subtitle: columns[1], navigationEndpoint: row.navigationEndpoint, thumbnailRenderer: row.thumbnail, thumbnailOverlay: row.overlay });
  }
  function shelfOut(row) {
    const body = shelf(row);
    if (!body) return null;
    const seen = new Set();
    const items = body.entries.map((entry) => entry?.musicTwoRowItemRenderer ? tile(entry.musicTwoRowItemRenderer)
      : entry?.musicResponsiveListItemRenderer ? listItem(entry.musicResponsiveListItemRenderer) : null)
      .filter((item) => item && !seen.has(item.kind + ":" + item.id) && !!seen.add(item.kind + ":" + item.id)).slice(0, 30);
    if (!items.length) return null;
    const header = row.musicCarouselShelfRenderer?.header?.musicCarouselShelfBasicHeaderRenderer;
    const layout = dialScore(row) ? "dial" : items.every((item) => item.kind === "track" || item.kind === "episode") && body.perColumn > 1 ? "list" : "tiles";
    return { title: clip(body.title, 80), strapline: clip(text(header?.strapline), 80) || null, layout, items };
  }
  async function home({ params }) {
    if (!signedIn()) return { signedIn: false, chips: [], shelves: [] };
    const first = await api("/browse", params ? { browseId: "FEmusic_home", params: String(params).slice(0, 400) } : { browseId: "FEmusic_home" });
    const list = (first?.contents?.singleColumnBrowseResultsRenderer?.tabs ?? [])[0]?.tabRenderer?.content?.sectionListRenderer;
    const chips = (list?.header?.chipCloudRenderer?.chips ?? []).map((chip) => chip?.chipCloudChipRenderer).filter(Boolean).map((chip) => ({
      title: clip(text(chip.text), 40), params: clip(chip.navigationEndpoint?.browseEndpoint?.params ?? "", 400) || null, selected: !!chip.isSelected,
    })).filter((chip) => chip.title).slice(0, 16);
    const rows = [...(list?.contents ?? [])];
    // Two more pages of shelves, the way the page loads them as you scroll (a failure here only ends the list).
    let token = list?.continuations?.[0]?.nextContinuationData?.continuation;
    for (let page = 0; token && page < 2; page++) {
      try {
        const more = await api("/browse", { continuation: token });
        const next = more?.continuationContents?.sectionListContinuation;
        rows.push(...(next?.contents ?? []));
        token = next?.continuations?.[0]?.nextContinuationData?.continuation;
      } catch { break; }
    }
    return { signedIn: true, chips, shelves: rows.map(shelfOut).filter(Boolean).slice(0, 14) };
  }

  // ---- Podcasts ----
  /** Where an episode carries on: the start time on YouTube Music's own play link, else its length times the share
   *  played; nothing near the start or the end (a finished episode starts again). */
  function resumeAt(endpoint, length, played) {
    const given = Number(endpoint?.watchEndpoint?.startTimeSeconds ?? 0);
    const at = given > 0 ? given : length > 0 && played > 0 && played < 100 ? Math.floor(length * played / 100) : 0;
    if (at < 10 || (length > 0 && at > length - 15)) return 0;
    return at;
  }
  /** A video podcast's episode: YouTube Music shows it with a wide (video) picture, an audio show with a square one. */
  function wide(list) {
    const best = (Array.isArray(list) ? list : []).reduce((a, b) => ((b?.width ?? 0) * (b?.height ?? 0) >= (a?.width ?? 0) * (a?.height ?? 0) ? b : a), null);
    return !!best && Number(best.width) > Number(best.height) * 1.3;
  }
  function episode(renderer, flat) {
    if (!flat) {
      const video = renderer?.onTap?.watchEndpoint?.videoId;
      const title = clip(text(renderer?.title));
      if (!ID.test(video ?? "") || !title) return null;
      const progress = renderer.playbackProgress?.musicPlaybackProgressRenderer;
      const show = renderer.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId ?? null;
      const length = spoken(text(progress?.durationText)), played = Number(progress?.playbackProgressPercentage ?? 0);
      // 2.3.0: where you stopped (YouTube Music's own resume point, else worked out from the played bar).
      return { id: video, title, date: clip(text(renderer.subtitle), 80) || null, seconds: length,
        played, summary: clip(text(renderer.description), 400) || null,
        art: art(thumbs(renderer)), show: null, showId: show, start: resumeAt(renderer.onTap, length, played), video: wide(thumbs(renderer)) };
    }
    const columns = (renderer.flexColumns ?? []).map((column) => column?.musicResponsiveListItemFlexColumnRenderer?.text);
    const video = renderer.playlistItemData?.videoId;
    const title = clip(text(columns[0]));
    if (!ID.test(video ?? "") || !title) return null;
    const showRun = columns[1]?.runs?.find((run) => run?.navigationEndpoint?.browseEndpoint);
    const play = renderer.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint;
    return { id: video, title, date: clip(text(columns[2]), 80) || null, seconds: 0, played: 0, summary: null, art: art(thumbs(renderer)),
      show: clip(showRun?.text ?? text(columns[1])) || null, showId: showRun?.navigationEndpoint?.browseEndpoint?.browseId ?? null,
      start: resumeAt(play, 0, 0), video: wide(thumbs(renderer)) };
  }
  function episodesIn(answer) {
    const list = [], seen = new Set();
    for (const renderer of collect(answer, "musicMultiRowListItemRenderer")) { const item = episode(renderer, false); if (item && !seen.has(item.id)) { seen.add(item.id); list.push(item); } }
    for (const renderer of collect(answer, "musicResponsiveListItemRenderer")) { const item = episode(renderer, true); if (item && !seen.has(item.id)) { seen.add(item.id); list.push(item); } }
    return list.slice(0, 100);
  }
  async function podcasts() {
    if (!signedIn()) return { signedIn: false, shows: [], later: [], fresh: [] };
    let failure = null;
    const read = async (browseId) => { try { return await api("/browse", { browseId }); } catch (error) { failure ??= error; return null; } };
    const [library, later, fresh] = await Promise.all([read("FEmusic_library_non_music_audio_list"), read("VLSE"), read("VLRDPN")]);
    if (!library && !later && !fresh && failure) throw failure;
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

  // ---- The song playing: Lyrics, thumbs and Save (2.1.0, the Player's extended view) ----
  function watchTabs(answer) {
    return answer?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs ?? [];
  }
  /** What the Player's big card shows for a song: whether you liked it, whether it is in your library, and where
   *  its lyrics are. The like and library tokens stay in this page (kept by video id); Core only gets yes or no. */
  const saveTokens = {};
  async function info({ id }) {
    if (!ID.test(id ?? "")) return null;
    const answer = await api("/next", { videoId: id, isAudioOnly: true });
    const lyrics = watchTabs(answer).map((tab) => tab?.tabRenderer?.endpoint?.browseEndpoint?.browseId).find((value) => String(value ?? "").startsWith("MPLY")) ?? null;
    const like = collect(answer?.playerOverlays, "likeButtonRenderer")[0]?.likeStatus ?? "INDIFFERENT";
    const current = collect(answer, "playlistPanelVideoRenderer").find((row) => row.videoId === id) ?? null;
    let saved = null;
    for (const item of current?.menu?.menuRenderer?.items ?? []) {
      const toggle = item.toggleMenuServiceItemRenderer;
      const icon = toggle?.defaultIcon?.iconType;
      if (icon !== "LIBRARY_ADD" && icon !== "LIBRARY_SAVED" && icon !== "LIBRARY_REMOVE") continue;
      const add = toggle.defaultServiceEndpoint?.feedbackEndpoint?.feedbackToken;
      const undo = toggle.toggledServiceEndpoint?.feedbackEndpoint?.feedbackToken;
      saved = icon !== "LIBRARY_ADD";
      if (add || undo) saveTokens[id] = { add: icon === "LIBRARY_ADD" ? add : undo, remove: icon === "LIBRARY_ADD" ? undo : add };
    }
    return { id, liked: like === "LIKE", disliked: like === "DISLIKE", saved, canSave: !!saveTokens[id], lyrics };
  }
  async function lyrics({ browseId }) {
    if (!/^MPLY[0-9A-Za-z_-]{1,150}$/.test(browseId ?? "")) return null;
    const answer = await api("/browse", { browseId });
    const shelfBody = collect(answer, "musicDescriptionShelfRenderer")[0];
    const body = text(shelfBody?.description);
    if (!body) return { lines: [], source: null };
    return { lines: body.split(/\r?\n/).map((line) => clip(line, 200)).slice(0, 400), source: clip(text(shelfBody?.footer), 120) || null };
  }
  /** Thumbs up, thumbs down or neither, for the song playing (what YouTube Music's own thumbs do). */
  async function rate({ id, rating }) {
    if (!ID.test(id ?? "")) return false;
    const endpoint = rating === "like" ? "/like/like" : rating === "dislike" ? "/like/dislike" : "/like/removelike";
    await api(endpoint, { target: { videoId: id } });
    return true;
  }
  /** Adds the song to your library or takes it out, with the page's own token for it (read by `info`). */
  async function save({ id, saved }) {
    const tokens = saveTokens[id];
    const token = saved ? tokens?.add : tokens?.remove;
    if (!token) return false;
    await api("/feedback", { feedbackTokens: [token] });
    return true;
  }

  // ---- 3.1.0 (U2, "Player options needs more options"): Add to playlist and Credits ----
  /** Your playlists you can add the song to, as YouTube Music's own Save to playlist dialog lists them (title, id, and
   *  whether the song is in it already). Reads only. */
  async function playlists({ id }) {
    if (!ID.test(id ?? "")) return null;
    if (!signedIn()) return { signedIn: false, lists: [] };
    const answer = await api("/playlist/get_add_to_playlist", { videoIds: [id] });
    const lists = collect(answer, "playlistAddToOptionRenderer").map((option) => ({
      id: clip(option.playlistId ?? "", 150), title: clip(text(option.title), 120),
      has: option.containsSelectedVideos === "ALL" || option.containsSelectedVideos === true,
    })).filter((list) => /^[0-9A-Za-z_-]{2,150}$/.test(list.id) && list.title);
    return { signedIn: true, lists: lists.slice(0, 200) };
  }
  /** Adds the song to one of your playlists (YouTube Music's own add; it never takes anything out). */
  async function addToPlaylist({ id, playlistId }) {
    if (!ID.test(id ?? "") || !/^[0-9A-Za-z_-]{2,150}$/.test(playlistId ?? "")) return false;
    const answer = await api("/browse/edit_playlist", { playlistId: String(playlistId).replace(/^VL/, ""),
      actions: [{ action: "ACTION_ADD_VIDEO", addedVideoId: id, dedupeOption: "DEDUPE_OPTION_SKIP" }] });
    return String(answer?.status ?? "").includes("SUCCEEDED") || !!answer?.playlistEditResults;
  }
  /** Core 4.0.0 (his 3.5.0 tour 14, "Keep a good queue"): saves Up next as a new private playlist in your YouTube Music,
   *  with YouTube Music's own create (the Save to playlist dialog's New playlist). Only on his press. Your uploads go in
   *  with the rest; if YouTube Music turns the list down with them in it, it is made once more without them and the
   *  answer says how many were left out. Never changes or removes anything already there. */
  async function savePlaylist({ title, videoIds, uploads }) {
    const name = clip(String(title ?? ""), 150);
    const ids = (Array.isArray(videoIds) ? videoIds : []).filter((id) => ID.test(id ?? "")).slice(0, 500);
    const mine = new Set((Array.isArray(uploads) ? uploads : []).filter((id) => ID.test(id ?? "")));
    if (!name || !ids.length) return { saved: false, count: 0, leftOut: 0, why: "nothing" };
    if (!signedIn()) return { saved: false, count: 0, leftOut: 0, why: "signed-out" };
    const create = async (list) => {
      const answer = await api("/playlist/create", { title: name, description: "", privacyStatus: "PRIVATE", videoIds: list });
      const id = String(answer?.playlistId ?? "");
      return /^[0-9A-Za-z_-]{2,150}$/.test(id) ? id : null;
    };
    let first = null;
    try { const id = await create(ids); if (id) return { saved: true, count: ids.length, leftOut: 0, playlistId: id }; }
    catch (error) { first = error; }
    const plain = ids.filter((id) => !mine.has(id));
    if (mine.size && plain.length && plain.length < ids.length) {
      const id = await create(plain);
      if (id) return { saved: true, count: plain.length, leftOut: ids.length - plain.length, playlistId: id };
    }
    if (first) throw first;
    return { saved: false, count: 0, leftOut: 0, why: "no-answer" };
  }
  /** The song's credits as YouTube Music shows them (performers, writers, producers, source), from its watch page's
   *  Credits tab (a browse id starting MPTC). Plain lines; null when YouTube Music has none for the song. */
  async function credits({ id }) {
    if (!ID.test(id ?? "")) return null;
    const watch = await api("/next", { videoId: id, isAudioOnly: true });
    const browseId = collect(watch, "browseEndpoint").map((endpoint) => endpoint?.browseId).find((value) => String(value ?? "").startsWith("MPTC")) ?? null;
    if (!browseId) return { lines: [] };
    const answer = await api("/browse", { browseId });
    const lines = [];
    for (const shelf of collect(answer, "musicDescriptionShelfRenderer")) {
      const body = text(shelf.description);
      if (body) lines.push(...body.split(/\r?\n/).map((line) => clip(line, 200)));
    }
    for (const row of collect(answer, "musicResponsiveListItemRenderer")) {
      const words = (row.flexColumns ?? []).map((column) => text(column?.musicResponsiveListItemFlexColumnRenderer?.text)).filter(Boolean);
      if (words.length) lines.push(clip(words.join(" · "), 200));
    }
    for (const header of collect(answer, "musicCarouselShelfBasicHeaderRenderer")) { const title = text(header.title); if (title) lines.push(clip(title, 120)); }
    return { lines: lines.filter((line, index) => line && lines.indexOf(line) === index).slice(0, 80) };
  }

  // ---- Explore (2.3.0, 2.2.0 tour "Explore buttons search instead of opening") ----
  // New releases, Charts, Moods and genres and one mood's own page, as YouTube Music lays them out: their shelves
  // (drawn like Home's) and, on Moods and genres, the moods themselves, each with the params that open its page.
  const EXPLORE = /^(FEmusic_new_releases|FEmusic_charts|FEmusic_moods_and_genres|FEmusic_moods_and_genres_category)$/;
  /** A mood button (Moods and genres): its name, the colour YouTube Music gives its stripe, and the page it opens. */
  function mood(button) {
    const title = clip(text(button?.buttonText), 60);
    const browse = button?.clickCommand?.browseEndpoint;
    const params = clip(browse?.params ?? "", 400);
    if (!title || browse?.browseId !== "FEmusic_moods_and_genres_category" || !params) return null;
    const stripe = Number(button?.solid?.leftStripeColor);
    const color = Number.isFinite(stripe) && stripe > 0 ? "#" + (stripe & 0xffffff).toString(16).padStart(6, "0") : null;
    return { title, params, color };
  }
  async function explore({ browseId, params }) {
    if (!EXPLORE.test(browseId ?? "")) return null;
    if (!signedIn()) return { signedIn: false, title: "", shelves: [], moods: [] };
    const body = { browseId };
    if (params) body.params = String(params).slice(0, 400);
    const answer = await api("/browse", body);
    const rows = homeRows(answer);
    let token = (answer?.contents?.singleColumnBrowseResultsRenderer?.tabs ?? [])[0]?.tabRenderer?.content?.sectionListRenderer
      ?.continuations?.[0]?.nextContinuationData?.continuation;
    for (let page = 0; token && page < 2; page++) {
      try {
        const more = await api("/browse", { continuation: token });
        const next = more?.continuationContents?.sectionListContinuation;
        rows.push(...(next?.contents ?? []));
        token = next?.continuations?.[0]?.nextContinuationData?.continuation;
      } catch { break; }
    }
    const moods = [];
    for (const row of rows) {
      const body = shelf(row);
      const buttons = (body?.entries ?? []).map((entry) => mood(entry?.musicNavigationButtonRenderer)).filter(Boolean);
      if (buttons.length) moods.push({ title: clip(body.title, 80), items: buttons.slice(0, 60) });
    }
    const header = answer?.header?.musicHeaderRenderer ?? answer?.header?.musicImmersiveHeaderRenderer ?? answer?.header?.musicVisualHeaderRenderer;
    return { signedIn: true, title: clip(text(header?.title), 80), shelves: rows.map(shelfOut).filter(Boolean).slice(0, 16), moods: moods.slice(0, 8) };
  }

  // ---- 2.4.0: the library, album, artist and playlist pages and search, as Core's one item shape ----
  // (src/eternal/music/ytmItem.ts RawItem: kind song/album/artist/playlist/station/episode/podcast, id, title, artist,
  // album, art, seconds, upload, browseId, albumId, artistId). Every page of a list is read, 25 rows at a time
  // (2.3.0 read only the first page of each list, so 1,000+ uploads showed as 25).
  const PRIVATE_RELEASE = /^FEmusic_library_privately_owned_release_detail/;
  const PRIVATE_ARTIST = /^FEmusic_library_privately_owned_artist_detail/;
  const LIBRARY = {
    uploads: "FEmusic_library_privately_owned_tracks", uploadAlbums: "FEmusic_library_privately_owned_releases",
    uploadArtists: "FEmusic_library_privately_owned_artists", songs: "FEmusic_liked_videos", albums: "FEmusic_liked_albums",
    artists: "FEmusic_library_corpus_track_artists", playlists: "FEmusic_liked_playlists",
  };
  /** Where a link in a row goes: an album or an artist (YouTube Music's own or your uploads'). */
  function linkOf(run) {
    const browse = run?.navigationEndpoint?.browseEndpoint;
    const id = String(browse?.browseId ?? "");
    if (!id) return null;
    const type = pageType(browse);
    if (type === "MUSIC_PAGE_TYPE_ALBUM" || id.startsWith("MPRE") || PRIVATE_RELEASE.test(id)) return { kind: "album", id };
    if (type === "MUSIC_PAGE_TYPE_ARTIST" || type === "MUSIC_PAGE_TYPE_USER_CHANNEL" || type === "MUSIC_PAGE_TYPE_LIBRARY_ARTIST"
      || id.startsWith("UC") || PRIVATE_ARTIST.test(id)) return { kind: "artist", id: id.startsWith("MPLA") ? id.slice(4) : id };
    return null;
  }
  /** A card (two-row tile) as an item. */
  function card(renderer, upload) {
    const id = String(renderer?.navigationEndpoint?.browseEndpoint?.browseId ?? "");
    if (PRIVATE_RELEASE.test(id) || PRIVATE_ARTIST.test(id)) {
      const title = clip(text(renderer.title));
      if (!title) return null;
      return { kind: PRIVATE_RELEASE.test(id) ? "album" : "artist", id, browseId: id, title, subtitle: clip(text(renderer.subtitle)) || null,
        art: art(thumbs(renderer)), upload: true };
    }
    const item = tile(renderer);
    if (!item) return null;
    if (item.kind === "track") return { kind: "song", id: item.id, title: item.title, artist: item.subtitle, art: item.art, upload: !!(upload || item.upload) || undefined };
    if (item.kind === "episode") return { kind: "episode", id: item.id, title: item.title, artist: item.subtitle, art: item.art };
    const browseId = item.kind === "playlist" ? "VL" + item.id : item.kind === "station" ? null : item.id;
    return { kind: item.kind, id: item.id, title: item.title, subtitle: item.subtitle, art: item.art, browseId, path: item.path, upload: upload || undefined };
  }
  /** A list row (songs, uploads, artists in a list) as an item. */
  function row(renderer, upload) {
    if (!renderer) return null;
    const columns = (renderer.flexColumns ?? []).map((column) => column?.musicResponsiveListItemFlexColumnRenderer?.text);
    const title = clip(text(columns[0]));
    if (!title) return null;
    const play = renderer.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint;
    const titleLink = columns[0]?.runs?.[0]?.navigationEndpoint;
    const video = renderer.playlistItemData?.videoId ?? play?.watchEndpoint?.videoId ?? titleLink?.watchEndpoint?.videoId;
    const type = videoType(play) || videoType(titleLink);
    if (ID.test(video ?? "")) {
      const artists = [], named = new Set();
      let album = null, albumId = null, artistId = null;
      for (const run of columns.slice(1).flatMap((column) => column?.runs ?? [])) {
        const link = linkOf(run);
        if (link?.kind === "album" && !albumId) { album = clip(run.text); albumId = link.id; }
        else if (link?.kind === "artist") { if (!named.has(run.text)) { named.add(run.text); artists.push(clip(run.text)); } artistId ??= link.id; }
      }
      // Rows without links: the second column is the artist (before any " • "), the third the album.
      const artist = artists.join(", ") || clip(text(columns[1]).split(" • ")[0]) || null;
      if (!album && columns[2] && !/^\d/.test(text(columns[2]))) album = clip(text(columns[2])) || null;
      const length = seconds(text(renderer.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text)) || undefined;
      if (type === "MUSIC_VIDEO_TYPE_PODCAST_EPISODE") return { kind: "episode", id: video, title, artist, art: art(thumbs(renderer)), seconds: length };
      return { kind: "song", id: video, title, artist, album, albumId, artistId, art: art(thumbs(renderer)), seconds: length,
        upload: !!(upload || type === UPLOAD) || undefined };
    }
    return card({ title: columns[0], subtitle: columns[1], navigationEndpoint: renderer.navigationEndpoint ?? titleLink,
      thumbnailRenderer: renderer.thumbnail, thumbnailOverlay: renderer.overlay }, upload);
  }
  const itemOf = (entry, upload) => entry?.musicResponsiveListItemRenderer ? row(entry.musicResponsiveListItemRenderer, upload)
    : entry?.musicTwoRowItemRenderer ? card(entry.musicTwoRowItemRenderer, upload) : null;
  /** The continuation token in a list (the older field, or the newer last entry). */
  const tokenIn = (entries) => (Array.isArray(entries) ? entries : []).map((entry) => entry?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token).find(Boolean) ?? null;
  const nextToken = (body) => body?.continuations?.[0]?.nextContinuationData?.continuation ?? tokenIn(body?.contents ?? body?.items);
  /** The list in an answer (a first page: its biggest list shelf or grid; a continuation: what it added), and the
   *  token for the page after it (null at the end). */
  function listBody(answer) {
    const more = answer?.continuationContents;
    const continued = more?.musicShelfContinuation ?? more?.musicPlaylistShelfContinuation ?? more?.gridContinuation;
    if (continued) return { entries: continued.contents ?? continued.items ?? [], token: nextToken(continued) };
    const appended = (answer?.onResponseReceivedActions ?? []).flatMap((action) => action?.appendContinuationItemsAction?.continuationItems ?? []);
    if (appended.length) return { entries: appended, token: tokenIn(appended) };
    const bodies = [...collect(answer, "musicShelfRenderer"), ...collect(answer, "musicPlaylistShelfRenderer"), ...collect(answer, "gridRenderer")]
      .map((body) => ({ entries: body.contents ?? body.items ?? [], token: nextToken(body) }));
    return bodies.sort((a, b) => b.entries.length - a.entries.length)[0] ?? { entries: [], token: null };
  }
  /** The page after `token`: asked the way YouTube Music asks now, then the older way (token in the address). */
  async function after(token) {
    let first = null;
    try {
      const body = listBody(await api("/browse", { continuation: token }));
      if (body.entries.length || body.token) return body;
    } catch (error) { first = error; }
    try {
      return listBody(await api("/browse?ctoken=" + encodeURIComponent(token) + "&continuation=" + encodeURIComponent(token) + "&type=next", {}));
    } catch (error) { throw first ?? error; }
  }
  const items = (entries, upload) => entries.map((entry) => itemOf(entry, upload)).filter(Boolean);
  /** One page of one Library list (`list`: uploads, songs, albums, artists, playlists, uploadAlbums, uploadArtists);
   *  `continuation` from the page before. Core's library store asks page after page until `next` is null. */
  async function libraryPage({ list, continuation }) {
    const browseId = LIBRARY[list];
    if (!browseId) return null;
    if (!signedIn()) return { signedIn: false, items: [], next: null };
    const upload = list.startsWith("upload");
    const body = continuation ? await after(String(continuation).slice(0, 2000)) : listBody(await api("/browse", { browseId }));
    return { signedIn: true, items: items(body.entries, upload), next: body.token ? clip(body.token, 2000) : null };
  }
  /** An album's, artist's or playlist's page: its header, every track (up to 40 pages) and an artist's shelves. */
  async function collection({ browseId }) {
    const id = String(browseId ?? "");
    if (!/^[0-9A-Za-z_-]{2,200}$/.test(id)) return null;
    const upload = PRIVATE_RELEASE.test(id) || PRIVATE_ARTIST.test(id);
    const kind = id.startsWith("MPRE") || PRIVATE_RELEASE.test(id) || /^(VL)?OLAK5uy/.test(id) ? "album"
      : id.startsWith("UC") || PRIVATE_ARTIST.test(id) ? "artist" : "playlist";
    const answer = await api("/browse", { browseId: kind === "playlist" && !id.startsWith("VL") ? "VL" + id : id });
    const header = collect(answer, "musicResponsiveHeaderRenderer")[0] ?? collect(answer, "musicDetailHeaderRenderer")[0]
      ?? collect(answer, "musicImmersiveHeaderRenderer")[0] ?? collect(answer, "musicVisualHeaderRenderer")[0] ?? collect(answer, "musicHeaderRenderer")[0];
    const subtitle = clip(text(header?.subtitle), 120) || null;
    const second = clip(text(header?.secondSubtitle), 120) || null;
    const strap = header?.straplineTextOne?.runs ?? header?.subtitle?.runs ?? [];
    const by = strap.filter((run) => linkOf(run)?.kind === "artist");
    const artist = clip(by.map((run) => run.text).join(", ") || text(header?.straplineTextOne)) || null;
    const description = clip(text(collect(answer, "musicDescriptionShelfRenderer")[0]?.description) || text(header?.description), 1600) || null;
    const body = listBody(answer);
    const tracks = items(body.entries, upload).filter((item) => item.kind === "song" || item.kind === "episode");
    let token = body.token;
    for (let page = 0; token && page < 40; page++) {
      try { const next = await after(token); tracks.push(...items(next.entries, upload).filter((item) => item.kind === "song" || item.kind === "episode")); token = next.token; }
      catch { break; }
    }
    const shelves = collect(answer, "musicCarouselShelfRenderer").map((carousel) => {
      const title = clip(text(carousel.header?.musicCarouselShelfBasicHeaderRenderer?.title), 80);
      const list = items(carousel.contents ?? [], upload);
      return title && list.length ? { title, layout: list.every((item) => item.kind === "song") ? "list" : "tiles", items: list.slice(0, 40) } : null;
    }).filter(Boolean);
    const total = Number((/([\d,.]+)\s/.exec(second ?? "")?.[1] ?? "").replace(/[,.]/g, "")) || undefined;
    return { kind, upload, subtitle, description, year: /\b(19|20)\d{2}\b/.exec(subtitle ?? "")?.[0] ?? null, total: total && total >= tracks.length ? total : tracks.length,
      header: { kind, id, browseId: id, title: clip(text(header?.title)) || "", artist, art: art(thumbs(header)), upload: upload || undefined },
      tracks: tracks.slice(0, 1000), shelves: shelves.slice(0, 12) };
  }
  /** Search: the top result and everything YouTube Music lists (songs, albums, artists, playlists, podcasts). */
  async function search({ query }) {
    const words = clip(query, 160);
    if (!words) return { top: null, items: [] };
    const answer = await api("/search", { query: words });
    const top = collect(answer, "musicCardShelfRenderer")[0];
    const topItem = top ? card({ title: top.title, subtitle: top.subtitle, navigationEndpoint: top.title?.runs?.[0]?.navigationEndpoint ?? top.onTap,
      thumbnail: top.thumbnail, thumbnailOverlay: top.thumbnailOverlay }) : null;
    const found = [], seen = new Set();
    for (const body of [top, ...collect(answer, "musicShelfRenderer")]) {
      for (const item of items(body?.contents ?? [])) {
        const key = item.kind + ":" + item.id;
        if (!seen.has(key)) { seen.add(key); found.push(item); }
      }
    }
    return { top: topItem, items: found.slice(0, 120) };
  }

  // 2.4.0: playing moved to YouTube Music's own player (ytm_player.js); the page's /player answer and the 2.3.0 upload
  // driver (pageLoad, pageState, pageControl) are gone.
  const calls = { next, speedDial, historyDays, home, explore, podcasts, show, info, lyrics, rate, save, playlists, addToPlaylist, savePlaylist, credits,
    libraryPage, collection, search,
    ready: () => ({ ready: !!app() && !!window.ytcfg, signedIn: signedIn() }) };
  window.__coreYtm = {
    v: 8,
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
