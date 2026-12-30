// Core 4.0.0 (room slice, drawing 82): night mode on Core's YouTube page. Loud parts come down and quiet voices come up,
// through a compressor on YouTube's own <video> element (WebAudio), only once night mode is first turned on. YouTube's
// player is not changed, hidden or replaced; its sound is not separated from the picture. Off, the chain is a straight wire.
(() => {
  if (window.__coreNight) return;
  let graph = null;
  let on = !!window.__coreNightStart;
  const build = (video) => {
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return null;
      const context = new Context();
      const source = context.createMediaElementSource(video);
      const squeeze = context.createDynamicsCompressor();
      const lift = context.createGain();
      source.connect(squeeze).connect(lift).connect(context.destination);
      return { video, context, squeeze, lift };
    } catch (error) { console.info("[core:room] night mode: no sound chain on this page", String(error).slice(0, 120)); return null; }
  };
  const apply = () => {
    if (!graph) return;
    const at = graph.context.currentTime;
    graph.squeeze.threshold.setTargetAtTime(on ? -26 : 0, at, 0.08);
    graph.squeeze.ratio.setTargetAtTime(on ? 4 : 1, at, 0.08);
    graph.squeeze.knee.setTargetAtTime(on ? 12 : 0, at, 0.08);
    graph.squeeze.attack.setTargetAtTime(on ? 0.01 : 0.003, at, 0.08);
    graph.squeeze.release.setTargetAtTime(on ? 0.25 : 0.25, at, 0.08);
    graph.lift.gain.setTargetAtTime(on ? 1.8 : 1, at, 0.08);
    if (graph.context.state === "suspended") void graph.context.resume().catch(() => {});
  };
  const attach = () => {
    const video = document.querySelector("video");
    if (!video) return;
    if (graph && graph.video === video) return;
    if (!on && !graph) return; // never touches the sound until night mode is first asked for
    graph = build(video);
    apply();
  };
  window.__coreNight = { set(value) { on = !!value; attach(); apply(); } };
  new MutationObserver(attach).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("play", attach, true);
})();
