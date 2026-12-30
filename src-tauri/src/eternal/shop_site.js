// Core 3.5.0 (3.4.0 tour, item 17): a page's site, for the shop window's per-site switch "Ads and cookie prompts". The same rule
// as site_of in shop_window.rs (src/eternal/shops/shopAddons.test.mjs checks both against one list): the last two labels of the
// host, three where the second-last is a country's co/com/net/org/gov/ac/edu (shop.co.uk), "www." and a trailing dot dropped.
function coreSite(host) {
  host = String(host || "").toLowerCase().replace(/\.$/, "");
  if (!host || /^[\d.]+$/.test(host) || host.indexOf(":") >= 0) return host;
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  const tld = parts[parts.length - 1];
  const second = parts[parts.length - 2];
  const keep = tld.length === 2 && /^(co|com|net|org|gov|ac|edu)$/.test(second) ? 3 : 2;
  return parts.slice(-keep).join(".");
}

// Core 4.0.0 (3.5.0 tour, items 9 and 11; drawing 69): each shop's parts, one line each, so a shop that changes its page is a
// one-line fix. product: what the address (path) of a game's own page looks like there. results, search, basket, editions:
// where those parts are on the page (CSS). A part a line leaves out, or that finds nothing on the page, falls back to Core's
// general reading below; on a page where Core finds no parts at all the ring works as in 3.5.0 (every link). From the shops'
// addresses as Core knows them; to prove on his PC, shop by shop (the log says what each search found).
const CORE_SHOPS = {
  "humblebundle.com":   { product: /^\/store\/[\w-]+\/?$/, results: "a.entity-link, a[href^='/store/']" },
  "greenmangaming.com": { product: /^\/games\/[\w-]+\/?$/, results: "a[href^='/games/']" },
  "fanatical.com":      { product: /^\/[a-z]{2}\/(game|dlc|bundle)\/[\w-]+\/?$/, results: "a.faux-block-link__overlay-link, a[href*='/game/']" },
  "gamesplanet.com":    { product: /^\/game\/[\w-]+--\d+/, results: "a[href^='/game/']" },
  "wingamestore.com":   { product: /^\/product\/\d+\/[\w-]+\/?$/, results: "a[href^='/product/']" },
  "indiegala.com":      { product: /^\/store\/game\/[\w-]+\/\d+\/?$/, results: "a[href^='/store/game/']" },
  "allyouplay.com":     { product: /^\/[a-z]{2}\/[\w-]+-\d+\/?$/ },
  "gamersgate.com":     { product: /^\/product\/[\w-]+\/?$/, results: "a[href^='/product/']" },
  "dreamgame.com":      { product: /^\/[a-z]{2}\/[\w-]+\/?$/ },
  "gamebillet.com":     { product: /^\/[\w-]+\/?$/, results: ".product-item a, .item-box a" },
  "joybuggy.com":       { product: /^\/products?\/[\w-]+\/?$/ },
  "newegg.com":         { product: /\/p\/[\w-]+/, results: "a.item-title" },
  "nuuvem.com":         { product: /\/item\/[\w-]+\/?$/, results: "a[href*='/item/']" },
  "planetplay.com":     { product: /\/store\/[\w-]+\/[\w-]+\/?$/ },
  "dlgamer.com":        { product: /\/games\/buy-[\w-]+-\d+/, results: "a[href*='/games/buy-']" },
  "macgamestore.com":   { product: /^\/product\/\d+\/[\w-]+\/?$/, results: "a[href^='/product/']" },
};

// Core 4.0.0: the general reading, for every shop and for any part a shop's line leaves out.
const CORE_PARTS = {
  search: "input[type='search'], input[role='searchbox'], [role='searchbox'], input[name='q'], input[name='query'], input[name='search'], " +
    "input[name='s'], input[name='keyword'], input[name='term'], input[placeholder*='earch' i], input[aria-label*='earch' i]",
  basket: "a[href*='cart' i], a[href*='basket' i], a[href*='/bag' i], [aria-label*='cart' i], [aria-label*='basket' i], [data-testid*='cart' i]",
  editions: "[role='radio'], input[type='radio'], select, [aria-pressed], [class*='edition' i] button, [class*='edition' i] a, [data-edition]",
};
// The shop's own button that buys or adds to the basket, and the one that goes on to pay, by their words (a few languages).
const CORE_BUY = /(add to (cart|basket|bag)|buy( now)?\b|purchase|pre-?order|in den warenkorb|jetzt kaufen|kaufen|comprar|acheter|ajouter au panier|aggiungi al carrello)/i;
const CORE_PAY = /(checkout|check out|proceed to (payment|checkout)|continue to (payment|checkout)|place order|pay now|zur kasse|finalizar|passer la commande)/i;
// Addresses that are never a game's page.
const CORE_NOT_GAME = /\/(search|cart|basket|bag|checkout|login|signin|sign-in|register|account|help|support|faq|blog|news|category|categories|genres?|tags?|platforms?|publishers?|developers?|wishlist|gift-?cards?|about|contact|terms|privacy|cookies?)(\/|$)/i;

function coreShop(host) { return CORE_SHOPS[coreSite(host)] || {}; }

// A name's words, for comparing a game's name with a link's: marks, case and punctuation gone, & as "and", and the shop's own
// words after the name ("PC", "Steam key", "Global", "Standard Edition") dropped.
const CORE_NOISE = new Set(["pc", "steam", "key", "cd", "global", "worldwide", "ww", "row", "eu", "na", "us", "digital", "download", "code", "windows", "win"]);
function coreWords(text) {
  let words = String(text || "").replace(/[\u2122\u00ae\u00a9]/g, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, " and ").replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  for (;;) {
    const n = words.length;
    if (n > 1 && CORE_NOISE.has(words[n - 1])) { words = words.slice(0, -1); continue; }
    if (n > 2 && words[n - 1] === "edition" && words[n - 2] === "standard") { words = words.slice(0, -2); continue; }
    return words;
  }
}

// Whether a link's name is the game: "exact" (the same words), "near" (every word of the game and a few more), or null.
function coreSameGame(title, name) {
  const want = coreWords(title), have = coreWords(name);
  if (!want.length || !have.length) return null;
  if (want.join(" ") === have.join(" ")) return "exact";
  const set = new Set(have);
  if (want.every((word) => set.has(word)) && have.length <= want.length + 4) return "near";
  return null;
}

// Core 4.0.0 (item 9): from a search page's links ({ href, name }), what Core does: exactly one page whose name is the game's
// opens ("one"); several, or only near names, stay for him to pick ("many"); nothing is "none". The same page linked twice (a
// picture and a name) counts once.
function coreFindAnswer(title, items) {
  const exact = new Map(), near = new Map();
  for (const item of items || []) {
    if (!item || !item.href) continue;
    const kind = coreSameGame(title, item.name);
    if (!kind) continue;
    const key = String(item.href).replace(/[?#].*$/, "").replace(/\/$/, "").toLowerCase();
    if (kind === "exact") { if (!exact.has(key)) exact.set(key, item); }
    else if (!near.has(key)) near.set(key, item);
  }
  for (const key of exact.keys()) near.delete(key);
  const first = (map) => map.values().next().value;
  if (exact.size === 1) return { kind: "one", href: first(exact).href, count: 1, first: first(exact) };
  if (exact.size > 1) return { kind: "many", count: exact.size, first: first(exact) };
  if (near.size) return { kind: "many", count: near.size, first: first(near) };
  return { kind: "none", count: 0, first: null };
}

// Whether an address (its path) at a shop can be a game's page: the shop's own pattern when it has one, else any page that isn't
// search, basket, account, help and the like.
function coreProductPath(host, path) {
  const shop = coreShop(host);
  if (shop.product instanceof RegExp) return shop.product.test(path) && !CORE_NOT_GAME.test(path);
  return path.length > 1 && !CORE_NOT_GAME.test(path);
}

// ---- Core 4.0.0 (item 11): the ring's choices, kept apart from the page so they can be checked (shopView.test.mjs) ----------
// The order of the stops on a page: search, basket, results, editions, buy, pay (each element once). null: no part found, and
// the ring visits every link (3.5.0's way); also when X's sheet asked for every link.
function coreStopsFrom(parts, every) {
  if (every || !parts) return null;
  const out = [];
  for (const kind of ["search", "basket", "results", "editions", "buy", "pay"]) {
    for (const el of parts[kind] || []) if (el && !out.some(([seen]) => seen === el)) out.push([el, kind]);
  }
  return out.length ? out : null;
}
// The nearest stop the pressed way (dx, dy), weighing distance across the way twice as much as along it; inside the same group
// first (another edition, another result). list: [[item, kind, rect]]; from: the ringed item's rect (or the middle of the view).
// null: nothing lies that way, and the arrow scrolls the page as usual.
function coreNextStop(list, current, from, dx, dy) {
  const fx = from.left + from.width / 2, fy = from.top + from.height / 2;
  const mine = list.find(([item]) => item === current);
  const group = mine && (mine[1] === "results" || mine[1] === "editions") ? mine[1] : null;
  let best = null, score = Infinity, same = null, scoreSame = Infinity;
  for (const [item, kind, r] of list) {
    if (item === current) continue;
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const along = (x - fx) * dx + (y - fy) * dy;
    if (along <= 2) continue;
    const across = Math.abs((x - fx) * dy) + Math.abs((y - fy) * dx);
    const s = along + across * 2;
    if (s < score) { score = s; best = item; }
    if (group && kind === group && s < scoreSame) { scoreSame = s; same = item; }
  }
  return same || best;
}
// L2 / R2: search, the game (its Buy button, else the first result, else checkout) and the basket, in turn.
function coreJumpOrder(parts) {
  return [parts.search && parts.search[0], (parts.buy && parts.buy[0]) || (parts.results && parts.results[0]) || (parts.pay && parts.pay[0]),
    parts.basket && parts.basket[0]].filter(Boolean);
}
// The next of those from where the ring is (at: its place in the order, -1 when it's elsewhere).
function coreJumpTo(count, at, direction) {
  if (!count) return -1;
  if (at < 0) return direction > 0 ? 0 : count - 1;
  return (at + direction + count) % count;
}
// Go to Buy (Start): the shop's own Buy button, else (in the basket) its checkout. null: none on this page.
function coreBuyTarget(parts) { return (parts.buy && parts.buy[0]) || (parts.pay && parts.pay[0]) || null; }
// Core's keyboard opens over the bottom half of the screen for a text box: how far to scroll so the box sits in the top part
// (beside the keyboard, never under it). 0: it's there already.
function coreKeyboardScroll(rect, height) {
  if (rect.top >= 8 && rect.bottom <= height * 0.42) return 0;
  return Math.round(rect.top - height * 0.18);
}
// Whether a button's words buy, or go on to pay (a short label only: a paragraph that mentions buying is no button).
function coreBuys(text) { return !!text && text.length <= 40 && CORE_BUY.test(text) && !CORE_PAY.test(text); }
function corePays(text) { return !!text && text.length <= 40 && CORE_PAY.test(text); }
