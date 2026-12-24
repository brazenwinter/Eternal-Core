// Core 3.2.0 (3.1.0 tour B2, board Tour31Shop's key step). Runs once in Core's Steam store window on Steam's own "Activate a
// Product on Steam" page, after store_window.rs put the key here in place of __CORE_KEY__ (letters, digits and dashes only,
// checked in Rust). What it does, and nothing more:
// - fills the "Product code" field with the key (so the key is never in the page's address or the window's history);
// - never ticks Steam's agreement and never presses Continue: he does both himself;
// - watches for Steam's answer. A refused key gets Core's own panel with a plain reason that stays until he presses OK;
//   Core never tries again (Steam locks activation after failed tries). The answer, never the key, goes to
//   window.__coreKeyState for Core's log.
(() => {
  if (location.hostname !== "store.steampowered.com" || !/^\/account\/registerkey/.test(location.pathname)) return;
  const key = "__CORE_KEY__";
  const state = (next) => { window.__coreKeyState = Object.assign({}, window.__coreKeyState || {}, next); };
  const field = document.querySelector("#product_key, input[name=product_key]");
  if (!field) { state({ step: "no-field" }); return; }
  if (key && !window.__coreKeyFilled) {
    window.__coreKeyFilled = true;
    field.value = key;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    field.scrollIntoView?.({ block: "center" });
    state({ step: "filled" });
  }
  if (window.__coreKeyWatch) return;
  window.__coreKeyWatch = true;

  // Steam's words → Core's plain reason and what to do next. Steam's own words are shown when none fits.
  const REASONS = [
    [/different steam account|already been activated|already activated/i, "already-used", "It was already activated on another account.", "Ask the shop for a replacement from your order page."],
    [/already own|already owns/i, "owned", "You already own it on this account.", "Nothing to do: it's in your library."],
    [/too many|recent activation attempts|try again later/i, "too-many", "Steam has paused activations after too many tries.", "Wait an hour, then try once."],
    [/region|country|not available in your/i, "region", "This key is for another region.", "Ask the shop for a key that works where you are."],
    [/requires ownership|base game|own the base/i, "needs-base", "It needs the base game first.", "Get the game itself, then activate this one."],
    [/not valid|invalid|isn't valid|is not a valid/i, "invalid", "Steam says the key isn't valid.", "Check it against your order page, then try once more."],
  ];
  // The Steam words the panel was last shown for: a refusal is shown once, and again only after Steam's answer changes.
  let shownFor = "";
  const panel = (words, reason, next) => {
    if (shownFor === words || document.querySelector("#core-key-card")) return;
    shownFor = words;
    const style = document.createElement("style");
    style.textContent = [
      "#core-key-dim{position:fixed;inset:0;z-index:2147483646;background:rgb(0 0 0 / .6)}",
      "#core-key-card{position:fixed;z-index:2147483647;left:50%;top:50%;transform:translate(-50%,-50%);width:min(46rem,86vw);",
      "padding:2.25rem 2.5rem;border-radius:1.5rem;background:#0d0f12;color:#f4f4f1;font:600 1.05rem/1.4 'Segoe UI',system-ui,sans-serif;",
      "box-shadow:inset 0 0 0 1.5px rgb(245 184 75 / .55),0 30px 90px rgb(0 0 0 / .7)}",
      "#core-key-card h2{margin:0 0 .9rem;font-size:1.75rem;font-weight:700}",
      "#core-key-card p{margin:.35rem 0}#core-key-card .dim{color:rgb(244 244 241 / .72)}#core-key-card .low{color:rgb(244 244 241 / .5);font-size:.95rem;margin-top:1rem}",
      "#core-key-ok{margin-top:1.5rem;min-width:9rem;height:3.25rem;border:0;border-radius:.9rem;background:#f4f4f1;color:#000;font:700 1.1rem 'Segoe UI',system-ui,sans-serif;cursor:pointer}",
      "#core-key-ok:focus{outline:3px solid #E0314A;outline-offset:4px}",
    ].join("");
    const dim = document.createElement("div");
    dim.id = "core-key-dim";
    const card = document.createElement("div");
    card.id = "core-key-card";
    card.setAttribute("role", "alertdialog");
    const title = document.createElement("h2");
    title.textContent = "Steam didn't accept this key";
    const why = document.createElement("p");
    why.className = "dim";
    why.textContent = reason;
    const then = document.createElement("p");
    then.className = "dim";
    then.textContent = next;
    const never = document.createElement("p");
    never.className = "low";
    never.textContent = "Core won't try again, because Steam locks activation after failed tries.";
    const ok = document.createElement("button");
    ok.id = "core-key-ok";
    ok.type = "button";
    ok.textContent = "OK";
    const close = () => { dim.remove(); card.remove(); state({ dismissed: true }); };
    ok.addEventListener("click", close);
    card.append(title, why, then, never, ok);
    document.head.append(style);
    document.body.append(dim, card);
    try { ok.focus(); } catch { /* not focusable */ }
  };
  const visible = (node) => !!node && node.offsetParent !== null && (node.textContent || "").trim().length > 0;
  const look = () => {
    const error = document.querySelector("#error_display");
    if (visible(error)) {
      const words = (error.textContent || "").trim();
      const hit = REASONS.find(([pattern]) => pattern.test(words));
      const reason = hit ? hit[2] : words.slice(0, 240);
      const next = hit ? hit[3] : "Check the key against your order page.";
      if (shownFor !== words) state({ answer: "refused", reason: hit ? hit[1] : "other", dismissed: false });
      panel(words, reason, next);
      return;
    }
    shownFor = "";
    const receipt = document.querySelector("#receipt_form");
    if (receipt && receipt.offsetParent !== null) state({ answer: "taken" });
  };
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "class"] });
  look();
})();
