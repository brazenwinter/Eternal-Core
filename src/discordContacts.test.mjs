import assert from "node:assert/strict";
import test from "node:test";
import { discordContacts, discordElapsed, discordPinOwner, discordSpotlight, discordWidgetPeople, mergeDiscordFaces } from "./discordContacts.ts";

const personId = "100000000000000002";
const accountId = "100000000000000001";
const dm = { id: "200000000000000003", avatar: "https://cdn.discordapp.com/avatars/" + personId + "/a.webp" };
const recentGame = { name: "Celeste", at: Date.now() - 15000 };

test("a profile can go online before the next Discord directory refresh", () => {
  const snapshot = { status: "offline", gameName: "Stale", recentGame };
  assert.equal(discordSpotlight(snapshot).title, "Celeste");
  assert.equal(discordSpotlight(snapshot, { accountId, personId, status: "online" }).playing, undefined);
  const updated = discordSpotlight(snapshot, { accountId, personId, status: "online", gameName: "Portal" });
  assert.equal(updated.playing, "Portal");
  assert.equal(updated.recent, undefined);
  assert.equal(discordSpotlight(snapshot, { accountId, personId, recentGameCleared: true }).title, undefined);
});

test("a pinned one-to-one contact retains its identity when absent from the visible list", () => {
  assert.equal(discordContacts([dm], []).enrich(dm).recipientId, personId);
  for (const other of [{ ...dm, bot: true }, { ...dm, avatar: "https://cdn.discordapp.com/embed/avatars/2.png" }]) {
    assert.equal(discordContacts([other], []).enrich(other).recipientId, undefined);
  }
  assert.equal(discordContacts([dm, { ...dm, id: "200000000000000004" }], []).enrich(dm).recipientId, undefined);
  const explicit = { ...dm, recipientId: "100000000000000003" };
  assert.equal(discordContacts([explicit], []).enrich(explicit).recipientId, explicit.recipientId);
});

test("offline activity respects privacy, ownership and freshness", () => {
  const entry = { id: personId, status: "offline", recentGame };
  const people = person => discordWidgetPeople({ accountId, people: [], friendsAll: [person] });
  assert.deepEqual(people(entry), [entry]);
  for (const props of [{ blocked: true }, { bot: true }, { request: true }, { id: accountId },
    { recentGame: { ...recentGame, at: 1 } }, { recentGame: undefined }]) {
    assert.deepEqual(people({ ...entry, ...props }), []);
  }
});

test("a pinned conversation Discord did not draw merges with the same friend's presence", () => {
  const pin = { id: "200000000000000009", name: "Alessandro", url: "https://discord.com/channels/@me/200000000000000009",
    avatar: "https://cdn.discordapp.com/embed/avatars/1.png" };
  const person = { id: personId, name: "Alessandro", status: "online", avatar: "https://cdn.discordapp.com/avatars/" + personId + "/b.png", gameName: "Hades" };
  // Before Discord says whose conversation it is, the name is enough only while a single friend has it.
  const byName = discordContacts([pin], [person]);
  assert.equal(byName.match(person)?.id, pin.id);
  assert.equal(byName.enrich(pin).recipientId, personId);
  const namesake = { id: "100000000000000007", name: "alessandro ", status: "offline" };
  assert.equal(discordContacts([pin], [person], undefined, [person, namesake]).match(person), undefined);
  assert.equal(discordContacts([pin, { ...pin, id: "200000000000000008" }], [person]).match(person), undefined);
  assert.equal(discordContacts([pin], [person], { "200000000000000008": personId }).match(person), undefined);
  // Discord says the conversation is with somebody who is not a friend: the same name is another person.
  assert.equal(discordContacts([pin], [person], undefined, [person], [pin.id]).match(person), undefined);
  const contacts = discordContacts([pin], [person], { [pin.id]: personId });
  assert.equal(contacts.match(person)?.id, pin.id);
  const merged = contacts.enrich(pin);
  assert.equal(merged.recipientId, personId);
  assert.equal(merged.avatar, person.avatar);
  assert.equal(merged.status, "online");
  assert.equal(merged.gameName, "Hades");
  // A friend listed under their conversation is matched by that conversation too.
  assert.equal(discordContacts([pin], [{ ...person, dm: pin.id }]).match(person)?.id, pin.id);
});

test("a pinned friend with Discord's default picture is one face with the live presence", () => {
  const generic = "https://cdn.discordapp.com/embed/avatars/1.png";
  const channel = "200000000000000009";
  const link = { id: channel, name: "Alessandro", url: "https://discord.com/channels/@me/" + channel, person: personId };
  // What Discord's page gives for such a friend: no user ID, only the name, the shared picture and the status.
  const row = { id: "row:people-list___1", name: "Alessandro", avatar: generic, status: "online", gameName: "Hades" };
  const faces = (state, saved = link) => {
    const pin = discordPinOwner(saved, state);
    const contacts = discordContacts([pin], discordWidgetPeople(state), state.dmOwners, state.friendsAll, state.dmOthers);
    const dm = contacts.enrich(pin);
    return mergeDiscordFaces([{ ...dm, key: "dm:" + dm.id, pinned: true, dm: dm.id, person: dm.recipientId },
      ...contacts.people.filter(person => contacts.match(person)?.id !== dm.id).map(person => ({ ...person, key: "person:" + person.id, person: person.id }))]);
  };
  const roster = { id: personId, name: "Alessandro", avatar: generic, dm: channel };
  // With Discord's list of friends, without it, and with a pin saved before the friend was known.
  for (const [state, saved] of [
    [{ accountId, people: [row], dmOwners: { [channel]: personId }, friendsAll: [roster] }],
    [{ accountId, people: [row], dmOwners: {} }],
    [{ accountId, people: [row], dmOwners: { [channel]: personId } }, { ...link, person: undefined }],
    [{ accountId, people: [{ ...row, id: personId }], dmOwners: { [channel]: personId }, friendsAll: [roster] }],
  ]) {
    const shown = faces(state, saved);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].pinned, true);
    assert.equal(shown[0].status, "online");
    assert.equal(shown[0].gameName, "Hades");
    assert.equal(shown[0].person, personId);
  }
  // Another friend with the same name keeps a face of their own.
  const namesake = { ...roster, id: "100000000000000007", dm: undefined };
  assert.equal(faces({ accountId, people: [row], dmOwners: { [channel]: personId }, friendsAll: [roster, namesake] }).length, 2);
  assert.equal(faces({ accountId, people: [row], dmOwners: { [channel]: personId }, friendsAll: [namesake] }).length, 2);
  assert.equal(faces({ accountId, people: [row, { ...row, id: "row:people-list___2" }], dmOwners: { [channel]: personId }, friendsAll: [roster] }).length, 3);
  assert.equal(faces({ accountId, people: [row, { ...roster, status: "idle" }], dmOwners: { [channel]: personId }, friendsAll: [roster] }).length, 2);
});

test("a friend who is not pinned is not listed twice either", () => {
  const row = { id: "row:people-list___1", name: "Alessandro", status: "online" };
  const friend = { id: personId, name: "Alessandro", status: "online", gameName: "Hades" };
  const people = discordWidgetPeople({ accountId, people: [row], friendsAll: [friend] });
  assert.deepEqual(people.map(person => [person.id, person.status, person.gameName]), [[personId, "online", "Hades"]]);
});

test("a pin Discord has not drawn takes its friend's presence", () => {
  const pin = { id: "200000000000000009", name: "Alessandro", person: personId };
  const live = { [personId]: { status: "idle", gameName: "Hades" } };
  const shown = discordPinOwner(pin, { accountId, dmOwners: {}, friendActivity: live });
  assert.deepEqual([shown.recipientId, shown.status, shown.gameName], [personId, "idle", "Hades"]);
  assert.equal(discordPinOwner({ ...pin, status: "online" }, { accountId, friendActivity: live }).status, "online");
  assert.equal(discordPinOwner({ ...pin, person: undefined }, { accountId, friendActivity: live }).status, undefined);
});

test("a group that shows a friend's picture never hides whose conversation the pin is", () => {
  const picture = "https://cdn.discordapp.com/avatars/" + personId + "/b.png";
  const pin = { id: "200000000000000009", name: "Alessandro", avatar: picture };
  const group = { id: "200000000000000010", name: "Alessandro, Marco", avatar: picture };
  const person = { id: personId, name: "Ale", status: "online", avatar: picture };
  const contacts = discordContacts([pin, group], [person], { [pin.id]: personId });
  assert.equal(contacts.match(person)?.id, pin.id);
  // The friend kept with the pin stands in while Discord is still loading its conversations.
  const kept = discordPinOwner({ ...pin, person: personId }, { accountId, dmOwners: {} });
  assert.equal(kept.recipientId, personId);
  assert.equal(discordContacts([kept, group], [person], {}).match(person)?.id, pin.id);
});

test("faces with the same user ID become one; names and generic avatars prove nothing", () => {
  const star = { key: "dm:2", name: "Alessandro", pinned: true, dm: "200000000000000009", person: personId,
    avatar: "https://cdn.discordapp.com/embed/avatars/1.png" };
  const live = { key: "person:" + personId, name: "Alessandro", person: personId, status: "online",
    avatar: "https://cdn.discordapp.com/avatars/" + personId + "/b.png", gameName: "Hades", gameSince: Date.now() - 60000 };
  const faces = mergeDiscordFaces([star, live]);
  assert.equal(faces.length, 1);
  assert.equal(faces[0].key, star.key);
  assert.equal(faces[0].pinned, true);
  assert.equal(faces[0].avatar, live.avatar);
  assert.equal(faces[0].status, "online");
  assert.equal(faces[0].gameName, "Hades");
  assert.equal(mergeDiscordFaces([{ ...star, person: undefined }, live]).length, 2);
  assert.equal(mergeDiscordFaces([{ ...star, person: undefined }, { ...star, key: "dm:3", person: undefined }]).length, 2);
});

test("a live game keeps its start, console and Discord icon; nothing invented", () => {
  const icon = "https://cdn.discordapp.com/app-icons/" + personId + "/0123456789abcdef0123456789abcdef.png?size=64";
  const since = Date.now() - 25 * 60000;
  const spot = discordSpotlight({ status: "online", gameName: "Forza Horizon 5", gameSince: since, gamePlatform: "xbox", gameIcon: icon });
  assert.equal(spot.playing, "Forza Horizon 5");
  assert.equal(spot.since, since);
  assert.equal(spot.platform, "xbox");
  assert.equal(spot.icon, icon);
  assert.deepEqual(discordElapsed(since), { hours: 0, minutes: 25 });
  assert.deepEqual(discordElapsed(Date.now() - 100 * 60000), { hours: 1, minutes: 40 });
  const odd = discordSpotlight({ status: "online", gameName: "X", gameSince: Date.now() + 3600000, gameIcon: "https://evil.example/x.png" });
  assert.equal(odd.since, undefined);
  assert.equal(odd.icon, undefined);
  assert.equal(discordSpotlight({ status: "offline", gameName: "X" }).playing, undefined);
  const recent = discordSpotlight({ status: "offline", recentGame: { ...recentGame, icon } });
  assert.equal(recent.recent?.name, "Celeste");
  assert.equal(recent.icon, icon);
});
