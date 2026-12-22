// frame-overlay.js
// "Frame view" as an IN-PAGE OVERLAY (approach A, but injected into the ACTIVE tab instead of an
// extension page) — so the address bar keeps the SITE's URL, like Mobile Simulator extensions, with
// no chrome-extension:// page. A classic content script (ISOLATED world) injected on demand via
// chrome.scripting.executeScript. All UI lives in a Shadow DOM so the host page's CSS can't touch it.
//
// It loads the target site in a device-sized <iframe> wrapped in a CSS phone bezel, centered over the
// page. The background owns the request rewriting (strip XFO/CSP, set device UA) scoped to this page's
// host, and registers the MAIN-world spoofer (device-frame-spoofer.js) that overrides navigator/screen
// inside the framed document. Default target = the current page (same-origin → loads reliably); other
// URLs are best-effort (the current page's own CSP frame-src may block cross-origin embeds).
//
// The few pure helpers below are inlined copies of device-frame-core.js (a content script can't import
// ES modules); keep them in sync.
(function () {
  "use strict";
  if (window.__yoshtoolFrameOverlay) return;
  window.__yoshtoolFrameOverlay = true;

  const FRAME_NAME_PREFIX = "yoshtoolframe:";
  function buildSpoofPayload(d, landscape) {
    d = d || {};
    const w = landscape ? d.height : d.width;
    const h = landscape ? d.width : d.height;
    const platform = d.os === "ios" ? (d.group === "tablet" ? "iPad" : "iPhone") : "Linux armv8l";
    return {
      yoshtoolFrame: 1, ua: d.ua || "", platform, width: w || 0, height: h || 0,
      dpr: d.deviceScaleFactor || 1, touch: d.maxTouchPoints || (d.mobile ? 5 : 0),
      mobile: !!d.mobile, landscape: !!landscape,
    };
  }
  function encodeFrameName(p) { return FRAME_NAME_PREFIX + JSON.stringify(p); }
  function frameStyleFor(d) {
    d = d || {};
    if (d.group === "tablet") return "tablet";
    const id = String(d.id || "");
    if (d.os === "ios") {
      if (/(^|-)se(-|$)/.test(id)) return "chin";
      if (/pro/.test(id)) return "island";
      return "notch";
    }
    if (d.os === "android") return /duo|fold|surface/.test(id) ? "flat" : "punchhole";
    return "flat";
  }
  function fitScale(devW, devH, availW, availH, max) {
    max = max || 1;
    if (!devW || !devH || !availW || !availH) return max;
    return Math.max(0.05, Math.min(max, availW / devW, availH / devH));
  }
  function sanitizeTargetUrl(u) {
    try { const x = new URL(String(u)); return x.protocol === "http:" || x.protocol === "https:" ? x.href : ""; }
    catch (e) { return ""; }
  }
  function contextAlive() { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } }
  function send(msg) {
    return new Promise((res) => {
      if (!contextAlive()) { res(null); return; }
      try { chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; res(r || null); }); }
      catch (e) { res(null); }
    });
  }

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .backdrop { position: fixed; inset: 0; z-index: 2147483647;
    background: radial-gradient(1200px 600px at 50% -10%, #171b23, #0b0e13 70%);
    font: 13px/1.4 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #e6e9ee; }
  .bar { position: absolute; top: 0; left: 0; right: 0; display: flex; gap: 8px; align-items: center;
    padding: 8px 10px; background: #171b21; border-bottom: 1px solid #2a313b; flex-wrap: wrap; }
  .bar select, .bar input, .bar button { font: inherit; color: #e6e9ee; background: #0e1217;
    border: 1px solid #2a313b; border-radius: 7px; padding: 6px 9px; }
  .bar button { cursor: pointer; }
  .bar button:hover { border-color: #3b82f6; }
  .url { flex: 1; min-width: 150px; }
  .spacer { flex: 1; }
  .accent { background: #3b82f6 !important; border-color: #3b82f6 !important; color: #fff !important; }
  .meta { color: #9aa4b2; font-size: 12px; white-space: nowrap; }
  .close { font-weight: 700; }
  .stage { position: absolute; inset: 52px 0 0 0; overflow: auto; display: grid; place-items: center; padding: 24px; }
  .scaler { transform-origin: center center; }

  .device { position: relative; padding: 12px; border-radius: 54px;
    background: linear-gradient(145deg, #2d323b, #0a0b0e 42%, #0a0b0e 58%, #2d323b);
    box-shadow: 0 0 0 2px #000, inset 0 0 0 2px #3a3f47, 0 40px 90px rgba(0,0,0,.6); }
  .screen { position: relative; background: #fff; border-radius: 42px; overflow: hidden; display: block; }
  .screen iframe { border: 0; display: block; background: #fff; }
  .btn-power, .btn-vol, .btn-vol2 { position: absolute; background: #16181c; border-radius: 3px; z-index: 1; box-shadow: inset 0 0 0 1px #2c3038; }
  .btn-power { right: -4px; top: 24%; width: 4px; height: 9%; }
  .btn-vol { left: -4px; top: 21%; width: 4px; height: 6%; }
  .btn-vol2 { left: -4px; top: 30%; width: 4px; height: 6%; }
  .frame-tablet .btn-power, .frame-tablet .btn-vol, .frame-tablet .btn-vol2 { display: none; }
  .island, .notch, .cam-dot, .home-btn, .top-speaker, .top-cam { display: none; position: absolute; z-index: 3; pointer-events: none; }
  .home-indicator { display: none; position: absolute; z-index: 3; pointer-events: none; bottom: 8px; left: 50%; transform: translateX(-50%); background: rgba(0,0,0,.4); border-radius: 999px; }
  .island { background: #000; border-radius: 999px; }
  .notch { background: #000; }
  .cam-dot { background: #06070a; border-radius: 999px; box-shadow: 0 0 0 1px #1b1b1f, inset 0 0 2px #2a3340; }
  .frame-island .island { display: block; top: 22px; left: 50%; transform: translateX(-50%); width: 86px; height: 26px; }
  .frame-island .home-indicator { display: block; width: 36%; height: 5px; }
  .frame-notch .notch { display: block; top: 12px; left: 50%; transform: translateX(-50%); width: 148px; height: 25px; border-radius: 0 0 18px 18px; }
  .frame-notch .home-indicator { display: block; width: 36%; height: 5px; }
  .frame-punchhole .cam-dot { display: block; top: 16px; left: 50%; transform: translateX(-50%); width: 11px; height: 11px; }
  .frame-punchhole .home-indicator { display: block; width: 34%; height: 5px; }
  .frame-chin { border-radius: 28px; padding: 60px 12px; }
  .frame-chin .screen { border-radius: 4px; }
  .frame-chin .home-btn { display: block; bottom: 13px; left: 50%; transform: translateX(-50%); width: 36px; height: 36px; border-radius: 999px; background: #0b0c0f; box-shadow: inset 0 0 0 2px #2d313a; }
  .frame-chin .top-speaker { display: block; top: 30px; left: 50%; transform: translateX(-50%); width: 46px; height: 5px; border-radius: 999px; background: #17191d; }
  .frame-chin .top-cam { display: block; top: 26px; left: calc(50% - 44px); width: 9px; height: 9px; border-radius: 999px; background: #06070a; box-shadow: inset 0 0 2px #333; }
  .frame-tablet { border-radius: 26px; padding: 22px; }
  .frame-tablet .screen { border-radius: 8px; }
  .frame-tablet .cam-dot { display: block; top: 9px; left: 50%; transform: translateX(-50%); width: 8px; height: 8px; }
  .frame-flat .screen { border-radius: 34px; }
  `;

  const hostEl = document.createElement("div");
  hostEl.id = "yoshtool-frame-overlay-host";
  const root = hostEl.attachShadow({ mode: "open" });
  root.innerHTML =
    '<div class="backdrop"><div class="bar">' +
    '<select class="dev" title="Device"></select>' +
    '<button class="rot" title="Rotate">\u2922 Rotate</button>' +
    '<input class="url" type="text" spellcheck="false" placeholder="https://\u2026" />' +
    '<button class="go accent">Go</button>' +
    '<button class="rl" title="Reload framed page">\u21bb</button>' +
    '<span class="spacer"></span>' +
    '<span class="meta"></span>' +
    '<button class="close" title="Close">\u2715 Close</button>' +
    '</div><div class="stage"><div class="scaler"><div class="device frame-notch">' +
    '<span class="btn-vol"></span><span class="btn-vol2"></span><span class="btn-power"></span>' +
    '<div class="island"></div><div class="notch"></div><div class="cam-dot"></div>' +
    '<div class="top-speaker"></div><div class="top-cam"></div><div class="home-btn"></div>' +
    '<div class="screen"><iframe class="frame" title="Framed page"></iframe><div class="home-indicator"></div></div>' +
    '</div></div></div></div>';
  const style = document.createElement("style");
  style.textContent = CSS;
  root.insertBefore(style, root.firstChild);
  document.documentElement.appendChild(hostEl);

  const q = (sel) => root.querySelector(sel);
  const selDevice = q(".dev"), shell = q(".device"), scaler = q(".scaler"), stage = q(".stage");
  const urlInput = q(".url"), meta = q(".meta");
  let frameEl = q(".frame");

  let devices = [], deviceId = "", landscape = false, targetUrl = "", currentScale = 1, started = false;

  function deviceById(id) {
    return devices.find((d) => d.id === id) || devices.find((d) => d.mobile) || devices[0] || {};
  }
  function currentPayload() { return buildSpoofPayload(deviceById(deviceId), landscape); }

  function fillDevices() {
    const groups = {};
    for (const d of devices) (groups[d.group || "other"] = groups[d.group || "other"] || []).push(d);
    for (const group of Object.keys(groups)) {
      const og = document.createElement("optgroup");
      og.label = group[0].toUpperCase() + group.slice(1) + "s";
      for (const d of groups[group]) {
        const o = document.createElement("option");
        o.value = d.id; o.textContent = d.label + " \u2014 " + d.width + "\u00d7" + d.height;
        og.appendChild(o);
      }
      selDevice.appendChild(og);
    }
    if (!deviceId || !devices.some((d) => d.id === deviceId)) deviceId = deviceById("").id || "";
    selDevice.value = deviceId;
  }

  function layout() {
    const d = deviceById(deviceId);
    const w = landscape ? d.height : d.width, h = landscape ? d.width : d.height;
    frameEl.style.width = w + "px"; frameEl.style.height = h + "px";
    shell.className = "device frame-" + frameStyleFor(d);
    scaler.style.transform = "scale(1)";
    requestAnimationFrame(() => {
      const avail = stage.getBoundingClientRect(), rect = shell.getBoundingClientRect();
      currentScale = fitScale(rect.width, rect.height, avail.width - 48, avail.height - 48, 1);
      scaler.style.transform = "scale(" + currentScale + ")";
      meta.textContent = d.label + " \u00b7 " + w + "\u00d7" + h + " \u00b7 " + (d.deviceScaleFactor || 1) +
        "x" + (landscape ? " \u00b7 landscape" : "") + " \u00b7 " + Math.round(currentScale * 100) + "%";
    });
  }

  function loadFrame() {
    const name = encodeFrameName(currentPayload());
    const fresh = document.createElement("iframe");
    fresh.className = "frame"; fresh.title = "Framed page";
    fresh.setAttribute("name", name);
    frameEl.replaceWith(fresh); frameEl = fresh; frameEl.src = targetUrl;
    layout();
  }

  function cleanup() {
    try { hostEl.remove(); } catch (e) {}
    try { window.removeEventListener("resize", layout); } catch (e) {}
    try { window.removeEventListener("keydown", onKey, true); } catch (e) {}
    window.__yoshtoolFrameOverlay = false;
    send({ type: "frame-overlay:close" });
  }
  function onKey(e) { if (e.key === "Escape") { e.stopPropagation(); cleanup(); } }

  selDevice.onchange = () => { deviceId = selDevice.value; landscape = false; if (started) { send({ type: "frame-overlay:ua", ua: (deviceById(deviceId).ua || "") }); loadFrame(); } };
  q(".rot").onclick = () => { landscape = !landscape; if (started) loadFrame(); };
  q(".rl").onclick = () => { if (started) loadFrame(); };
  q(".go").onclick = () => {
    const u = sanitizeTargetUrl(urlInput.value.trim()) || sanitizeTargetUrl("https://" + urlInput.value.trim());
    if (!u) { urlInput.style.borderColor = "#ef4444"; return; }
    urlInput.style.borderColor = ""; targetUrl = u; urlInput.value = u; if (started) loadFrame();
  };
  urlInput.addEventListener("keydown", (e) => { if (e.key === "Enter") q(".go").click(); });
  q(".close").onclick = cleanup;
  window.addEventListener("resize", layout);
  window.addEventListener("keydown", onKey, true);

  (async () => {
    const cfg = await send({ type: "frame-overlay:config" });
    devices = (cfg && Array.isArray(cfg.devices)) ? cfg.devices : [];
    deviceId = (cfg && cfg.deviceId) || "";
    targetUrl = sanitizeTargetUrl(cfg && cfg.url) || location.href;
    if (!devices.length) { meta.textContent = "No device presets"; return; }
    fillDevices();
    urlInput.value = targetUrl;
    started = true;
    loadFrame();
  })();
})();
