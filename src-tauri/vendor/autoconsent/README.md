# autoconsent (DuckDuckGo), vendored unmodified

- What: `dist/autoconsent.standalone.js` from the npm package `@duckduckgo/autoconsent` 19.6.0
  (https://github.com/duckduckgo/autoconsent), Mozilla Public License 2.0 (LICENSE in this folder).
- Package checked against npm's own record: sha512 `ekdHBORxcy5V8/9V0LklIjlESlMNgDzowkuEvBaMuINwJ+MpjMgdMUiu/8PJVKv8VaB41O7TskCP2169qAbxZQ==`.
  File SHA-256: `1936ccf9d8259889a1ad90e9c4a34bb1ec71313eb648b1b7dc671ec96e9e4096`
  (src/eternal/shops/shopAddons.test.mjs checks it, so the file can't change without this note).
- Why: Core 3.5.0 (3.4.0 tour, item 17). Core's shop window (src-tauri/src/eternal/shop_window.rs) runs it in every frame of a
  shop's page with its own defaults: answer a cookie prompt with the most private choice (opt out), hide a prompt that has no
  way to refuse; never "accept all". It is not run on a site where he allowed ads and cookie prompts (X in the shop window).
- Its source is the npm package above (its `standalone/content.ts` and `lib/`); MPL 2.0 lets it ship inside Core (GPL 3)
  unmodified, with its licence. To update: replace the file from a newer package, then the SHA-256 here and in the test.
