(async (id, timestamp) => {
  // The service's own player, asked for one track from inside the signed-in page the way the page asks it.
  // The visitor and the account's place go with the answer: the TV player is asked with the same ones.
  if (location.origin !== "https://music.youtube.com") return { failed: "origin" };
  const config = window.ytcfg;
  const context = structuredClone(config?.get?.("INNERTUBE_CONTEXT") ?? null);
  if (!context?.client) return { failed: "context" };
  Object.assign(context.client, { hl: "en", timeZone: "UTC", utcOffsetMinutes: 0 });
  const visitor = config.get("VISITOR_DATA") ?? context.client.visitorData ?? null;
  const index = String(config.get("SESSION_INDEX") ?? 0);
  if (config.get("LOGGED_IN") !== true) return { failed: "signed out", visitor, index };
  // Core: asked through the page's own client, which signs it itself: nothing here reads a cookie (noCookies.test.mjs).
  // Not asked at all while YOUTUBE_ACCOUNT_AUDIO is off (eternal/aster_guards.rs).
  const net = document.querySelector("ytmusic-app")?.networkManager;
  if (typeof net?.fetch !== "function") return { failed: "context", visitor, index };
  const answer = await net.fetch("/player", {
    context, videoId: id, contentCheckOk: true, racyCheckOk: true,
    playbackContext: { contentPlaybackContext: { html5Preference: "HTML5_PREF_WANTS", signatureTimestamp: timestamp } },
  });
  return { visitor, index, answer: {
    playabilityStatus: { status: answer.playabilityStatus?.status },
    videoDetails: { videoId: answer.videoDetails?.videoId, title: answer.videoDetails?.title, lengthSeconds: answer.videoDetails?.lengthSeconds },
    streamingData: { adaptiveFormats: (answer.streamingData?.adaptiveFormats ?? []).filter((format) => String(format.mimeType ?? "").startsWith("audio/"))
      .map(({ itag, mimeType, bitrate, url, signatureCipher, contentLength, audioTrack, drmFamilies }) => ({ itag, mimeType, bitrate, url, signatureCipher, contentLength, audioTrack, drmFamilies })) },
  } };
})
