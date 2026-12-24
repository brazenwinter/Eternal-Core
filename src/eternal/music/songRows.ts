// Core 3.1.0 (U2, 3.0.0 tour: "Need more selections in options menu on full player", "All options menus across music are
// mostly empty", "Player options needs more options"; board Tour30Music): which rows a song's X sheet has, in three
// groups, and which of them can't work for this song and why. The same set on the full player, the player bar, an Up
// next song and a song in any list. A row that can't work stays, dimmed, with the reason under it, so the sheet is
// never a near-empty list. Pure (no imports), so node's test runner reads it (songRows.test.ts); songSheet.tsx turns
// these into the sheet's rows with their icons and actions, and puts the words through t().

export type SongRowId = "like" | "dislike" | "save" | "playlist" | "radio" | "album" | "artist" | "credits" | "lyrics"
  | "share" | "sleep" | "stage" | "pin";
export type SongGroup = "This song" | "Go to" | "More";
export type SongRowPlan = { id: SongRowId; group: SongGroup; label: string; sub?: string; value?: string; disabled?: boolean; chevron?: boolean };

/** What the sheet knows about the song. `extras`: the page's answer for its thumbs and library (null: not asked, as for
 *  a file). `sleep`: the sleep timer's current value ("Off", "End of song", "15 min"…). */
export type SongFacts = {
  source: "ytm" | "file" | "podcast";
  kind: "song" | "episode";
  upload: boolean;
  videoId: string | null;
  albumId?: string | null;
  artistId?: string | null;
  album?: string | null;
  artist?: string | null;
  extras: { state: "idle" | "loading" | "ready" | "error"; liked: boolean; disliked: boolean; saved: boolean | null; canSave: boolean } | null;
  pinned: boolean;
  sleep: string;
  /** Aster's visualiser stage can show it (not for a feed's podcast episode). */
  stage: boolean;
};

export const SONG_ROW_ORDER: SongRowId[] = ["like", "dislike", "save", "playlist", "radio", "album", "artist", "credits", "lyrics", "share", "sleep", "stage", "pin"];

/** The 13 rows, in order, each with its value or the reason it can't be used. */
export function songRowPlan(song: SongFacts): SongRowPlan[] {
  const ytm = song.source === "ytm" && !!song.videoId;
  const notYtm = song.source === "file" ? "Files on this PC aren't on YouTube Music"
    : song.source === "podcast" ? "Podcast feeds aren't on YouTube Music" : "YouTube Music gave no id for this one";
  const extras = song.extras;
  const asking = !!extras && (extras.state === "loading" || extras.state === "idle");
  const failed = !!extras && extras.state === "error";
  const accountWhy = !ytm ? notYtm : failed ? "YouTube Music didn't answer just now" : undefined;
  const liked = !!extras?.liked;
  const disliked = !!extras?.disliked;
  const rows: SongRowPlan[] = [
    { id: "like", group: "This song", label: "Like", value: accountWhy || asking ? undefined : liked ? "Liked" : undefined,
      sub: accountWhy, disabled: !!accountWhy },
    { id: "dislike", group: "This song", label: "Dislike", value: accountWhy || asking ? undefined : disliked ? "Disliked" : undefined,
      sub: accountWhy, disabled: !!accountWhy },
  ];
  const saveWhy = accountWhy ?? (asking ? undefined : extras && !extras.canSave ? (song.upload ? "Your uploads are in your library already" : "YouTube Music offers no Save for this one") : undefined);
  rows.push({ id: "save", group: "This song", label: extras?.saved ? "Remove from library" : "Save to library",
    value: !saveWhy && extras?.saved ? "In your library" : undefined, sub: saveWhy, disabled: !!saveWhy });
  rows.push({ id: "playlist", group: "This song", label: "Add to playlist", sub: ytm ? undefined : notYtm, disabled: !ytm, chevron: ytm });

  const radioWhy = !ytm ? notYtm : song.upload ? "Your uploads have no radio" : song.kind === "episode" ? "Episodes have no radio" : undefined;
  rows.push({ id: "radio", group: "Go to", label: "Start radio", sub: radioWhy ?? "From this song", disabled: !!radioWhy });
  const albumWhy = song.albumId ? undefined : song.source === "ytm" ? "YouTube Music gave no album for this one" : notYtm;
  rows.push({ id: "album", group: "Go to", label: "Go to album", value: albumWhy ? undefined : song.album ?? undefined, sub: albumWhy,
    disabled: !!albumWhy, chevron: !albumWhy });
  const artistWhy = song.artistId ? undefined : song.source === "ytm" ? "YouTube Music gave no artist page for this one" : notYtm;
  rows.push({ id: "artist", group: "Go to", label: "Go to artist", value: artistWhy ? undefined : song.artist ?? undefined, sub: artistWhy,
    disabled: !!artistWhy, chevron: !artistWhy });
  const creditsWhy = !ytm ? notYtm : song.upload ? "Uploads have no credits" : undefined;
  rows.push({ id: "credits", group: "Go to", label: "Credits", sub: creditsWhy, disabled: !!creditsWhy, chevron: !creditsWhy });
  rows.push({ id: "lyrics", group: "Go to", label: "Lyrics", sub: song.kind === "episode" ? "Episodes have no lyrics" : "Full screen, in time with the song",
    disabled: song.kind === "episode", chevron: song.kind !== "episode" });

  const shareWhy = !ytm ? notYtm : song.upload ? "Your uploads are private" : undefined;
  rows.push({ id: "share", group: "More", label: "Share to phone", value: shareWhy ? undefined : "QR code", sub: shareWhy, disabled: !!shareWhy });
  rows.push({ id: "sleep", group: "More", label: "Sleep timer", value: song.sleep });
  rows.push({ id: "stage", group: "More", label: "Visualiser", sub: song.stage ? "Aster's full-screen stage" : "Not for podcast feeds",
    disabled: !song.stage, chevron: song.stage });
  rows.push({ id: "pin", group: "More", label: song.pinned ? "Take off Speed dial" : "Pin to Speed dial", disabled: song.kind === "episode" && song.source !== "ytm" });
  return rows;
}

/** The sleep timer's values, in the order A steps through them. */
export const SLEEP_STEPS = ["Off", "End of song", "15 min", "30 min", "60 min"] as const;
export type SleepStep = (typeof SLEEP_STEPS)[number];
export const nextSleep = (now: SleepStep): SleepStep => SLEEP_STEPS[(SLEEP_STEPS.indexOf(now) + 1) % SLEEP_STEPS.length];
/** Minutes of a timed step, null for Off and End of song. */
export const sleepMinutes = (step: SleepStep): number | null => { const n = Number.parseInt(step, 10); return Number.isFinite(n) ? n : null; };

/** The address a phone opens for a song or a collection (YouTube Music's own pages); null for what has none. */
export function shareAddress(item: { kind: string; id: string; browseId?: string | null; isUpload?: boolean }): string | null {
  if (item.isUpload) return null;
  const safe = (value: string) => /^[0-9A-Za-z_-]{2,150}$/.test(value);
  if ((item.kind === "song" || item.kind === "episode") && /^[0-9A-Za-z_-]{11}$/.test(item.id)) return `https://music.youtube.com/watch?v=${item.id}`;
  const browse = item.browseId ?? item.id;
  if (item.kind === "playlist" && safe(browse)) return `https://music.youtube.com/playlist?list=${browse.replace(/^VL/, "")}`;
  if ((item.kind === "album" || item.kind === "artist") && safe(browse)) return `https://music.youtube.com/browse/${browse}`;
  return null;
}
