// Core 4.0.0 (board M35Skip, its YouTube half): sponsors skipped on Core's YouTube page, with a way back each time.
// Injected by Core into its YouTube page (YouTube's TV page; site_viewer.rs through eternal/youtube_page.rs).
//
// What it does, and what it never does:
// - It tells Core which video plays and how long it is ("core-skip:" messages). Core asks SponsorBlock with a scrap of the
//   id's hash (sponsorblock.rs) and hands back the parts to skip.
// - At the start of such a part it moves YouTube's own player to the part's end: a seek, the same as pressing forward.
//   The player is never changed, hidden or separated from its sound, and nothing is skipped during YouTube's own ads.
// - A small notice of Core's own sits in a corner over the page for 8 seconds: what went and for how long, and "Go back (A)".
//   A in that time puts him back at the part's start and that part then plays; it is never skipped again in this video.
// - One notice at a time: a later skip replaces it.
// - A video opened at a place (Keep watching) starts there, unless YouTube's own place is further on.
// Nothing here reads a cookie, the address bar's history or anything about the account.
(settings) => {
  // ---- Pure rules (node tests call this with { rulesOnly: true }) ----
  const RULES = {
    /** The part to skip at time `t`, or null: inside a part (not in its last 0.75 s), not one he went back to. */
    due(segments, t, given) {
      for (const part of segments) {
        if (given.has(part.uuid || `${part.start}`)) continue;
        if (t >= part.start - 0.05 && t < part.end - 0.75) return part;
      }
      return null;
    },
    /** "Skipped a sponsor" and friends. */
    title(category) {
      return ({ sponsor: "Skipped a sponsor", intro: "Skipped the intro", outro: "Skipped the outro", interaction: "Skipped a reminder" })[category] ?? "Skipped a part";
    },
    /** "1 min 7 s", "45 s". */
    length(seconds) {
      const s = Math.max(1, Math.round(seconds));
      const m = Math.floor(s / 60);
      return m ? (s % 60 ? `${m} min ${s % 60} s` : `${m} min`) : `${s} s`;
    },
    /** The video's id from the TV page's address (#/watch?v=…) or the player. */
    videoId(hash, fromPlayer) {
      const found = /[?&]v=([0-9A-Za-z_-]{11})/.exec(hash || "");
      if (found) return found[1];
      return typeof fromPlayer === "string" && /^[0-9A-Za-z_-]{11}$/.test(fromPlayer) ? fromPlayer : null;
    },
    /** Where to start: the place asked for, unless YouTube's own is already further (or close to it). */
    resumeTo(now, at) { return at > 10 && now < at - 5 ? at : null; },
    NOTICE_MS: 8000,
  };
  if (settings && settings.rulesOnly) return RULES;
  if (!/^(www\.)?youtube\.com$/.test(location.hostname) || !/^\/tv\/?$/.test(location.pathname) || window.__coreSkip) return;

  const post = (data) => { try { window.chrome?.webview?.postMessage("core-skip:" + JSON.stringify(data)); } catch {} };
  let on = !!settings?.on;
  let current = null;       // the id playing
  let segments = [];        // [{ start, end, category, uuid }]
  let given = new Set();    // parts he went back to (this video)
  let notice = null;        // { part, until, element }
  let swallowEnter = false;
  let pendingResume = null;
  const reduced = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
  const player = () => document.getElementById("movie_player");
  const video = () => document.querySelector("video");
  const inAd = () => !!player()?.classList?.contains("ad-showing");

  // ---- The notice: Core's own, over the page's corner, never inside the player ----
  let host = null, box = null, line = null;
  function build() {
    if (host?.isConnected) return;
    host = document.createElement("div");
    host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
    const root = host.attachShadow({ mode: "closed" });
    // Sizes from the drawing at 1920x1080, in units of the page's width.
    root.innerHTML = `<style>
      :host{--u:calc(100vw / 1920)}
      .n{position:absolute;right:calc(104*var(--u));bottom:calc(130*var(--u));width:calc(592*var(--u));height:calc(104*var(--u));box-sizing:border-box;
        border-radius:calc(28*var(--u));background:rgb(6 6 8 / .9);box-shadow:inset 0 0 0 calc(1.5*var(--u)) rgb(244 244 241 / .18),0 calc(22*var(--u)) calc(60*var(--u)) rgb(0 0 0 / .55);
        font-family:Inter,"Segoe UI",system-ui,sans-serif;color:#f4f4f1;opacity:0;transform:translateY(calc(24*var(--u)));
        transition:opacity 200ms cubic-bezier(.2,0,0,1),transform 320ms cubic-bezier(.16,1,.3,1)}
      .n.on{opacity:1;transform:none}.n.still{transform:none}
      .i{position:absolute;left:calc(28*var(--u));top:calc(28*var(--u));width:calc(48*var(--u));height:calc(48*var(--u))}
      .t{position:absolute;left:calc(92*var(--u));top:calc(16*var(--u));font-size:calc(30*var(--u));font-weight:650;line-height:1.25;white-space:nowrap}
      .s{position:absolute;left:calc(92*var(--u));top:calc(59*var(--u));font-size:calc(22*var(--u));font-weight:550;line-height:1.25;color:rgb(244 244 241 / .58)}
      .g{position:absolute;right:calc(28*var(--u));top:calc(34*var(--u));display:flex;align-items:center;gap:calc(12*var(--u));font-size:calc(24*var(--u));font-weight:650}
      .a{width:calc(36*var(--u));height:calc(36*var(--u));border-radius:50%;box-shadow:inset 0 0 0 calc(1.7*var(--u)) rgb(244 244 241 / .7);display:grid;place-items:center;font-size:calc(18*var(--u));font-weight:700}
      .l{position:absolute;left:calc(28*var(--u));bottom:calc(0*var(--u));height:calc(3*var(--u));width:calc(536*var(--u));border-radius:calc(2*var(--u));background:#E0314A;transform-origin:0 50%}
    </style><div class="n"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="#f4f4f1" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4l10 8-10 8z"/><path d="M19 5v14"/></svg>
      <div class="t"></div><div class="s"></div><div class="g"><span class="a">A</span><span>Go back</span></div><div class="l"></div></div>`;
    box = root.querySelector(".n");
    line = root.querySelector(".l");
    (document.body || document.documentElement).appendChild(host);
  }
  function show(part) {
    build();
    box.querySelector(".t").textContent = RULES.title(part.category);
    box.querySelector(".s").textContent = RULES.length(part.end - part.start);
    box.classList.toggle("still", reduced());
    box.classList.remove("on");
    void box.offsetWidth;
    box.classList.add("on");
    // The red line shows how long the way back stays open.
    line.animate?.([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], { duration: RULES.NOTICE_MS, easing: "linear", fill: "forwards" });
    notice = { part, until: Date.now() + RULES.NOTICE_MS };
  }
  function hide() {
    notice = null;
    box?.classList.remove("on");
  }

  // ---- A goes back while the notice shows (YouTube's page gets A as Enter) ----
  const isEnter = (event) => event.key === "Enter" || event.keyCode === 13;
  addEventListener("keydown", (event) => {
    if (!isEnter(event) || !notice || Date.now() > notice.until) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    swallowEnter = true;
    const part = notice.part;
    given.add(part.uuid || `${part.start}`);
    hide();
    const item = video();
    if (item) { try { item.currentTime = part.start; } catch {} }
    post({ event: "back" });
  }, true);
  addEventListener("keyup", (event) => {
    if (!isEnter(event) || !swallowEnter) return;
    swallowEnter = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  // ---- Watching the video ----
  function tick() {
    const item = video();
    const id = RULES.videoId(location.hash, player()?.getVideoData?.()?.video_id);
    if (item && id && id !== current && Number.isFinite(item.duration) && item.duration > 0 && !inAd()) {
      current = id;
      segments = [];
      given = new Set();
      hide();
      post({ event: "video", id, duration: item.duration, height: item.videoHeight || 0 });
    }
    if (notice && Date.now() > notice.until) hide();
    if (!item || !on || !segments.length || item.paused || item.readyState < 2 || inAd()) return;
    const part = RULES.due(segments, item.currentTime, given);
    if (!part) return;
    try { item.currentTime = part.end; } catch { return; }
    show(part);
    post({ event: "skipped", category: part.category, seconds: part.end - part.start });
  }
  setInterval(tick, 250);
  // The place to start comes as soon as the video is there; YouTube's own place wins when it is further on.
  setInterval(() => {
    if (pendingResume == null) return;
    const item = video();
    if (!item || item.readyState < 1 || inAd()) return;
    const to = RULES.resumeTo(item.currentTime, pendingResume);
    pendingResume = null;
    if (to != null) { try { item.currentTime = to; } catch {} }
  }, 250);

  window.__coreSkip = {
    segments(id, list) { if (id === current && Array.isArray(list)) segments = list.filter((part) => Number.isFinite(part?.start) && Number.isFinite(part?.end)); },
    resume(at) { pendingResume = Number(at) || null; },
    set(next) { on = !!next?.on; if (!on) { segments = []; hide(); } current = null; },
  };
}
