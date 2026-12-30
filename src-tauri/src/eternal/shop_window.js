// Core 3.4.0 (boards M34Browser, Tour31Browser, Tour31Shop): the controller inside a shop opened in Core's window.
// Injected by eternal/shop_window.rs (wrapped with shop_site.js: coreSite and each shop's parts). Core draws its ring, its prompt
// and its options in a closed layer of its own on top and never presses, fills in or buys anything on the page by itself.
//   D-pad (arrow keys from Core's controller): the ring jumps; the pointer follows it, so A presses it.
//   X (a right click from Core's controller): this shop's options, one sheet from the right (Core 3.5.0).
//   A sign-in that refuses Core's window (Google, Apple): "Open it in Edge / Stay here" instead of Edge by itself.
// Core 3.5.0 (3.4.0 tour, item 18): the ring reaches boxes laid over the page and skips links they cover; it lives in the
// browser's top layer with styles a shop's own rules can't change; L1 / R1 move a page; B goes back a page, then closes (Rust).
// Core 4.0.0 (3.5.0 tour, items 9 and 11; drawing 69, T35Shop):
//   - find(): on the search Core opened for the game, looks for the game's page among the results until the list has
//     settled, and tells Core: exactly one ("one"), several or only near names ("many", the ring on the first), nothing
//     ("none"), or the shop opened the game's own page by itself ("here"). Core opens the one (shop_check.rs).
//   - The ring stops only where it matters: search, results, editions, basket, buy and pay; the rest is skipped. It looks in
//     the same group first (editions, results) and lets the page scroll when nothing lies that way. Where Core finds none of
//     these parts it works as in 3.5.0 (every link); X's sheet lets it visit every link.
//   - L2 / R2 (Rust: the volume keys they send) jump between search, the game and the basket. Start is Go to Buy: the ring
//     goes to the shop's own Buy (or checkout) button wherever the shop put it, and he still presses it.
//   - In a text box the keyboard opens by itself (Core's keyboard, from Windows' focus); Core keeps the box in the top part of
//     the page so the keyboard sits beside it, never over it. Up and Down leave the box.
// Messages to Core carry this window's own token, which no script of the page can read.
(token, accent, state) => {
  if (window.top !== window || window.__coreShop) return;
  const webview = window.chrome && window.chrome.webview;
  const send = webview && webview.postMessage ? webview.postMessage.bind(webview) : null;
  const tell = (what) => { if (send) send(`core-shop:${token}:${what}`); };
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const allowed = Array.isArray(state && state.allowed) ? state.allowed : [];
  const site = coreSite(location.hostname);
  const shop = coreShop(location.hostname);
  const blocking = () => allowed.indexOf(site) < 0;

  let host = null, root = null, ring = null, prompt = null, sheet = null, focused = null, choice = 0, moved = false;
  // Core 4.0.0: X's sheet › Visit every link (for this window), and the game Core is looking for.
  let every = false, title = "";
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
      // Core 4.0.0 (drawing 69): the ring is 3 px of the accent with a soft glow, 6 px out from what it marks, and glides to the
      // next stop in 190 ms (the board's curve). With Windows' animations off it moves at once and only fades.
      root.innerHTML = `<style>
      :host{all:initial}
      .ring{position:fixed;border:3px solid ${accent};border-radius:16px;box-shadow:0 0 24px ${accent}59;opacity:0;
        transition:transform 190ms cubic-bezier(.16,1,.3,1),opacity 150ms linear;transform-origin:0 0;left:0;top:0;pointer-events:none;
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
      ${reduce ? ".ring{transition:opacity 120ms linear}.dim,.card,.shade,.sheet{transition:opacity 120ms linear}.card,.sheet{transform:none}" : ""}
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

  // ---- Every link (3.5.0's ring, and Core 4.0.0's fallback and X's "Visit every link") ----------------------------------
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

  // ---- Core 4.0.0 (item 11): the parts that matter ---------------------------------------------------------------------
  const EDITION = /\b(edition|standard|deluxe|ultimate|gold|complete|premium|definitive|goty|bundle|collector'?s?)\b/i;
  const TEXT_TYPES = /^(text|search|email|tel|url|number|password)?$/i;
  function q(selector) { try { return selector ? [...document.querySelectorAll(selector)] : []; } catch { return []; } }
  // On the page and laid out (not only in view: a stop may be further down the page).
  function shown(el) {
    if (!el || !el.isConnected || el === host) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) !== 0 && !el.disabled;
  }
  function isTextBox(el) {
    return !!el && (el.isContentEditable || el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && TEXT_TYPES.test(el.type || "")));
  }
  function label(el) {
    return (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
  }
  function inMenus(el) { return !!el.closest("header, nav, footer, [role='navigation'], [role='banner'], [role='contentinfo']"); }
  function buttonLike(el) {
    return el.tagName === "BUTTON" || el.tagName === "A" || el.getAttribute("role") === "button" || (el.tagName === "INPUT" && /^(submit|button)$/i.test(el.type || ""));
  }
  // The shop's own buttons whose words say they buy (or go on to pay), the biggest in the page's main part first.
  function worded(test) {
    const out = [];
    for (const el of q("button, a[href], [role='button'], input[type='submit'], input[type='button']")) {
      if (!shown(el) || !buttonLike(el)) continue;
      const text = el.tagName === "INPUT" ? (el.getAttribute("value") || "") : label(el);
      if (!test(text)) continue;
      const r = el.getBoundingClientRect();
      out.push([el, r.width * r.height * (inMenus(el) ? 0.1 : 1)]);
    }
    return out.sort((a, b) => b[1] - a[1]).map(([el]) => el);
  }
  function searchPage() { return /search|find|query|[?&](q|s|query|search|keyword|term)=/i.test(location.pathname + location.search); }
  function resultLinks() {
    const found = title ? matchedItems() : [];
    if (found.length) return found.map((item) => item.el);
    if (!searchPage()) return [];
    const pool = shop.results ? q(shop.results) : [];
    return (pool.length ? pool : productLinks()).filter((el) => shown(el) && !inMenus(el)).slice(0, 60);
  }
  function editionEls(buy) {
    const pool = [...q(shop.editions || CORE_PARTS.editions), ...q("button, a[href], [role='button']").filter((el) => EDITION.test(label(el)) && label(el).length <= 40)];
    const out = [];
    for (const el of pool) {
      if (!shown(el) || inMenus(el) || out.includes(el) || el === buy) continue;
      const group = el.closest("fieldset, [role='radiogroup'], [class*='edition' i], [class*='variant' i], [class*='option' i]") || el.parentElement;
      const words = label(el) + " " + (group ? (group.getAttribute("aria-label") || group.className || "") : "");
      if (el.tagName === "SELECT" ? !EDITION.test(el.textContent || "") : !EDITION.test(words)) continue;
      out.push(el);
    }
    return out.slice(0, 12);
  }
  function parts() {
    const buy = worded(coreBuys);
    return {
      search: q(shop.search || CORE_PARTS.search).filter((el) => shown(el) && isTextBox(el)).slice(0, 1),
      results: resultLinks(),
      editions: editionEls(buy[0]),
      basket: q(shop.basket || CORE_PARTS.basket).filter(shown).slice(0, 1),
      buy: buy.slice(0, 2),
      pay: worded(corePays).slice(0, 1),
    };
  }
  // A box laid over the page (a dialog, an age check): its links are the stops until it's gone.
  function overlay() {
    for (const el of q("dialog[open], [role='dialog'], [aria-modal='true']")) {
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height >= innerWidth * innerHeight * 0.2) return el;
    }
    return null;
  }
  // The stops, each with its group; null: the ring visits every link (X's choice, or no parts found here).
  function stops() {
    if (every) return null;
    const box = overlay();
    if (box) return candidates().filter(([el]) => inside(el, box)).map(([el]) => [el, "box"]);
    return coreStopsFrom(parts(), false);
  }
  // The nearest stop the pressed way, inside the same group first (shop_site.js: coreNextStop). None that way: null, and the
  // arrow scrolls the page as usual.
  function nextStop(list, dx, dy) {
    const from = focused && focused.isConnected ? focused.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
    return coreNextStop(list.map(([el, kind]) => [el, kind, el.getBoundingClientRect()]), focused, from, dx, dy);
  }
  // 3.5.0's way: the nearest link in view the pressed way.
  function next(dx, dy) {
    const list = stops();
    if (list) return nextStop(list, dx, dy);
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
    const behavior = reduce ? "auto" : "smooth";
    if (isTextBox(el)) {
      // Core's keyboard opens at the bottom of the screen for a text box (Windows' focus): the box goes to the top part.
      const by = coreKeyboardScroll(r0, innerHeight);
      if (by) scrollBy({ top: by, behavior });
    } else if (scroll && (r0.top < 60 || r0.bottom > innerHeight - 60)) el.scrollIntoView({ block: "center", behavior });
    place();
    point(el.getBoundingClientRect());
    setTimeout(() => { place(); if (focused === el) point(el.getBoundingClientRect()); }, reduce ? 0 : 320); // after a smooth scroll
  }
  function typing() {
    const el = document.activeElement;
    return !!el && (el.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(button|submit|checkbox|radio|reset)$/i.test(el.type || "")));
  }
  // A text box's own list of suggestions is open: Up and Down are the shop's there.
  function suggesting(el) {
    if (el.getAttribute("aria-expanded") === "true") return true;
    return q("[role='listbox']").some(shown);
  }
  // Where the ring starts once the page is ready: the shop's Buy, else its checkout, else the first result (never a text box:
  // that would bring the keyboard up by itself).
  function start() {
    if (moved || prompt || sheet || typing()) return;
    const p = parts();
    const el = p.buy[0] || p.pay[0] || p.results[0];
    if (el) show(el, false);
  }
  // Once the page is ready, and again a moment later for shops that draw their page after it loads.
  const ready = () => { setTimeout(start, 600); setTimeout(start, 1800); };
  if (document.readyState === "complete") ready(); else addEventListener("load", ready, { once: true });

  // ---- Core 4.0.0 (item 9): finding the game on the search Core opened --------------------------------------------------
  // A link's names: its own label, a heading in it, its picture's words, its first line, and its card's heading.
  function namesOf(el) {
    const out = [el.getAttribute("aria-label"), el.getAttribute("title")];
    const heading = el.querySelector("h1, h2, h3, h4, h5, [class*='title' i], [class*='name' i]");
    if (heading) out.push(heading.textContent);
    const picture = el.querySelector("img[alt]");
    if (picture) out.push(picture.getAttribute("alt"));
    out.push(String(el.innerText || el.textContent || "").split("\n").map((line) => line.trim()).find(Boolean));
    const card = el.closest("li, article, [class*='card' i], [class*='item' i], [class*='product' i], [class*='tile' i]");
    const cardHeading = card && card.querySelector("h1, h2, h3, h4, h5, [class*='title' i], [class*='name' i]");
    if (cardHeading) out.push(cardHeading.textContent);
    return out.filter((name) => name && String(name).trim()).map((name) => String(name).replace(/\s+/g, " ").trim().slice(0, 160));
  }
  // The best of a link's names for the game.
  function nameFor(el) {
    const names = namesOf(el);
    return names.find((name) => coreSameGame(title, name) === "exact") || names.find((name) => coreSameGame(title, name)) || names[0] || "";
  }
  // Links to pages of this shop that can be a game's page, outside the shop's menus.
  function productLinks() {
    const out = [];
    for (const a of q("a[href]")) {
      let url;
      try { url = new URL(a.getAttribute("href"), location.href); } catch { continue; }
      if (url.protocol !== "https:" || coreSite(url.hostname) !== site || !coreProductPath(url.hostname, url.pathname)) continue;
      if (!shown(a) || inMenus(a)) continue;
      out.push(a);
    }
    return out;
  }
  function itemsFrom(elements) {
    const out = [];
    for (const node of elements) {
      const a = node.matches && node.matches("a[href]") ? node : node.closest && node.closest("a[href]") || node.querySelector && node.querySelector("a[href]");
      if (!a || !shown(a) || inMenus(a)) continue;
      let url;
      try { url = new URL(a.getAttribute("href"), location.href); } catch { continue; }
      if (url.protocol !== "https:" || coreSite(url.hostname) !== site || !coreProductPath(url.hostname, url.pathname)) continue;
      out.push({ href: url.href, name: nameFor(a), el: a });
    }
    return out;
  }
  function answerNow() {
    const pool = shop.results ? q(shop.results) : [];
    let answer = pool.length ? coreFindAnswer(title, itemsFrom(pool)) : { kind: "none", count: 0, first: null };
    if (answer.kind === "none") answer = coreFindAnswer(title, itemsFrom(productLinks()));
    return answer;
  }
  function matchedItems() {
    const answer = answerNow();
    return answer.first ? itemsFrom(productLinks()).filter((item) => coreSameGame(title, item.name)) : [];
  }
  // Some shops send a search with one result straight to the game's page.
  function gamePage() {
    return q("h1").some((h) => shown(h) && coreSameGame(title, h.textContent) === "exact") && worded(coreBuys).length > 0;
  }
  let finding = 0;
  function find(ask) {
    const wanted = String((ask && ask.title) || "").slice(0, 200);
    if (!wanted || finding) return;
    title = wanted;
    const began = Date.now();
    let last = "", same = 0;
    // Looked for every 400 ms until the list has stayed the same for over a second, or 9 s at most (results often arrive
    // after the page itself: 3.5.0's hidden test looked too soon).
    finding = setInterval(() => {
      if (gamePage()) { clearInterval(finding); tell("find:here"); setTimeout(start, 300); return; }
      const answer = answerNow();
      const key = `${answer.kind}:${answer.count}:${answer.href || ""}`;
      same = key === last ? same + 1 : 0;
      last = key;
      if (!(answer.kind !== "none" && same >= 3) && Date.now() - began < 9000) return;
      clearInterval(finding);
      if (answer.kind === "one") tell(`find:one:${answer.href}`);
      else if (answer.kind === "many") { tell(`find:many:${answer.count}`); if (answer.first && !moved) show(answer.first.el); }
      else tell("find:none");
    }, 400);
  }

  // ---- Core 4.0.0 (item 11): L2 / R2 and Go to Buy -----------------------------------------------------------------------
  let lastJump = 0;
  function jump(direction) {
    const now = Date.now();
    if (now - lastJump < 180 || prompt || sheet) return; // the same press can arrive twice (Rust and the page)
    lastJump = now;
    const order = coreJumpOrder(parts());
    if (!order.length) return;
    const at = coreJumpTo(order.length, order.findIndex((el) => focused && (el === focused || el.contains(focused))), direction);
    moved = true;
    show(order[at]);
  }
  // Start: the ring onto the shop's own Buy button (or, in the basket, its checkout). It never presses it.
  function goBuy() {
    const el = coreBuyTarget(parts());
    if (!el) { tell("say:no-buy"); return; }
    moved = true;
    show(el);
    tell("say:to-buy");
  }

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

  // Core 3.5.0 (items 17 and 18), 4.0.0 (item 11): X's sheet for this shop.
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
      <button type="button" class="opt" data-do="every"><b>Visit every link <i>${every ? "On" : "Off"}</i></b>
        <span>${every ? "Back to search, editions, basket and Buy." : "The ring stops at every link, not only where it matters."}</span></button>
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
    if (what === "every") { every = !every; moved = true; }
    else if (what === "edge") tell("edge");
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
  let lastPage = 0;
  function page(direction) {
    const now = Date.now();
    if (prompt || sheet || now - lastPage < 180) return; // the same press can arrive twice (Rust and the page)
    lastPage = now;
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
    const stop = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    if (prompt) {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") { choose(event.key === "ArrowLeft" ? 0 : 1); stop(); }
      else if (event.key === "Enter") { answer(choice); stop(); }
      else if (event.key === "Escape") { answer(1); stop(); }
      return;
    }
    if (sheet) {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") chooseRow(choice + (event.key === "ArrowUp" ? -1 : 1));
      else if (event.key === "Enter") pick(choice);
      else if (event.key === "Escape" || event.key === "ArrowLeft") closeSheet();
      stop();
      return;
    }
    // When WebView2 hands the bumpers and triggers to the page instead of to Core (Rust), they still page and jump.
    if (event.key === "BrowserBack" || event.key === "BrowserForward") { page(event.key === "BrowserBack" ? -1 : 1); stop(); return; }
    if (event.key === "AudioVolumeDown" || event.key === "AudioVolumeUp") { jump(event.key === "AudioVolumeDown" ? -1 : 1); stop(); return; }
    // Start (Enter from Core's controller) outside a text box: Go to Buy. In a text box, Enter is the keyboard's own.
    if (event.key === "Enter" && !typing() && !event.altKey && !event.ctrlKey && !event.metaKey) { goBuy(); stop(); return; }
    const d = dirs[event.key];
    if (!d || event.altKey || event.ctrlKey || event.metaKey) return;
    if (typing()) {
      // Up and Down leave a single-line text box (unless its own suggestions are open); Left and Right stay in the words.
      const el = document.activeElement;
      if (d[0] !== 0 || el.tagName !== "INPUT" || suggesting(el)) return;
      try { el.blur(); } catch {}
    }
    moved = true;
    const el = next(d[0], d[1]);
    if (!el) return; // nothing that way: the arrow scrolls the page as usual
    stop();
    show(el);
  }, true);
  addEventListener("scroll", () => { if (focused && ring) place(); }, { passive: true, capture: true });
  addEventListener("pointerdown", (event) => { if (event.isTrusted && event.button === 0 && ring && !prompt && !sheet) { ring.classList.remove("on"); moved = true; } }, true);
  // A text box he points at himself: kept in the top part too, so the keyboard sits beside it.
  addEventListener("focusin", (event) => {
    const el = event.target;
    if (!event.isTrusted || !isTextBox(el) || focused === el) return;
    const by = coreKeyboardScroll(el.getBoundingClientRect(), innerHeight);
    if (by) scrollBy({ top: by, behavior: reduce ? "auto" : "smooth" });
  }, true);
  // X on the controller arrives as a right click: this shop's options.
  addEventListener("contextmenu", (event) => {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!prompt) { if (sheet) closeSheet(); else openSheet(); }
  }, true);

  // Core 3.5.0 (item 17): one line in Core's log once autoconsent has answered a cookie prompt here (its own record, read in
  // this page; nothing of the prompt is sent but the prompt maker's short name and the result). Core 4.0.0 (item 10): and how
  // many cookie boxes shop_cookies.js hid from the first frame.
  let cookieTold = false, hidTold = false;
  const cookieWatch = setInterval(() => {
    const hid = Number(window.__coreCookieHid) || 0;
    if (!hidTold && hid > 0) { hidTold = true; tell(`hid:${Math.min(hid, 999)}`); }
    const record = window.autoconsentStandalone;
    if (cookieTold || !record || !Array.isArray(record.messages)) return;
    const done = record.messages.find((m) => m && (m.type === "optOutResult" || m.type === "autoconsentDone"));
    if (!done) return;
    cookieTold = true;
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
    // Core 4.0.0: L2 / R2 (Rust), the search Core opened (Rust, after the page loads).
    jump,
    find,
  };
}
