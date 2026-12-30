// Core 3.5.0 (3.4.0 tour, item 17): the wrapper Core puts around DuckDuckGo's autoconsent (src-tauri/vendor/autoconsent, MPL-2.0,
// unmodified) in every frame of a shop's page. autoconsent answers a cookie prompt with the most private choice (opt out) and
// hides one that has no way to refuse; it never accepts. Not run where he allowed ads and cookie prompts for the site (X in the
// shop window): the top page's site decides, also inside the prompt's own frame. shop_window.rs fills in ALLOWED and BUNDLE.
// Core 4.0.0 (3.5.0 tour, item 10: "Ad blocker and cookie prompt should go away"): the usual cookie boxes are hidden from the
// first frame, before the page draws them, while autoconsent refuses them underneath (it clicks the box's own refuse button,
// which still works in a box that can't be seen). autoconsent's own early hiding gives up after two seconds; this doesn't. When
// such a box had stopped the page from scrolling, the page scrolls again. The top frame counts what it hid, for Core's log.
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
  try {
    // The common makers' boxes (OneTrust, Cookiebot, Usercentrics, Didomi, Quantcast, TrustArc, Sourcepoint, CookieYes,
    // Complianz, Osano, Iubenda, Klaro, Termly, Cookie Notice, Cookie Law Info, Shopify's banner) and plainly named ones.
    const BOXES = ["#onetrust-banner-sdk", "#onetrust-consent-sdk .onetrust-pc-dark-filter", "#CybotCookiebotDialog", "#CybotCookiebotDialogBodyUnderlay",
      "#usercentrics-root", "#usercentrics-cmp-ui", "#didomi-host", "#didomi-popup", ".qc-cmp2-container", "#qc-cmp2-container", "#truste-consent-track",
      ".truste_overlay", "[id^='sp_message_container_']", ".cky-consent-container", ".cky-overlay", "#cmplz-cookiebanner-container", ".osano-cm-window",
      "#iubenda-cs-banner", ".klaro .cookie-modal", ".klaro .cookie-notice", "#termly-code-snippet-support", "#cookie-notice", "#cookie-law-info-bar",
      "#shopify-pc__banner", ".cc-window", ".cc-banner", "#cookie-banner", "#cookieBanner", "#cookie-consent", "#cookieConsent", ".cookie-banner",
      ".cookie-consent", ".cookie-consent-banner", "[aria-label='cookieconsent']", "[data-testid='cookie-banner']"];
    const style = document.createElement("style");
    style.setAttribute("data-core", "cookie-boxes");
    style.textContent = `${BOXES.join(",")}{opacity:0!important;pointer-events:none!important;z-index:-1!important}`;
    (document.head || document.documentElement).appendChild(style);
    const hidden = () => {
      let count = 0;
      for (const selector of BOXES) { try { count += document.querySelectorAll(selector).length; } catch (error) { /* a selector this page can't read */ } }
      return count;
    };
    const look = () => {
      const count = hidden();
      if (!count) return;
      if (window.top === window) window.__coreCookieHid = count;
      // A box that locked the page's scroll: only the page's own lock goes, nothing else of its style.
      for (const el of [document.documentElement, document.body]) {
        if (el && getComputedStyle(el).overflowY === "hidden") el.style.setProperty("overflow-y", "auto", "important");
      }
    };
    setTimeout(look, 1500);
    setTimeout(look, 5000);
  } catch (error) { /* a frame without a page to hide anything in */ }
  /*BUNDLE*/
})(/*ALLOWED*/);
