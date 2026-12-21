// frame.js — the "Frame view" simulator page controller (module, extension page → chrome.* available).
// Loads a target site inside a device-sized <iframe> wrapped in a bezel, centered and scaled to fit.
// Delegates the request/response rewriting (strip XFO/CSP, set device UA) and the MAIN-world spoofer
// registration to background.js over messages; this file only drives the UI + iframe.

import { DEVICES } from "./device-presets.js";
import {
  buildSpoofPayload,
  encodeFrameName,
  fitScale,
  frameStyleFor,
  sanitizeTargetUrl,
} from "./device-frame-core.js";

const $ = (id) => document.getElementById(id);
const selDevice = $("device");
let frameEl = $("frame");
const shell = $("device-shell");
const scaler = $("scaler");
const stage = $("stage");
const urlInput = $("url");
const meta = $("meta");
const gate = $("gate");

const params = new URLSearchParams(location.search);
let deviceId = params.get("device") || "";
let landscape = false;
let targetUrl = sanitizeTargetUrl(params.get("url") || "") || "https://example.com/";
let started = false;
const FRAME_SESSION_KEY = "frameViewLast";

function deviceById(id) {
  return DEVICES.find((d) => d.id === id) || DEVICES.find((d) => d.mobile) || DEVICES[0];
}

// Build the grouped device dropdown.
(function fillDevices() {
  const groups = {};
  for (const d of DEVICES) (groups[d.group || "other"] ||= []).push(d);
  for (const [group, list] of Object.entries(groups)) {
    const og = document.createElement("optgroup");
    og.label = group[0].toUpperCase() + group.slice(1) + "s";
    for (const d of list) {
      const o = document.createElement("option");
      o.value = d.id;
      o.textContent = `${d.label} — ${d.width}×${d.height}`;
      og.appendChild(o);
    }
    selDevice.appendChild(og);
  }
  if (!deviceId || !DEVICES.some((d) => d.id === deviceId)) deviceId = deviceById("").id;
  selDevice.value = deviceId;
})();

urlInput.value = targetUrl;

function currentPayload() {
  return buildSpoofPayload(deviceById(deviceId), landscape);
}

let currentScale = 1;

// Lay the device out at its real CSS px, then scale the whole shell to fit the stage.
function layout() {
  const d = deviceById(deviceId);
  const w = landscape ? d.height : d.width;
  const h = landscape ? d.width : d.height;
  frameEl.style.width = w + "px";
  frameEl.style.height = h + "px";
  shell.className = "device frame-" + frameStyleFor(d);
  // Reset the scale so we measure the shell's NATURAL (unscaled) size, then scale to fit.
  scaler.style.transform = "scale(1)";
  requestAnimationFrame(() => {
    const avail = stage.getBoundingClientRect();
    const rect = shell.getBoundingClientRect();
    const s = fitScale(rect.width, rect.height, avail.width - 48, avail.height - 48, 1);
    currentScale = s;
    scaler.style.transform = `scale(${s})`;
    meta.textContent = `${d.label} · ${w}×${h} · ${d.deviceScaleFactor || 1}x${landscape ? " · landscape" : ""} · ${Math.round(s * 100)}%`;
  });
}

// (Re)load the framed page. window.name MUST carry the payload before the document loads so the
// document_start spoofer sees it; window.name persists across in-frame navigation, so changing the
// device re-creates the iframe with a fresh name. DNR rules must already be installed (ensureStarted).
function loadFrame() {
  const name = encodeFrameName(currentPayload());
  const fresh = document.createElement("iframe");
  fresh.id = "frame";
  fresh.title = "Framed page";
  fresh.setAttribute("name", name);
  frameEl.replaceWith(fresh);
  frameEl = fresh;
  frameEl.src = targetUrl;
  layout();
}

async function ensureStarted() {
  const ua = deviceById(deviceId).ua || "";
  const res = await chrome.runtime.sendMessage({ type: "frame-view:start", ua }).catch(() => null);
  if (!res || !res.ok) {
    showGate(true, res && res.error);
    return false;
  }
  started = true;
  showGate(false);
  return true;
}

function showGate(show, err) {
  gate.classList.toggle("show", !!show);
  stage.style.display = show ? "none" : "";
  if (err) $("warn").textContent = String(err);
}

async function updateUa() {
  const ua = deviceById(deviceId).ua || "";
  await chrome.runtime.sendMessage({ type: "frame-view:ua", ua }).catch(() => {});
}

// --- events ---
selDevice.onchange = async () => {
  deviceId = selDevice.value;
  landscape = false;
  if (started) { await updateUa(); loadFrame(); }
};
$("rotate").onclick = () => { landscape = !landscape; if (started) loadFrame(); };
$("reload").onclick = () => { if (started) loadFrame(); };
$("go").onclick = () => {
  const u = sanitizeTargetUrl(urlInput.value.trim()) ||
    sanitizeTargetUrl("https://" + urlInput.value.trim());
  if (!u) { urlInput.style.borderColor = "var(--danger)"; return; }
  urlInput.style.borderColor = "";
  targetUrl = u; urlInput.value = u;
  if (started) loadFrame();
};
urlInput.addEventListener("keydown", (e) => { if (e.key === "Enter") $("go").click(); });
window.addEventListener("resize", layout);
window.addEventListener("pagehide", () => {
  try { chrome.runtime.sendMessage({ type: "frame-view:stop" }); } catch {}
});

$("grant").onclick = async () => {
  const granted = await chrome.permissions.request({ origins: ["*://*/*"] }).catch(() => false);
  if (granted) boot();
};

// --- boot ---
async function boot() {
  // Keep the address bar clean: the device/url come in as a query the first time, but it's long and
  // ugly. Remember them in session storage, then strip the query so the bar just shows ".../frame.html"
  // (the chrome-extension:// origin itself can't be hidden). On a full reload (clean URL, no query) we
  // restore the last device/url from session storage.
  if (params.has("device") || params.has("url")) {
    try { await chrome.storage.session.set({ [FRAME_SESSION_KEY]: { device: deviceId, url: targetUrl } }); } catch (e) {}
    try { history.replaceState(null, "", "frame.html"); } catch (e) {}
  } else {
    try {
      const r = await chrome.storage.session.get(FRAME_SESSION_KEY);
      const s = r && r[FRAME_SESSION_KEY];
      if (s) {
        if (s.device && DEVICES.some((d) => d.id === s.device)) { deviceId = s.device; selDevice.value = deviceId; }
        if (s.url) { targetUrl = sanitizeTargetUrl(s.url) || targetUrl; urlInput.value = targetUrl; }
      }
    } catch (e) {}
  }
  // Need all-sites host access for the DNR modifyHeaders + MAIN-world spoofer registration.
  const has = await chrome.permissions.contains({ origins: ["*://*/*"] }).catch(() => false);
  if (!has) { showGate(true); return; }
  if (await ensureStarted()) loadFrame();
}
boot();
