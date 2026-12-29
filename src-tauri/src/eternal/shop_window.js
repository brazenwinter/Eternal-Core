// Core 3.4.0 (boards M34Browser, Tour31Browser, Tour31Shop): the controller inside a shop opened in Core's window.
// Injected by eternal/shop_window.rs (wrapped with shop_site.js's coreSite). Core draws its ring, its prompt and its options
// in a closed layer of its own on top and never presses, fills in or buys anything on the page by itself.
//   D-pad (arrow keys from Core's controller): the ring jumps link to link; the pointer follows it, so A presses it.
//   X (a right click from Core's controller): this shop's options, one sheet from the right (Core 3.5.0).
//   A sign-in that refuses Core's window (Google, Apple): "Open it in Edge / Stay here" instead of Edge by itself.
// Core 3.5.0 (3.4.0 tour, item 18):
//   - The ring reaches boxes laid over the page (a cookie prompt, a dialog, a shadow root) and skips links they cover.
//   - It starts on the page's main button (Buy, Add to cart, else the biggest button in view) once the page has loaded.
//   - It lives in the browser's top layer, above any dialog of the shop's, with styles a shop's own rules can't change.
//   - L1 / R1 move a page (Rust sends page(-1/1)); B goes back a page, then closes (Rust, shop_window::back).
//   - X opens the options: Open in Edge, and Ads and cookie prompts for this site (blocked, or allowed if a shop misbehaves).
// Messages to Core carry this window's own token, which no script of the page can read.
(token, accent, state) => {
  if (window.top !== window || window.__coreShop) return;
  const webview = window.chrome && window.chrome.webview;
  const send = webview && webview.postMessage ? webview.postMessage.bind(webview) : null;
  const tell = (what) => { if (send) send(`core-shop:${token}:${what}`); };
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const allowed = Array.isArray(state && state.allowed) ? state.allowed : [];
  const site = coreSite(location.hostname);
  const blocking = () => allowed.indexOf(site) < 0;

  let host = null, root = null, ring = null, prompt = null, sheet = null, focused = null, choice = 0, moved = false;
  const HOST_STYLE = "all:initial !important;display:block !important;position:fixed !important;inset:0 !important;" +
    "width:100vw !important;height:100vh !important;max-width:none !important;max-height:none !important;margin:0 !important;" +
    "padding:0 !important;border:0 !important;background:transparent !important;overflow:visible !important;" +
    "pointer-events:none !important;z-index:2147483647 !important;visibility:visible !important;opacity:1 !important;" +
    "transform:none !important;filter:none !important;clip-path:none !important;contain:none !important";
  // Core 3.5.0 (item 18): the layer sits in the browser's top layer (a manual popover), so a shop's own dialog or overlay
  // can't cover it, and it is raised again whenever the shop has put something there after it.
  function raise() {
    if (!host || typeof host.showPopover !== "function") return;
    try {
      let other = false;
      try { other = !!document.querySelector("dialog:modal, :popover-open:not(core-shop-layer)"); } catch {}
      if (host.matches(":popover-open") && other) host.hidePopover();
      if (!host.matches(":popover-open")) host.showPopover();
    } catch {}
  }
  function layer() {
    if (host && host.isConnected) {
      if (host.getAttribute("style") !== HOST_STYLE) host.setAttribute("style", HOST_STYLE);
      raise();
      return root;
    }
    if (!host) {
      host = document.createElement("core-shop-layer");
      host.setAttribute("popover", "manual");
      root = host.attachShadow({ mode: "closed" });
      root.innerHTML = `<style>
      :host{all:initial}
      .ring{position:fixed;border:3px solid ${accent};border-radius:10px;box-shadow:0 0 0 2px #000,0 0 18px ${accent}88;opacity:0;
        transition:transform 160ms cubic-bezier(.2,0,0,1),opacity 120ms linear;transform-origin:0 0;left:0;top:0;pointer-events:none;
        box-sizing:border-box}
      .ring.on{opacity:1}
      .dim{position:fixed;inset:0;background:rgba(0,0,0,.72);display:grid;place-items:center;pointer-events:auto;opacity:0;
        transition:opacity 200ms cubic-bezier(.2,0,0,1)}
      .dim.on{opacity:1}
      .card{background:#000;border:1px solid #23282E;border-radius:22px;padding:34px 38px;width:min(560px,80vw);color:#fff;
        font:400 17px/1.4 "Google Sans Flex","Segoe UI",sans-serif;transform:translateY(12px) scale(.98);
        transition:transform 240ms cubic-bezier(.2,0,0,1)}
      .dim.on .card{transform:none}
      h2{margin:0 0 6px;font-size:24px;font-weight:600}
      p{margin:0;color:rgba(255,255,255,.66)}
      .row{display:flex;gap:14px;margin:24px 0 16px}
      button{all:unset;cursor:pointer;padding:13px 22px;border-radius:999px;background:#23282E;color:#fff;font-weight:600;position:relative}
      button.f{background:${accent};color:#000}
      button.f::after{content:"";position:absolute;left:30%;right:30%;bottom:-8px;height:2px;background:#fff;border-radius:2px}
      small{color:rgba(255,255,255,.5);font-size:14px}
      .shade{position:fixed;inset:0;background:rgba(0,0,0,.55);opacity:0;pointer-events:auto;transition:opacity 240ms cubic-bezier(.2,0,0,1)}
      .shade.on{opacity:1}
      .sheet{position:fixed;top:0;right:0;bottom:0;width:clamp(360px,30vw,520px);background:#000;border-left:1px solid #23282E;
        color:#fff;font:400 17px/1.4 "Google Sans Flex","Segoe UI",sans-serif;padding:48px 32px;box-sizing:border-box;
        transform:translateX(100%);transition:transform 280ms cubic-bezier(.2,0,0,1);pointer-events:auto;display:flex;
        flex-direction:column;gap:12px}
      .shade.on .sheet{transform:none}
      .sheet h2{margin:0;font-size:26px}
      .sheet .site{margin:0 0 18px;color:rgba(255,255,255,.55);font-size:15px}
      .opt{all:unset;display:block;cursor:pointer;padding:16px 18px;border-radius:16px;background:#23282E;position:relative}
      .opt b{display:flex;justify-content:space-between;gap:12px;font-weight:600}
      .opt b i{font-style:normal;font-weight:500;color:rgba(255,255,255,.7)}
      .opt span{display:block;margin-top:4px;color:rgba(255,255,255,.6);font-size:14px}
      .opt.f{background:${accent};color:#000}
      .opt.f b i,.opt.f span{color:rgba(0,0,0,.72)}
      .opt.f::after{content:"";position:absolute;left:18px;width:28px;bottom:-7px;height:2px;background:#fff;border-radius:2px}
      ${reduce ? ".ring,.dim,.card,.shade,.sheet{transition:none}" : ""}
    </style><div class="ring"></div>`;
      ring = root.querySelector(".ring");
    }
    host.setAttribute("style", HOST_STYLE);
    (document.body || document.documentElement).appendChild(host);
    raise();
    return root;
  }
  // A shop can remove or hide Core's layer: put back once a second while it is in use.
  setInterval(() => { if ((focused || prompt || sheet) && host) layer(); }, 1000);

  const LINKS = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [tabindex]:not([tabindex="-1"])';
  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return null;
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0 || el.disabled) return null;
    return r;
  }
  // Every link of the page and of any open shadow root in it (where many cookie prompts live).
  function* links(scope) {
    for (const el of scope.querySelectorAll(LINKS)) yield el;
    for (const el of scope.querySelectorAll("*")) if (el.shadowRoot && el !== host) yield* links(el.shadowRoot);
  }
  // The element really on top at a point, through open shadow roots.
  function topAt(x, y) {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot && el !== host) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }
  function inside(node, el) {
    for (let n = node; n; n = n.parentNode || n.host) if (n === el) return true;
    return false;
  }
  // A link covered by a box laid over the page (a cookie prompt, a dialog) can't be reached until the box is gone.
  function onTop(el, r) {
    const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
    const hit = topAt(x, y);
    return !hit || inside(hit, el) || inside(el, hit);
  }
  function candidates() {
    const out = [];
    for (const el of links(document)) {
      const r = visible(el);
      if (r && onTop(el, r)) out.push([el, r]);
    }
    return out;
  }
  // The nearest link in the pressed direction, weighing distance across the direction twice as much as along it.
  function next(dx, dy) {
    const from = focused && focused.isConnected ? focused.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
    const fx = from.left + from.width / 2, fy = from.top + from.height / 2;
    let best = null, score = Infinity;
    for (const [el, r] of candidates()) {
      if (el === focused) continue;
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const along = (x - fx) * dx + (y - fy) * dy;
      if (along <= 2) continue;
      const across = Math.abs((x - fx) * dy) + Math.abs((y - fy) * dx);
      const s = along + across * 2;
      if (s < score) { score = s; best = el; }
    }
    return best;
  }
  // Core 3.5.0 (item 18): where the ring starts: a button that buys, else the biggest button in view; inside a box laid over
  // the page when there is one (the hit test above already leaves out what it covers).
  const BUY = /(add to (cart|basket|bag)|buy( now)?\b|purchase|checkout|check out|pay now|in den warenkorb|kaufen|comprar|acheter|ajouter au panier)/i;
  function mainButton() {
    let best = null, score = 0;
    for (const [el, r] of candidates()) {
      const text = (el.textContent || el.value || el.getAttribute("aria-label") || "").trim();
      const buttonLike = el.tagName === "BUTTON" || el.getAttribute("role") === "button" || /^(submit|button)$/i.test(el.type || "");
      const buys = BUY.test(text);
      if (!buttonLike && !buys) continue;
      if (el.tagName === "INPUT" && !/^(submit|button)$/i.test(el.type || "")) continue;
      const s = r.width * r.height * (buys ? 40 : 1) * (r.top < innerHeight * 0.8 ? 1 : 0.3);
      if (s > score) { score = s; best = el; }
    }
    return best;
  }
  function point(r) {
    const dpr = devicePixelRatio || 1;
    tell(`point:${Math.round((r.left + r.width / 2) * dpr)},${Math.round((r.top + r.height / 2) * dpr)}`);
  }
  function place() {
    if (!focused || !focused.isConnected || !ring) return;
    const r = focused.getBoundingClientRect();
    ring.style.width = r.width + 12 + "px"; ring.style.height = r.height + 12 + "px";
    ring.style.transform = `translate(${r.left - 6}px, ${r.top - 6}px)`;
    ring.classList.add("on");
  }
  function show(el, scroll = true) {
    layer();
    focused = el;
    try { el.focus({ preventScroll: true }); } catch {}
    const r0 = el.getBoundingClientRect();
    if (scroll && (r0.top < 60 || r0.bottom > innerHeight - 60)) el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    place();
    point(el.getBoundingClientRect());
    setTimeout(() => { place(); if (focused === el) point(el.getBoundingClientRect()); }, reduce ? 0 : 320); // after a smooth scroll
  }
  function typing() {
    const el = document.activeElement;
    return !!el && (el.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(button|submit|checkbox|radio|reset)$/i.test(el.type || "")));
  }
  function start() {
    if (moved || prompt || sheet || typing()) return;
    const el = mainButton();
    if (el) show(el, false);
  }
  // Once the page is ready, and again a moment later for shops that draw their page after it loads.
  const ready = () => { setTimeout(start, 600); setTimeout(start, 1800); };
  if (document.readyState === "complete") ready(); else addEventListener("load", ready, { once: true });

  function choose(n) {
    choice = n;
    const buttons = prompt.querySelectorAll("button");
    buttons.forEach((b, i) => b.classList.toggle("f", i === n));
    point(buttons[n].getBoundingClientRect());
  }
  function closePrompt() {
    if (!prompt) return;
    const gone = prompt;
    prompt = null;
    gone.classList.remove("on");
    setTimeout(() => gone.remove(), reduce ? 0 : 200);
  }
  function answer(n) { closePrompt(); tell(n === 0 ? "open-edge" : "stay"); }

  // Core 3.5.0 (items 17 and 18): X's sheet for this shop.
  function sheetRows() { return sheet ? [...sheet.querySelectorAll(".opt")] : []; }
  function chooseRow(n) {
    const rows = sheetRows();
    if (!rows.length) return;
    choice = Math.max(0, Math.min(rows.length - 1, n));
    rows.forEach((row, i) => row.classList.toggle("f", i === choice));
    point(rows[choice].getBoundingClientRect());
  }
  function openSheet() {
    if (sheet || prompt) return;
    const r = layer();
    sheet = document.createElement("div");
    sheet.className = "shade";
    const on = blocking();
    sheet.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><h2>This shop</h2><p class="site"></p>
      <button type="button" class="opt" data-do="edge"><b>Open in Edge</b><span>Core comes back by itself when you close it.</span></button>
      <button type="button" class="opt" data-do="site"><b>Ads and cookie prompts <i>${on ? "Blocked" : "Allowed here"}</i></b>
        <span>${on ? "Allow them if this shop misbehaves. The page opens again." : "Block them again on this site. The page opens again."}</span></button></div>`;
    sheet.querySelector(".site").textContent = site || location.hostname;
    sheet.querySelectorAll(".opt").forEach((row, i) => row.addEventListener("click", (event) => { if (event.isTrusted) pick(i); }));
    sheet.addEventListener("click", (event) => { if (event.isTrusted && event.target === sheet) closeSheet(); });
    r.appendChild(sheet);
    if (ring) ring.classList.remove("on");
    requestAnimationFrame(() => sheet && sheet.classList.add("on"));
    tell("sheet:1");
    setTimeout(() => chooseRow(0), reduce ? 0 : 280);
  }
  function closeSheet() {
    if (!sheet) return;
    const gone = sheet;
    sheet = null;
    gone.classList.remove("on");
    setTimeout(() => gone.remove(), reduce ? 0 : 280);
    tell("sheet:0");
    if (focused && focused.isConnected) { place(); point(focused.getBoundingClientRect()); }
  }
  function pick(n) {
    const row = sheetRows()[n];
    if (!row) return;
    const what = row.dataset.do;
    closeSheet();
    if (what === "edge") tell("edge");
    else if (what === "site") tell(blocking() ? "site:allow" : "site:block");
  }

  // L1 / R1 (Rust, from the controller's bumpers): a page up or down, of the page or of the box that scrolls.
  function scroller() {
    const el = focused && focused.isConnected ? focused : document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const style = getComputedStyle(n);
      if (/(auto|scroll)/.test(style.overflowY) && n.scrollHeight > n.clientHeight + 8) return n;
    }
    return document.scrollingElement || document.documentElement;
  }
  function page(direction) {
    if (prompt || sheet) return;
    const box = scroller();
    const whole = box === document.scrollingElement || box === document.documentElement;
    box.scrollBy({ top: direction * Math.round((whole ? innerHeight : box.clientHeight) * 0.85), behavior: reduce ? "auto" : "smooth" });
    moved = true;
    // The ring stays on its link while it is still in view, and goes once the link has scrolled away.
    setTimeout(() => {
      if (!focused || !ring) return;
      const r = focused.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) { ring.classList.remove("on"); focused = null; } else place();
    }, reduce ? 0 : 420);
  }

  addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    const dirs = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    if (prompt) {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") { choose(event.key === "ArrowLeft" ? 0 : 1); event.preventDefault(); event.stopImmediatePropagation(); }
      else if (event.key === "Enter") { answer(choice); event.preventDefault(); event.stopImmediatePropagation(); }
      else if (event.key === "Escape") { answer(1); event.preventDefault(); event.stopImmediatePropagation(); }
      return;
    }
    if (sheet) {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") chooseRow(choice + (event.key === "ArrowUp" ? -1 : 1));
      else if (event.key === "Enter") pick(choice);
      else if (event.key === "Escape" || event.key === "ArrowLeft") closeSheet();
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    // When WebView2 hands the bumpers to the page instead of to Core (Rust), they still move a page.
    if (event.key === "BrowserBack" || event.key === "BrowserForward") {
      page(event.key === "BrowserBack" ? -1 : 1);
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const d = dirs[event.key];
    if (!d || typing() || event.altKey || event.ctrlKey || event.metaKey) return;
    moved = true;
    const el = next(d[0], d[1]);
    if (!el) return; // nothing that way: the arrow scrolls the page as usual
    event.preventDefault();
    event.stopImmediatePropagation();
    show(el);
  }, true);
  addEventListener("scroll", () => { if (focused && ring) place(); }, { passive: true, capture: true });
  addEventListener("pointerdown", (event) => { if (event.isTrusted && event.button === 0 && ring && !prompt && !sheet) { ring.classList.remove("on"); moved = true; } }, true);
  // X on the controller arrives as a right click: this shop's options.
  addEventListener("contextmenu", (event) => {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!prompt) { if (sheet) closeSheet(); else openSheet(); }
  }, true);

  // Core 3.5.0 (item 17): one line in Core's log once autoconsent has answered a cookie prompt here (its own record, read in
  // this page; nothing of the prompt is sent but the prompt maker's short name and the result).
  let cookieTold = false;
  const cookieWatch = setInterval(() => {
    const record = window.autoconsentStandalone;
    if (cookieTold || !record || !Array.isArray(record.messages)) return;
    const done = record.messages.find((m) => m && (m.type === "optOutResult" || m.type === "autoconsentDone"));
    if (!done) return;
    cookieTold = true;
    clearInterval(cookieWatch);
    const cmp = String(done.cmp || "unknown").replace(/[^\w .-]/g, "").slice(0, 40) || "unknown";
    const result = done.type === "optOutResult" && !done.result ? "failed" : "refused";
    tell(`cookies:${result}:${cmp}`);
  }, 2000);
  setTimeout(() => clearInterval(cookieWatch), 60000);

  window.__coreShop = {
    // Called by Core (eval) when a sign-in refuses this window.
    prompt() {
      const r = layer();
      if (prompt) return;
      closeSheet();
      prompt = document.createElement("div");
      prompt.className = "dim";
      prompt.innerHTML = `<div class="card" role="dialog" aria-modal="true"><h2>This site won’t sign you in here</h2>
        <p>Some, like Google, refuse any window that isn’t a browser.</p>
        <div class="row"><button type="button">Open it in Edge</button><button type="button">Stay here</button></div>
        <small>Core comes back by itself when you close Edge.</small></div>`;
      prompt.querySelectorAll("button").forEach((b, i) => b.addEventListener("click", (event) => { if (event.isTrusted) answer(i); }));
      r.appendChild(prompt);
      requestAnimationFrame(() => prompt && prompt.classList.add("on"));
      choose(0);
    },
    // Called by Core (B, shop_window::back): the prompt or the sheet goes before the page does.
    dismiss() { if (prompt) answer(1); else closeSheet(); },
    page,
  };
}
