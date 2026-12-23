// Core 2.4.0 (2.3.0 tour, his Q4; his 21 Dec call, no contact with gg.deals): Core asks for no gg.deals key, in Settings ›
// Accounts or the Buy sheet; Buy's Compare key sites still opens gg.deals' page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the Buy sheet has no key prompt and keeps Compare key sites", () => {
  const buy = read("./BuySheet.tsx");
  assert.ok(!buy.includes("Add gg.deals key"));
  // Core 2.5.0: the one text prompt left is the Activate prompt's "Type the key" (a Steam key he bought), never a service key.
  const prompts = buy.match(/<TextPrompt[^>]*>/g) ?? [];
  assert.ok(prompts.every((prompt) => /title=\{t\("Steam key"\)\}/.test(prompt)), "a TextPrompt other than the Steam key's");
  // No prompt or line asks for a service's key (comments aside).
  const code = buy.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
  assert.ok(!/gg\.deals key|IsThereAnyDeal key|API key/i.test(code));
  assert.match(buy, /Compare key sites/);
  assert.match(buy, /buyAtShop\(game, "keys"\)/);
});

test("Settings › Accounts shows gg.deals only when a key is already stored, and never offers its API page", () => {
  const rows = read("../settingsRows.ts");
  assert.ok(!rows.includes("https://gg.deals/api/"));
  assert.match(rows, /\.\.\.\(ggdeals \? \[\{ kind: "button" as const, id: "core-ggdeals"/);
});
