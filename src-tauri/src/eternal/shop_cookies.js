// Core 3.5.0 (3.4.0 tour, item 17): the wrapper Core puts around DuckDuckGo's autoconsent (src-tauri/vendor/autoconsent, MPL-2.0,
// unmodified) in every frame of a shop's page. autoconsent answers a cookie prompt with the most private choice (opt out) and
// hides one that has no way to refuse; it never accepts. Not run where he allowed ads and cookie prompts for the site (X in the
// shop window): the top page's site decides, also inside the prompt's own frame. shop_window.rs fills in ALLOWED and BUNDLE.
(function (allowed) {
  "use strict";
  if (window.__coreCookies) return;
  window.__coreCookies = true;
  /*SITE*/
  try {
    let top = location.hostname;
    const ancestors = location.ancestorOrigins;
    if (ancestors && ancestors.length) top = new URL(ancestors[ancestors.length - 1]).hostname;
    if (allowed.indexOf(coreSite(top)) >= 0) return;
  } catch (error) { /* an opaque frame: treated as the shop's own */ }
  /*BUNDLE*/
})(/*ALLOWED*/);
