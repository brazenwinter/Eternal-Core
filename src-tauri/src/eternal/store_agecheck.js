// Core 3.1.0 (T5, 3.0.0 tour: "When opening up steam link controller not working well and couldn't select birth date to
// even get to store page"). Runs in Core's Steam store window (store_window.rs) on Steam's age check page only.
// The controller's d-pad reaches the page as arrow keys (the Browser scope) and A as a click, Start as Enter:
// - Up and Down move the focus ring between day, month, year and "View page";
// - Left and Right change the focused day, month or year by one;
// - A (a click on nothing in particular) or Enter steps on to the next field, and on "View page" opens it.
// He picks his own date. Core never fills it in, never keeps a date, never reads it back: the fields change only in
// answer to his presses, and Steam itself remembers what he chose (its own cookie in Core's Steam profile).
(() => {
  if (location.hostname !== "store.steampowered.com" || !/^\/agecheck\//.test(location.pathname)) return;
  const start = () => {
    const pick = (...selectors) => selectors.map((selector) => document.querySelector(selector)).find(Boolean) || null;
    const day = pick("#ageDay", "select[name=ageDay]");
    const month = pick("#ageMonth", "select[name=ageMonth]");
    const year = pick("#ageYear", "select[name=ageYear]");
    const view = pick("#view_product_page_btn", ".agegate_text_container a.btnv6_blue_hoverfade", "a.btnv6_blue_hoverfade");
    const fields = [day, month, year, view].filter(Boolean);
    if (fields.length < 2 || window.__coreAgeCheck) return;
    window.__coreAgeCheck = true;
    let at = 0;
    const ring = document.createElement("style");
    ring.textContent = "[data-core-age-focus]{outline:3px solid #E0314A!important;outline-offset:4px!important;border-radius:6px}"
      + "[data-core-age-focus]::after{content:'';display:block}";
    document.head.append(ring);
    const show = () => {
      fields.forEach((field, index) => {
        if (index === at) field.setAttribute("data-core-age-focus", ""); else field.removeAttribute("data-core-age-focus");
      });
      try { fields[at].focus({ preventScroll: false }); } catch { /* not focusable */ }
      fields[at].scrollIntoView?.({ block: "center" });
    };
    const isSelect = (field) => field && field.tagName === "SELECT";
    const change = (side) => {
      const field = fields[at];
      if (!isSelect(field)) return;
      const next = Math.max(0, Math.min(field.options.length - 1, field.selectedIndex + side));
      if (next === field.selectedIndex) return;
      field.selectedIndex = next;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const press = () => {
      const field = fields[at];
      if (field === view) { view.click(); return; }
      at = Math.min(fields.length - 1, at + 1);
      show();
    };
    document.addEventListener("keydown", (event) => {
      const key = event.key;
      if (key === "ArrowUp" || key === "ArrowDown") { at = Math.max(0, Math.min(fields.length - 1, at + (key === "ArrowDown" ? 1 : -1))); }
      else if (key === "ArrowLeft" || key === "ArrowRight") { change(key === "ArrowRight" ? 1 : -1); }
      else if (key === "Enter") { press(); }
      else return;
      event.preventDefault();
      event.stopPropagation();
      show();
    }, true);
    // A is a click where the pointer is: away from the page's own fields, it acts on the focused one instead.
    document.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      const target = event.target;
      if (fields.some((field) => field === target || field.contains(target))) {
        const index = fields.findIndex((field) => field === target || field.contains(target));
        if (index >= 0) { at = index; show(); }
        return;
      }
      // A link or button of Steam's own (Cancel, the store's menu) keeps its click; only a click on nothing acts here.
      if (target instanceof Element && target.closest("a, button, input, select, label, [role=button]")) return;
      event.preventDefault();
      event.stopPropagation();
      press();
    }, true);
    show();
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", start, { once: true }); else start();
})();
