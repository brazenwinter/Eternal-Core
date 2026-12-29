// Core 3.4.0 (board M34Sharper, YouTube): HDR for ordinary video and a sharper picture, a trial. Injected by Core into
// its YouTube page (site_viewer.rs, through eternal/yt_picture.rs). Off unless a switch in Settings is on.
//
// How: one WebGPU pass over YouTube's own <video>. Each new video frame is imported as an external texture and drawn
// into a canvas laid exactly over the video (YouTube's own controls stay above it). Sharper draws at the screen's size
// (up to 4K) with a contrast-adaptive sharpen written for Core (the idea of AMD's CAS); HDR expands the highlights of
// ordinary (SDR) video into an rgba16float canvas with "extended" tone mapping, so the TV gets real HDR brightness when
// Windows' HDR is on. A video made in HDR, a 4K video (for Sharper), picture in picture (a small player) and anything
// the card can't do are left exactly as they come. Nothing is sent anywhere: once a minute one line goes to Core's log
// with what this pass cost per frame and how many frames the video dropped.
(settings) => {
  if (!/^(www\.)?youtube\.com$/.test(location.hostname) || !/^\/tv\/?$/.test(location.pathname) || window.__corePicture) return;
  const post = (data) => { try { window.chrome?.webview?.postMessage("core-picture:" + JSON.stringify(data)); } catch {} };
  let want = { hdr: !!settings.hdr, sharper: !!settings.sharper };
  let gpu = null;          // { device, pipeline, sampler, uniforms }
  let failed = "";
  let canvas = null, context = null, video = null, configured = "";
  let hiddenVideo = null, previousOpacity = "";
  let source = "sdr";      // "sdr" | "hdr" (the video's own transfer), checked every few seconds
  let checkedAt = 0;
  const stats = { frames: 0, cpu: 0, gpu: 0, gpuFrames: 0, since: performance.now(), dropped: null, size: "", out: "" };

  const SHADER = `
struct U { srcSize: vec2f, hdr: f32, sharp: f32, peak: f32, pad: f32, pad2: vec2f };
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var tex: texture_external;
@group(0) @binding(2) var<uniform> u: U;
struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  var p = array<vec2f, 3>(vec2f(-1.0, -3.0), vec2f(-1.0, 1.0), vec2f(3.0, 1.0));
  var o: V; o.pos = vec4f(p[i], 0.0, 1.0); o.uv = vec2f((p[i].x + 1.0) * 0.5, (1.0 - p[i].y) * 0.5); return o;
}
fn at(uv: vec2f) -> vec3f { return textureSampleBaseClampToEdge(tex, samp, uv).rgb; }
fn toLinear(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
fn toSrgb(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
@fragment fn fs(v: V) -> @location(0) vec4f {
  var c = at(v.uv);
  if (u.sharp > 0.0) {
    // Contrast-adaptive sharpen over the source's own pixels: strong on soft detail, gentle near hard edges.
    let d = 1.0 / u.srcSize;
    let n = at(v.uv + vec2f(0.0, -d.y)); let s = at(v.uv + vec2f(0.0, d.y));
    let e = at(v.uv + vec2f(d.x, 0.0)); let w = at(v.uv + vec2f(-d.x, 0.0));
    let mn = min(c, min(min(n, s), min(e, w))); let mx = max(c, max(max(n, s), max(e, w)));
    let amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3f(1e-4)), vec3f(0.0), vec3f(1.0)));
    let k = -amp * mix(0.125, 0.2, u.sharp);
    c = clamp((c + (n + s + e + w) * k) / (1.0 + 4.0 * k), vec3f(0.0), vec3f(1.0));
  }
  if (u.hdr > 0.0) {
    // Inverse tone mapping: midtones and skin stay where they are, highlights rise towards the peak (times SDR white).
    let lin = toLinear(c);
    let y = dot(lin, vec3f(0.2126, 0.7152, 0.0722));
    let knee = 0.55;
    let t = clamp((y - knee) / (1.0 - knee), 0.0, 1.0);
    let goal = y * (1.0 + (u.peak - 1.0) * t * t);
    let scaled = lin * (goal / max(y, 1e-4));
    let wide = mix(vec3f(dot(scaled, vec3f(0.2126, 0.7152, 0.0722))), scaled, 1.08);
    // Extended sRGB: the same curve, carried past 1.0.
    return vec4f(toSrgb(max(wide, vec3f(0.0))), 1.0);
  }
  return vec4f(c, 1.0);
}`;

  async function setUp() {
    if (gpu || failed) return !!gpu;
    try {
      if (!navigator.gpu) throw new Error("no-webgpu");
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter) throw new Error("no-adapter");
      const timing = adapter.features.has("timestamp-query");
      const device = await adapter.requestDevice();
      device.lost.then((info) => { post({ event: "lost", reason: String(info?.reason ?? "") }); gpu = null; restore(); });
      const module = device.createShaderModule({ code: SHADER });
      const pipeline = device.createRenderPipeline({ layout: "auto", vertex: { module, entryPoint: "vs" },
        fragment: { module, entryPoint: "fs", targets: [{ format: "rgba16float" }] }, primitive: { topology: "triangle-list" } });
      const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
      const uniforms = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      gpu = { device, pipeline, sampler, uniforms, timing };
      post({ event: "ready", timing });
      return true;
    } catch (error) {
      failed = String(error?.message ?? error).slice(0, 80);
      post({ event: "unavailable", reason: failed });
      return false;
    }
  }

  function findVideo() {
    const all = [...document.querySelectorAll("video")];
    return all.find((item) => item.classList.contains("html5-main-video")) ?? all.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ?? null;
  }

  function restore() {
    if (hiddenVideo) { hiddenVideo.style.opacity = previousOpacity; hiddenVideo = null; }
    if (canvas) { canvas.remove(); canvas = null; context = null; configured = ""; }
  }

  // The video's own transfer, read from a frame: "pq" or "hlg" means it was made in HDR and is left alone.
  function readSource(item) {
    const now = performance.now();
    if (now - checkedAt < 3000) return;
    checkedAt = now;
    try {
      const frame = new VideoFrame(item);
      const transfer = frame.colorSpace?.transfer ?? "";
      frame.close();
      source = transfer === "pq" || transfer === "hlg" ? "hdr" : "sdr";
    } catch { /* no frame yet */ }
  }

  function plan(item) {
    const w = item.videoWidth, h = item.videoHeight;
    if (!w || !h) return null;
    const big = item.clientHeight >= innerHeight * 0.6; // a small player (picture in picture, a preview) stays as it comes
    const hdr = want.hdr && source === "sdr";
    const sharper = want.sharper && h < 2000;
    if (!big || (!hdr && !sharper)) return null;
    const scale = Math.min(devicePixelRatio || 1, 4);
    let outW = Math.round(item.clientWidth * scale), outH = Math.round(item.clientHeight * scale);
    if (!sharper) { outW = Math.min(outW, w); outH = Math.min(outH, h); }
    const fit = Math.min(1, 3840 / outW, 2160 / outH);
    return { w, h, hdr, sharper, outW: Math.max(2, Math.round(outW * fit)), outH: Math.max(2, Math.round(outH * fit)) };
  }

  function place(item) {
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      canvas.style.cssText = "position:absolute;pointer-events:none;z-index:0;margin:0;padding:0;border:0;";
      context = canvas.getContext("webgpu");
    }
    if (canvas.parentNode !== item.parentNode || canvas.previousSibling !== item) item.after(canvas);
    canvas.style.left = item.offsetLeft + "px"; canvas.style.top = item.offsetTop + "px";
    canvas.style.width = item.clientWidth + "px"; canvas.style.height = item.clientHeight + "px";
  }

  function draw(item, p) {
    const { device, pipeline, sampler, uniforms } = gpu;
    if (canvas.width !== p.outW || canvas.height !== p.outH) { canvas.width = p.outW; canvas.height = p.outH; }
    const mode = p.hdr ? "extended" : "standard";
    if (configured !== mode) {
      context.configure({ device, format: "rgba16float", alphaMode: "opaque", colorSpace: "srgb", toneMapping: { mode } });
      configured = mode;
    }
    const start = performance.now();
    device.queue.writeBuffer(uniforms, 0, new Float32Array([p.w, p.h, p.hdr ? 1 : 0, p.sharper ? 0.6 : 0, 2.6, 0, 0, 0]));
    const external = device.importExternalTexture({ source: item });
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: sampler }, { binding: 1, resource: external }, { binding: 2, resource: { buffer: uniforms } }] });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }] });
    pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.draw(3); pass.end();
    device.queue.submit([encoder.finish()]);
    const cpu = performance.now() - start;
    stats.frames += 1; stats.cpu += cpu;
    // Submit to done: an upper bound on the pass's own time on the card (it includes waiting behind a game's work).
    if (stats.frames % 30 === 0) device.queue.onSubmittedWorkDone().then(() => { stats.gpu += performance.now() - start; stats.gpuFrames += 1; });
    stats.size = `${p.w}x${p.h}`; stats.out = `${p.outW}x${p.outH}`;
  }

  function report(item) {
    const now = performance.now();
    if (now - stats.since < 60000) return;
    const quality = item?.getVideoPlaybackQuality?.();
    const dropped = quality ? quality.droppedVideoFrames : null;
    if (stats.frames) post({ event: "cost", frames: stats.frames, cpuMs: +(stats.cpu / stats.frames).toFixed(2),
      doneMs: stats.gpuFrames ? +(stats.gpu / stats.gpuFrames).toFixed(2) : null,
      dropped: dropped !== null && stats.dropped !== null ? Math.max(0, dropped - stats.dropped) : null,
      size: stats.size, out: stats.out, hdr: want.hdr && source === "sdr", sharper: want.sharper, source });
    Object.assign(stats, { frames: 0, cpu: 0, gpu: 0, gpuFrames: 0, since: now, dropped });
  }

  let looping = false;
  function loop() {
    if (looping) return;
    looping = true;
    const step = () => {
      if (!want.hdr && !want.sharper) { looping = false; restore(); return; }
      const item = findVideo();
      if (item !== video) { restore(); video = item; }
      if (!item) { setTimeout(step, 1000); return; }
      readSource(item);
      const p = gpu ? plan(item) : null;
      if (p && gpu) {
        place(item);
        try { draw(item, p); } catch (error) { post({ event: "error", reason: String(error?.message ?? error).slice(0, 100) }); restore(); }
        if (canvas && hiddenVideo !== item) { hiddenVideo = item; previousOpacity = item.style.opacity; item.style.opacity = "0"; }
      } else restore();
      report(item);
      // One draw for each new frame of the video; while it is paused, a slow look keeps the size right.
      if (typeof item.requestVideoFrameCallback === "function" && !item.paused) item.requestVideoFrameCallback(() => step());
      else setTimeout(step, 250);
    };
    step();
  }

  window.__corePicture = {
    async set(next) {
      want = { hdr: !!next?.hdr, sharper: !!next?.sharper };
      if (!want.hdr && !want.sharper) { restore(); return; }
      if (await setUp()) loop();
    },
  };
  if (want.hdr || want.sharper) {
    const start = () => window.__corePicture.set(want);
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", start, { once: true }); else start();
  }
}
