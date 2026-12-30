// Core 4.0.0 (drawing 69, T35Shop): Core's top line over a shop. Rust calls window.coreBar({ game, detail, price, art, step,
// accent, note, pulse }) through eval; any field may be left out.
(() => {
  const what = document.querySelector(".what");
  const art = document.getElementById("art");
  let noteTimer = 0;
  art.addEventListener("load", () => art.classList.add("on"));
  art.addEventListener("error", () => art.parentElement.classList.add("none"));
  window.coreBar = (info) => {
    if (!info || typeof info !== "object") return;
    if (typeof info.game === "string") document.getElementById("game").textContent = info.game;
    if (typeof info.detail === "string") document.getElementById("detail").textContent = info.detail;
    if (typeof info.price === "string") document.getElementById("price").textContent = info.price;
    if (typeof info.accent === "string" && /^#[0-9a-f]{6}$/i.test(info.accent)) document.documentElement.style.setProperty("--accent", info.accent);
    if ("art" in info) {
      const url = typeof info.art === "string" && /^https:\/\//.test(info.art) ? info.art : "";
      if (!url) art.parentElement.classList.add("none");
      else if (art.getAttribute("src") !== url) { art.classList.remove("on"); art.parentElement.classList.remove("none"); art.setAttribute("src", url); }
    }
    if (typeof info.note === "string" && info.note) {
      document.getElementById("note").textContent = info.note;
      what.classList.add("noting");
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => what.classList.remove("noting"), 8000);
    }
    if (info.pulse) {
      const go = document.getElementById("go");
      go.classList.remove("pulse");
      void go.offsetWidth;
      go.classList.add("pulse");
    }
    const step = Number(info.step) || 0;
    if (step) {
      for (const item of document.querySelectorAll("#steps li")) {
        const n = Number(item.dataset.step);
        item.classList.toggle("now", n === step);
        item.classList.toggle("done", n < step);
      }
    }
  };
})();
