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
