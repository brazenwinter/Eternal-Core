// Core 3.4.0 (Tour31Shop): Core's top line. Rust calls window.coreBar({ game, offer, step, accent }) through eval.
(() => {
  const clock = document.getElementById("clock");
  const tick = () => { clock.textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); };
  tick();
  setInterval(tick, 15000);
  window.coreBar = (info) => {
    if (typeof info?.game === "string") document.getElementById("game").textContent = info.game;
    if (typeof info?.offer === "string") document.getElementById("offer").textContent = info.offer;
    if (typeof info?.accent === "string" && /^#[0-9a-f]{6}$/i.test(info.accent)) document.documentElement.style.setProperty("--accent", info.accent);
    const step = Number(info?.step) || 0;
    for (const item of document.querySelectorAll("#steps li")) {
      const n = Number(item.dataset.step);
      item.classList.toggle("now", n === step);
      item.classList.toggle("done", step > 0 && n < step);
    }
  };
})();
