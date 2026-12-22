import {
  serialize,
  parse,
  detectFormat,
  validateCookie,
  buildCookieUrl,
  resolveCookieHostname,
  setCookie,
  removeCookie,
  getCookiesForDomain,
  getStoreIdForTab,
} from "./cookies.js";
import {
  isHostnameAllowed,
  hostMatchesDomain,
  normalizeHostname,
  isDomainGranted,
  addDomainForHostname,
  removeDomain,
  listDomainsWithStatus,
  addSensorDomainForHostname,
  removeSensorDomain,
  listSensorDomainsWithStatus,
  isSensorEnabled,
  setSensorEnabled,
  isGlobalGranted,
  isPbEnabled,
  setPbEnabled,
  enablePopblock,
  getPbConfig,
  setPbFlag,
  setPbCountdown,
  clearPbHostActions,
  addPbWhitelistHost,
  addPbDisabledHost,
  removePbWhitelistHost,
  removePbDisabledHost,
  isSelHelperEnabled,
  enableSelectionHelper,
  disableSelectionHelper,
  isRailEnabled,
  enableFloatingRail,
  disableFloatingRail,
  enableSiteCss,
  getAdblockPrefs,
  setAdblockAds,
  setAdblockTrackers,
  listAdblockAllowHosts,
  addAdblockAllowHost,
  removeAdblockAllowHost,
  isCosmeticEnabled,
  setCosmeticEnabled,
  enableCosmetic,
  isConsentEnabled,
  setConsentEnabled,
  enableConsent,
  isScriptletsEnabled,
  setScriptletsEnabled,
  isYtSkipEnabled,
  setYtSkipEnabled,
  isParamStripEnabled,
  setParamStripEnabled,
  isExtendedEnabled,
  setExtendedEnabled,
  getExtendedMeta,
  enableElementBlocker,
  listUserRulesForHost,
  removeUserRule,
} from "./allowlist.js";
import { ruleDomain } from "./picker-core.js";
import { showToastInTab } from "./toast.js";
import { normalizeColor } from "./color.js";
import { DEVICES } from "./device-presets.js";
import { rate as perfRate, fmtDuration, fmtBytes } from "./perf-core.js";
import { DEV_OPS, applyDevOp } from "./devtools-core.js";
import { fmtDate, ageString } from "./domain-core.js";
import {
  normalizeTarget,
  pingStats,
  resolvePingUrl,
  normalizePingMode,
  DEFAULT_PING_TARGET,
  PING_TARGET_KEY,
  PING_MODE_KEY,
} from "./ping-core.js";
import { TARGET_LANGUAGES } from "./translate-core.js";
import {
  listSessions,
  saveSession,
  updateSessionData,
  renameSession,
  deleteSession,
  getActiveSession,
  setActiveSession,
  captureCurrent,
  applySession,
  storageItemCount as storageCount,
  getSessionPayload,
  isEncEnabled,
  enableEncryption,
  disableEncryption,
  unlock,
  registrableDomain,
  isWideScope,
  setWideScope,
} from "./sessions.js";

// Grab UI elements
const outputEl = document.getElementById("output");
const formatSelect = document.getElementById("format-select");
const btnCopy = document.getElementById("btn-copy");
const btnSaveFile = document.getElementById("btn-save-file");
const btnImport = document.getElementById("btn-import");
const fileInput = document.getElementById("file-input");
const chkRemoveOld = document.getElementById("chk-remove-old");
const chkAutoRefresh = document.getElementById("chk-auto-refresh");
const chkSaveFile = document.getElementById("chk-save-file");
const chkRedact = document.getElementById("chk-redact");
const redactMethodEl = document.getElementById("redact-method");
const redactColorEl = document.getElementById("redact-color");
const redactWarnEl = document.getElementById("redact-warn");
const btnOpenSite = document.getElementById("btn-open-site");

// In-app status notification that replaces the default alert().
// persist=true keeps the message on screen (used for import results the user
// needs to read, e.g. details of failed cookies / verification output).
let statusTimeoutId;
// Shows a message in the fixed bottom banner. `action` = { label, onClick } renders a button in the
// banner (e.g. "Allow cookies") so important errors are actionable, not just informative. An actioned
// banner stays until replaced (so the button doesn't vanish before you click it).
function showStatus(message, isError = false, persist = false, action = null) {
  const el = document.getElementById("status");
  el.className = isError ? "error" : "success";
  el.textContent = "";
  const msg = document.createElement("span");
  msg.className = "msg";
  msg.textContent = message;
  el.appendChild(msg);
  if (action && action.label) {
    const b = document.createElement("button");
    b.className = "act";
    b.textContent = action.label;
    b.onclick = (e) => { e.preventDefault(); try { action.onClick(); } catch (err) {} };
    el.appendChild(b);
  }
  if (statusTimeoutId) clearTimeout(statusTimeoutId);
  if (!persist && !action) {
    statusTimeoutId = setTimeout(() => {
      el.textContent = "";
      el.className = "";
    }, 4000);
  }
}

// In-popup confirmation modal (the native alert/confirm is unreliable in an extension popup).
// requireText: when set, OK only enables once the user types that exact text
// (used for risky actions like clearing cookies — the user must type the domain).
function askConfirm({ message, requireText = null, danger = false }) {
  const backdrop = document.getElementById("confirm-backdrop");
  const messageEl = document.getElementById("confirm-message");
  const input = document.getElementById("confirm-input");
  const okBtn = document.getElementById("confirm-ok");
  const cancelBtn = document.getElementById("confirm-cancel");

  return new Promise((resolve) => {
    messageEl.textContent = message;
    okBtn.classList.toggle("danger", danger);

    if (requireText) {
      input.hidden = false;
      input.value = "";
      input.placeholder = requireText;
      okBtn.disabled = true;
      input.oninput = () => {
        okBtn.disabled = input.value.trim() !== requireText;
      };
    } else {
      input.hidden = true;
      okBtn.disabled = false;
      input.oninput = null;
    }

    backdrop.hidden = false;
    if (requireText) input.focus();

    function cleanup(result) {
      backdrop.hidden = true;
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      input.oninput = null;
      input.hidden = true;
      okBtn.classList.remove("danger");
      resolve(result);
    }
    okBtn.onclick = () => {
      if (okBtn.disabled) return;
      cleanup(true);
    };
    cancelBtn.onclick = () => cleanup(false);
  });
}

// Free-text input in the popup (reuses the confirm modal). Returns the string
// (possibly empty) on OK, or null on Cancel.
function askInput({ message, placeholder = "", value = "", password = false }) {
  const backdrop = document.getElementById("confirm-backdrop");
  const messageEl = document.getElementById("confirm-message");
  const input = document.getElementById("confirm-input");
  const okBtn = document.getElementById("confirm-ok");
  const cancelBtn = document.getElementById("confirm-cancel");

  return new Promise((resolve) => {
    messageEl.textContent = message;
    okBtn.classList.remove("danger");
    input.hidden = false;
    input.type = password ? "password" : "text";
    input.value = value;
    input.placeholder = placeholder;
    okBtn.disabled = false;
    input.oninput = null;
    backdrop.hidden = false;
    input.focus();
    input.select();

    function cleanup(result) {
      backdrop.hidden = true;
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      input.onkeydown = null;
      input.hidden = true;
      input.type = "text";
      input.value = "";
      resolve(result);
    }
    okBtn.onclick = () => cleanup(input.value.trim());
    cancelBtn.onclick = () => cleanup(null);
    input.onkeydown = (e) => {
      if (e.key === "Enter") okBtn.click();
    };
  });
}

// Tab switching + remember the last tab (reopen to the tab last used).
function activateTab(tabId) {
  const btn = document.querySelector(`.tab-btn[data-tab="${tabId}"]`);
  const panel = document.getElementById(`panel-${tabId}`);
  if (!btn || !panel) return;
  for (const b of document.querySelectorAll(".tab-btn")) b.classList.remove("active");
  for (const p of document.querySelectorAll(".tab-panel")) p.classList.remove("active");
  btn.classList.add("active");
  panel.classList.add("active");
}
for (const btn of document.querySelectorAll(".tab-btn")) {
  btn.addEventListener("click", () => {
    activateTab(btn.dataset.tab);
    chrome.storage.local.set({ lastTab: btn.dataset.tab });
  });
}
chrome.storage.local.get("lastTab").then((v) => {
  if (v.lastTab) activateTab(v.lastTab);
});

// Get the active tab.
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

// Wait until a tab finishes loading, so a toast is shown AFTER the reload completes
// (if shown before, the toast is wiped the moment the page reloads).
function waitForTabComplete(tabId, timeout = 8000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") finish();
    };
    chrome.tabs.onUpdated.addListener(listener);
    setTimeout(finish, timeout);
  });
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

// Enable/disable the Copy, Save file & Import buttons based on textarea content.
function updateButtons() {
  const hasText = outputEl.value.trim().length > 0;
  btnCopy.disabled = !hasText;
  btnSaveFile.disabled = !hasText;
  btnImport.disabled = !hasText;
}
outputEl.addEventListener("input", updateButtons);

// Saved preferences (auto refresh & screenshot output).
async function loadPrefs() {
  const { autoRefresh, saveFileScreenshot, redactScreenshot, redactMethod, redactColor } =
    await chrome.storage.local.get([
      "autoRefresh",
      "saveFileScreenshot",
      "redactScreenshot",
      "redactMethod",
      "redactColor",
    ]);
  chkAutoRefresh.checked = autoRefresh !== false; // default: on
  chkSaveFile.checked = !!saveFileScreenshot;
  chkRedact.checked = !!redactScreenshot; // default: off
  redactMethodEl.value = redactMethod === "blur" ? "blur" : "solid"; // default: solid
  redactColorEl.value = redactColor || "#000000";
  updateRedactUi();
}
// Color is only relevant for Solid; the warning only for Blur.
function updateRedactUi() {
  const isBlur = redactMethodEl.value === "blur";
  redactColorEl.style.display = isBlur ? "none" : "";
  redactWarnEl.style.display = isBlur ? "" : "none";
}
chkAutoRefresh.addEventListener("change", () => {
  chrome.storage.local.set({ autoRefresh: chkAutoRefresh.checked });
});
chkSaveFile.addEventListener("change", () => {
  chrome.storage.local.set({ saveFileScreenshot: chkSaveFile.checked });
});
chkRedact.addEventListener("change", () => {
  chrome.storage.local.set({ redactScreenshot: chkRedact.checked });
});
redactMethodEl.addEventListener("change", () => {
  chrome.storage.local.set({ redactMethod: redactMethodEl.value });
  updateRedactUi();
});
redactColorEl.addEventListener("change", () => {
  chrome.storage.local.set({ redactColor: redactColorEl.value });
});

// ---------- Export ----------
document.getElementById("btn-export").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.url) {
    showStatus("Couldn't read the active tab's URL.", true);
    return;
  }

  const hostname = hostnameOf(tab.url);
  if (!hostname || !(await isHostnameAllowed(hostname))) {
    showStatus(`"${hostname || "This site"}" isn't allowed for cookies yet.`, true, false,
      hostname ? { label: "Allow cookies", onClick: () => addDomainForHostname(hostname) } : null);
    return;
  }

  const cookies = await getCookiesForDomain(hostname);
  outputEl.value = serialize(cookies, formatSelect.value);
  updateButtons();
  // Remember the exact URL at export time, so the "Open site" button after import opens
  // this page (e.g. the fly.web.id/dashboard frontend) rather than the cookie domain
  // (e.g. api.fly.web.id). Shared with the incognito context via chrome.storage.local.
  await chrome.storage.local.set({ lastExport: { url: tab.url, host: hostname, at: Date.now() } });
  showStatus(`Exported ${cookies.length} cookies (${formatSelect.value}).`);
};

// ---------- Copy ----------
btnCopy.onclick = async () => {
  const output = outputEl.value;
  if (!output) {
    showStatus("Nothing to copy.", true);
    return;
  }
  try {
    await navigator.clipboard.writeText(output);
    showStatus("Cookies copied to the clipboard.");
  } catch (err) {
    showStatus("Couldn't copy: " + err.message, true);
  }
};

// ---------- Save file ----------
btnSaveFile.onclick = () => {
  if (!outputEl.value) {
    showStatus("Nothing to save.", true);
    return;
  }
  const format = formatSelect.value;
  const ext = format === "json" ? "json" : "txt";
  const blob = new Blob([outputEl.value], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `cookies-${format}.${ext}`;
  a.click();
  URL.revokeObjectURL(url);
  showStatus("Cookie file saved.");
};

// ---------- Paste ----------
document.getElementById("btn-paste").onclick = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) throw new Error("Clipboard is empty");
    outputEl.value = text;
    formatSelect.value = detectFormat(text);
    updateButtons();
    showStatus("Pasted from the clipboard.");
  } catch (err) {
    showStatus("Couldn't paste (allow clipboard access): " + err.message, true);
  }
};

// ---------- Open file ----------
document.getElementById("btn-open-file").onclick = () => fileInput.click();
fileInput.addEventListener("change", async () => {
  const file = fileInput.files[0];
  if (!file) return;
  const text = await file.text();
  outputEl.value = text;
  formatSelect.value = detectFormat(text);
  updateButtons();
  showStatus(`Loaded "${file.name}".`);
  fileInput.value = "";
});

// ---------- Clear ----------
document.getElementById("btn-clear").onclick = () => {
  outputEl.value = "";
  updateButtons();
  btnOpenSite.style.display = "none";
  showStatus("Cleared.");
};

// ---------- Import ----------
// Each cookie's domain is taken from the cookie itself (JSON/Netscape carry it),
// not required from the active tab — so import still works in a fresh/Incognito tab
// that hasn't been opened to the target site. The Header format carries no domain at
// all, so cookies from that format fall back to the active tab's hostname.
// Every domain that appears is checked against the allowlist ONE BY ONE (not once for
// the whole batch), so data laced with cookies for another domain can't be set
// silently just because the active tab happens to be on an allowed domain.
btnImport.onclick = async () => {
  const text = outputEl.value;
  if (!text.trim()) {
    showStatus("Paste cookie data first.", true);
    return;
  }

  let cookies;
  try {
    cookies = parse(text); // format is auto-detected from the content
    if (!Array.isArray(cookies)) throw new Error("Data must be a list of cookies");
  } catch (err) {
    showStatus("Couldn't read the data: " + err.message, true);
    return;
  }

  const tab = await getActiveTab();
  const activeHostname = hostnameOf(tab?.url || "");
  // The target store (e.g. the incognito store) is taken explicitly from the active tab,
  // so cookies are guaranteed to land in the same store as the tab that will open — no
  // longer relying on the "incognito popup context → incognito store" assumption.
  const targetStoreId = tab?.id != null ? await getStoreIdForTab(tab.id) : undefined;

  const resolved = cookies.map((cookie) => ({
    cookie,
    hostname: resolveCookieHostname(cookie, activeHostname),
  }));

  const uniqueHostnames = [...new Set(resolved.map((r) => r.hostname).filter(Boolean))];
  if (uniqueHostnames.length === 0) {
    showStatus(
      "The Header String format carries no domain, so the active tab must already be on the target site. " +
        "Open the target site first and then import, or use the JSON/Netscape format which carries the domain.",
      true,
      true,
    );
    return;
  }

  const allowedHostnames = [];
  for (const hostname of uniqueHostnames) {
    if (await isHostnameAllowed(hostname)) allowedHostnames.push(hostname);
  }
  if (allowedHostnames.length === 0) {
    const h = uniqueHostnames[0];
    showStatus(`"${h}" isn't allowed for cookies yet.`, true, false,
      h ? { label: "Allow cookies", onClick: () => addDomainForHostname(h) } : null);
    return;
  }

  if (chkRemoveOld.checked) {
    for (const hostname of allowedHostnames) {
      const existing = await getCookiesForDomain(hostname, targetStoreId);
      for (const c of existing) {
        await removeCookie(c, buildCookieUrl(c, hostname), targetStoreId);
      }
    }
  }

  let successCount = 0;
  const failed = [];
  const successCountByHostname = new Map();
  for (const { cookie: rawCookie, hostname } of resolved) {
    if (!hostname || !allowedHostnames.includes(hostname)) {
      failed.push(`${rawCookie?.name || "(no name)"}: domain "${hostname || "?"}" isn't on the allowlist`);
      continue;
    }
    const error = validateCookie(rawCookie);
    if (error) {
      failed.push(`${rawCookie?.name || "(no name)"}: ${error}`);
      continue;
    }
    try {
      const url = buildCookieUrl(rawCookie, hostname);
      const res = await setCookie(rawCookie, url, targetStoreId);
      if (res) {
        successCount++;
        successCountByHostname.set(hostname, (successCountByHostname.get(hostname) || 0) + 1);
      } else {
        failed.push(`${rawCookie.name}: rejected by Chrome (null, check the secure/domain attributes)`);
      }
    } catch (err) {
      failed.push(`${rawCookie.name}: ${err.message}`);
    }
  }

  // The domain that received the most cookies becomes the target for auto-refresh / opening a tab.
  let targetDomain = "";
  let targetCount = 0;
  for (const [hostname, count] of successCountByHostname) {
    if (count > targetCount) {
      targetDomain = hostname;
      targetCount = count;
    }
  }

  // Verify: re-read the cookies that actually EXIST in the target store after import,
  // so we catch a "successful" set whose cookie wasn't stored (e.g. wrong store).
  let verifyNote = "";
  if (targetDomain) {
    const present = await getCookiesForDomain(targetDomain, targetStoreId);
    verifyNote = ` | check: ${present.length} cookies present on ${targetDomain} (store ${targetStoreId ?? "default"})`;
  }

  if (failed.length === 0) {
    // Full success: short message, auto-dismisses.
    showStatus(`Imported ${successCount} cookies — session active on ${targetDomain}.`);
  } else {
    // Some failed: show details + verification persistently for diagnosis.
    showStatus(
      `Imported ${successCount}/${cookies.length}. Failed: ${failed.join(", ")}${verifyNote}`,
      successCount === 0,
      true,
    );
  }

  if (targetDomain) {
    const openUrl = await resolveOpenUrl(targetDomain);
    showOpenSiteButton(openUrl);
    const toastMsg =
      failed.length === 0
        ? `${successCount} cookies imported — session active`
        : `Imported ${successCount}/${cookies.length} cookies`;
    if (chkAutoRefresh.checked) {
      // windowId matters: the new tab must be born in the same window (e.g. incognito),
      // so its cookie store matches where the cookies were just set — otherwise the tab
      // can open in a normal window and appear logged out.
      let targetTabId;
      if (tab?.id && activeHostname && hostMatchesDomain(activeHostname, targetDomain)) {
        await chrome.tabs.update(tab.id, { url: openUrl });
        targetTabId = tab.id;
      } else if (tab?.windowId != null) {
        const created = await chrome.tabs.create({ url: openUrl, windowId: tab.windowId });
        targetTabId = created?.id;
      } else {
        const created = await chrome.tabs.create({ url: openUrl });
        targetTabId = created?.id;
      }
      // Toast shown after the target tab finishes loading.
      if (targetTabId != null) {
        await waitForTabComplete(targetTabId);
        await showToastInTab(targetTabId, toastMsg, failed.length > 0);
      }
    }
  }
};

// URL to open after import: prefer the exact URL from export time (e.g. the
// fly.web.id/dashboard frontend) when its host is related to the imported cookie
// domain; otherwise fall back to https://<target domain>/.
async function resolveOpenUrl(targetDomain) {
  const { lastExport } = await chrome.storage.local.get("lastExport");
  if (lastExport?.url && lastExport.host && hostsRelated(lastExport.host, targetDomain)) {
    return lastExport.url;
  }
  return `https://${targetDomain}/`;
}

function hostsRelated(a, b) {
  a = a.toLowerCase();
  b = b.toLowerCase();
  return a === b || a.endsWith("." + b) || b.endsWith("." + a);
}

// The "Open site" button stays visible after a successful import regardless of the
// Auto refresh setting, so the user can open/reload the session manually at any time.
function showOpenSiteButton(url) {
  let label = url;
  try {
    label = new URL(url).host;
  } catch {}
  btnOpenSite.textContent = `Open site (${label})`;
  btnOpenSite.style.display = "block";
  btnOpenSite.onclick = async () => {
    const tab = await getActiveTab();
    if (tab?.windowId != null) chrome.tabs.create({ url, windowId: tab.windowId });
    else chrome.tabs.create({ url });
  };
}


// ---------- Sites — per-domain matrix ----------
// One row per domain = union of every per-feature exception list. Each capability is a chip or
// select that calls the matching add/remove helper. Cookie & redact toggles may prompt for the
// domain's host permission — the chip click is the user gesture, and the add helper calls
// chrome.permissions.request as its first await so the gesture is preserved.
async function collectSites() {
  const [cookie, sensor, adblock, pb] = await Promise.all([
    listDomainsWithStatus(), // [{domain, active}]
    listSensorDomainsWithStatus(), // [{domain, active}]
    listAdblockAllowHosts(), // [host]
    getPbConfig(), // {whitelistHosts, disabledHosts, ...}
  ]);
  const map = new Map();
  const row = (d) => {
    if (!map.has(d)) {
      map.set(d, {
        domain: d, cookie: false, cookieActive: false,
        redact: false, redactActive: false, noblock: false, popup: "default",
      });
    }
    return map.get(d);
  };
  for (const { domain, active } of cookie) { const r = row(domain); r.cookie = true; r.cookieActive = active; }
  for (const { domain, active } of sensor) { const r = row(domain); r.redact = true; r.redactActive = active; }
  for (const h of adblock) row(h).noblock = true;
  for (const h of pb.whitelistHosts || []) row(h).popup = "trusted";
  for (const h of pb.disabledHosts || []) row(h).popup = "off"; // disabled wins over trusted
  return map;
}

function hasAnyCap(r) {
  return r.cookie || r.redact || r.noblock || r.popup !== "default";
}

function makeCapChip(label, on, warn, onToggle) {
  const b = document.createElement("button");
  b.className = "cap-chip" + (on ? " on" : "") + (warn ? " warn" : "");
  b.textContent = label;
  if (warn) b.title = "Listed, but this site's host permission is missing — toggle off then on to re-grant.";
  b.onclick = onToggle;
  return b;
}

function buildSiteRow(r) {
  const wrap = document.createElement("div");
  wrap.className = "site-row";

  const head = document.createElement("div");
  head.className = "site-head";
  const name = document.createElement("span");
  name.className = "site-name";
  name.textContent = r.domain;
  name.title = r.domain;
  head.appendChild(name);
  if (hasAnyCap(r)) {
    const x = document.createElement("button");
    x.className = "site-x";
    x.textContent = "×";
    x.title = "Clear every setting for this site";
    x.onclick = async () => {
      const ok = await askConfirm({
        message: `Clear every YoshTool setting for "${r.domain}"? This removes its cookie access, auto-redact, ad/tracker-block and popup rules.`,
        danger: true,
      });
      if (!ok) return;
      await removeDomain(r.domain);
      await removeSensorDomain(r.domain);
      await removeAdblockAllowHost(r.domain);
      await removePbWhitelistHost(r.domain);
      await removePbDisabledHost(r.domain);
      showStatus(`Cleared all settings for "${r.domain}".`);
      await renderSites();
    };
    head.appendChild(x);
  }
  wrap.appendChild(head);

  const caps = document.createElement("div");
  caps.className = "site-caps";
  caps.appendChild(makeCapChip("Cookies", r.cookie, r.cookie && !r.cookieActive, async () => {
    if (r.cookie) {
      await removeDomain(r.domain);
      showStatus(`Cookie access off for "${r.domain}".`);
    } else {
      const ok = await addDomainForHostname(r.domain);
      showStatus(ok ? `Cookies allowed for "${r.domain}".` : "Permission denied.", !ok);
    }
    await renderSites();
  }));
  caps.appendChild(makeCapChip("No-block", r.noblock, false, async () => {
    if (r.noblock) {
      await removeAdblockAllowHost(r.domain);
      showStatus(`Blocking re-enabled on "${r.domain}".`);
    } else {
      await addAdblockAllowHost(r.domain);
      showStatus(`Ad/tracker blocking off on "${r.domain}".`);
    }
    await renderSites();
  }));
  caps.appendChild(makeCapChip("Redact", r.redact, r.redact && !r.redactActive, async () => {
    if (r.redact) {
      await removeSensorDomain(r.domain);
      showStatus(`Auto-redact off for "${r.domain}".`);
    } else {
      const ok = await addSensorDomainForHostname(r.domain);
      showStatus(ok ? `Auto-redact on for "${r.domain}". Reload the page.` : "Permission denied.", !ok);
    }
    await renderSites();
  }));
  wrap.appendChild(caps);

  const prow = document.createElement("div");
  prow.className = "site-popup";
  const plabel = document.createElement("span");
  plabel.className = "site-popup-label";
  plabel.textContent = "Popups";
  const sel = document.createElement("select");
  for (const [v, t] of [["default", "Default"], ["trusted", "Trusted"], ["off", "Off"]]) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = t;
    sel.appendChild(o);
  }
  sel.value = r.popup;
  sel.onchange = async () => {
    const v = sel.value;
    await removePbWhitelistHost(r.domain);
    await removePbDisabledHost(r.domain);
    if (v === "trusted") await addPbWhitelistHost(r.domain);
    else if (v === "off") await addPbDisabledHost(r.domain);
    showStatus(
      v === "trusted" ? `Popups always allowed on "${r.domain}".`
        : v === "off" ? `Popup blocker off on "${r.domain}".`
          : `Popups set to default on "${r.domain}".`,
    );
    await renderSites();
  };
  prow.appendChild(plabel);
  prow.appendChild(sel);
  wrap.appendChild(prow);

  return wrap;
}

async function renderSites() {
  const [map, tab] = await Promise.all([collectSites(), getActiveTab()]);
  const curHost = normalizeHostname(hostnameOf(tab?.url || ""));

  const curWrap = document.getElementById("sites-current");
  curWrap.innerHTML = "";
  if (curHost) {
    const r = map.get(curHost) || {
      domain: curHost, cookie: false, cookieActive: false,
      redact: false, redactActive: false, noblock: false, popup: "default",
    };
    curWrap.appendChild(buildSiteRow(r));
  } else {
    const p = document.createElement("p");
    p.className = "hint";
    p.style.margin = "0";
    p.textContent = "Open a normal web page to manage it here.";
    curWrap.appendChild(p);
  }

  const listWrap = document.getElementById("sites-list");
  listWrap.innerHTML = "";
  const rows = [...map.values()]
    .filter((r) => r.domain !== curHost)
    .sort((a, b) => a.domain.localeCompare(b.domain));
  if (rows.length === 0) {
    const p = document.createElement("p");
    p.className = "hint";
    p.style.margin = "0";
    p.textContent = "No saved sites yet.";
    listWrap.appendChild(p);
  } else {
    for (const r of rows) listWrap.appendChild(buildSiteRow(r));
  }
}

// Master on/off for realtime auto-redact.
const chkSensorEnabled = document.getElementById("chk-sensor-enabled");
isSensorEnabled().then((on) => {
  chkSensorEnabled.checked = on;
});
chkSensorEnabled.onchange = async () => {
  await setSensorEnabled(chkSensorEnabled.checked);
  showStatus(chkSensorEnabled.checked ? "Auto-redact enabled." : "Auto-redact disabled.");
};

// ---------- Popup blocker (Protect tab; per-site lists in the Sites matrix) ----------
async function renderPopblock() {
  // The popup-blocker checkboxes live inside the shared all-sites gate (see renderGlobalGate).
  // They're addressed by id, so render unconditionally — hidden elements take the values
  // harmlessly until the gate is unlocked.
  const [enabled, cfg] = await Promise.all([isPbEnabled(), getPbConfig()]);
  document.getElementById("chk-pb-enabled").checked = enabled;
  document.getElementById("chk-pb-strict").checked = !!cfg.strict;
  document.getElementById("chk-pb-sameorigin").checked = !!cfg.allowSameOrigin;
  document.getElementById("chk-pb-remember").checked = cfg.rememberActions !== false;
  document.getElementById("inp-pb-countdown").value = cfg.countdown || 5;
}

// ---------- All-sites gate (shared by cosmetic / consent / popup blocker) ----------
// One permission grant unlocks every feature that runs a content script on all pages.
// Once granted, each feature is a plain checkbox that writes its own flag; background.js
// registers/unregisters the matching script via storage.onChanged.
async function renderGlobalGate() {
  const granted = await isGlobalGranted();
  document.getElementById("global-gate-locked").style.display = granted ? "none" : "";
  document.getElementById("global-gate-unlocked").style.display = granted ? "" : "none";
  // The element blocker (Block + saved rules) shares the same all-sites grant.
  const ebLocked = document.getElementById("elemblock-locked");
  const ebUnlocked = document.getElementById("elemblock-unlocked");
  if (ebLocked && ebUnlocked) {
    ebLocked.style.display = granted ? "none" : "";
    ebUnlocked.style.display = granted ? "" : "none";
    if (granted) renderMyRules();
  }
}
document.getElementById("btn-global-grant").onclick = async () => {
  try {
    const granted = await chrome.permissions.request({ origins: ["*://*/*"] });
    if (granted) {
      showStatus("All-sites features unlocked — turn on the ones you want.");
      await renderGlobalGate();
      await renderAdblock();
      await renderPopblock();
    } else {
      showStatus("Permission denied.", true);
    }
  } catch (err) {
    showStatus("Couldn't request permission: " + err.message, true);
  }
};
document.getElementById("chk-pb-enabled").onchange = async (e) => {
  await setPbEnabled(e.target.checked);
  showStatus(e.target.checked ? "Popup blocker enabled." : "Popup blocker disabled.");
};
document.getElementById("chk-pb-strict").onchange = async (e) => {
  await setPbFlag("strict", e.target.checked);
  showStatus("Settings saved. Reload the page for them to take effect.");
};
document.getElementById("chk-pb-sameorigin").onchange = async (e) => {
  await setPbFlag("allowSameOrigin", e.target.checked);
  showStatus("Settings saved.");
};
document.getElementById("chk-pb-remember").onchange = async (e) => {
  await setPbFlag("rememberActions", e.target.checked);
  showStatus(
    e.target.checked
      ? "Will remember your choice per popup and auto-apply after a countdown."
      : "Won't auto-apply remembered choices.",
  );
};
document.getElementById("inp-pb-countdown").onchange = async (e) => {
  const n = await setPbCountdown(e.target.value);
  e.target.value = n;
  showStatus(`Countdown set to ${n}s.`);
};
document.getElementById("btn-pb-forget").onclick = async () => {
  await clearPbHostActions();
  showStatus("Forgot all remembered popup choices.");
};

// ---------- Ad / tracker blocker ----------
function extendedStatusText(meta) {
  if (!meta) return "Not downloaded yet.";
  if (!meta.ok) return "Last update failed" + (meta.error ? ` (${meta.error})` : "") + ".";
  const when = meta.at ? new Date(meta.at).toLocaleString() : "";
  return `${meta.count || 0} rules${meta.source ? ` (${meta.source})` : ""}${when ? ` · ${when}` : ""}`;
}
async function renderAdblock() {
  const { ads, trackers } = await getAdblockPrefs();
  document.getElementById("chk-adblock-ads").checked = ads;
  document.getElementById("chk-adblock-trackers").checked = trackers;

  const [granted, cosmetic, consent, scriptlets, ytSkip, paramStrip, extended, extMeta] = await Promise.all([
    isGlobalGranted(),
    isCosmeticEnabled(),
    isConsentEnabled(),
    isScriptletsEnabled(),
    isYtSkipEnabled(),
    isParamStripEnabled(),
    isExtendedEnabled(),
    getExtendedMeta(),
  ]);
  // Cosmetic / consent / scriptlets / param-strip live inside the shared all-sites gate (see
  // renderGlobalGate). Their checkboxes are hidden until granted; set them regardless.
  document.getElementById("chk-adblock-cosmetic").checked = cosmetic;
  document.getElementById("chk-adblock-consent").checked = consent;
  document.getElementById("chk-adblock-scriptlets").checked = scriptlets;
  document.getElementById("chk-yt-skip").checked = ytSkip;
  document.getElementById("chk-adblock-paramstrip").checked = paramStrip;
  document.getElementById("chk-adblock-extended").checked = extended;
  document.getElementById("adblock-extended-status").textContent = extendedStatusText(extMeta);
}
document.getElementById("chk-adblock-ads").onchange = async (e) => {
  await setAdblockAds(e.target.checked);
  showStatus(e.target.checked ? "Ad blocking on." : "Ad blocking off.");
};
document.getElementById("chk-adblock-trackers").onchange = async (e) => {
  await setAdblockTrackers(e.target.checked);
  showStatus(e.target.checked ? "Tracker blocking on." : "Tracker blocking off.");
};
document.getElementById("chk-adblock-cosmetic").onchange = async (e) => {
  await setCosmeticEnabled(e.target.checked);
  showStatus(e.target.checked ? "Element hiding on. Reload the page." : "Element hiding off.");
};
document.getElementById("chk-adblock-consent").onchange = async (e) => {
  await setConsentEnabled(e.target.checked);
  showStatus(e.target.checked ? "Cookie-banner auto-reject on. Reload the page." : "Auto-reject off.");
};
document.getElementById("chk-adblock-scriptlets").onchange = async (e) => {
  await setScriptletsEnabled(e.target.checked);
  showStatus(e.target.checked ? "Anti-adblock scriptlets on. Reload the page." : "Anti-adblock scriptlets off.");
};
document.getElementById("chk-yt-skip").onchange = async (e) => {
  await setYtSkipEnabled(e.target.checked);
  showStatus(e.target.checked ? "Auto-skip YouTube ads on. Reload the page." : "Auto-skip YouTube ads off.");
};
document.getElementById("chk-adblock-paramstrip").onchange = async (e) => {
  await setParamStripEnabled(e.target.checked);
  showStatus(e.target.checked ? "Tracking-parameter stripping on." : "Tracking-parameter stripping off.");
};
document.getElementById("chk-adblock-extended").onchange = async (e) => {
  await setExtendedEnabled(e.target.checked);
  showStatus(e.target.checked ? "Extended blocklist on (applying…)." : "Extended blocklist off.");
  setTimeout(renderAdblock, 2000);
};
document.getElementById("btn-adblock-extended-update").onclick = async () => {
  showStatus("Downloading extended blocklist…");
  try {
    const meta = await chrome.runtime.sendMessage({ cmd: "adblock-update-extended" });
    if (meta?.ok) {
      await setExtendedEnabled(true);
      showStatus(`Extended blocklist updated: ${meta.count} rules (${meta.source}).`);
    } else {
      showStatus("Update failed: " + (meta?.error || "unknown"), true);
    }
    await renderAdblock();
  } catch (err) {
    showStatus("Update failed: " + err.message, true);
  }
};

// ---------- Clear cache ----------
document.getElementById("btn-clear-cache").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.url) {
    showStatus("Couldn't read the active tab's URL.", true);
    return;
  }
  const origin = new URL(tab.url).origin;
  const host = hostnameOf(tab.url);
  // Clearing the cache doesn't log you out, so a plain OK/Cancel confirm is enough.
  const ok = await askConfirm({ message: `Clear the page cache for ${host}?` });
  if (!ok) return;
  try {
    await chrome.browsingData.remove({ origins: [origin] }, { cache: true, cacheStorage: true });
    showStatus("Page cache cleared.");
    // Toast shown after the reload completes so it isn't wiped too.
    if (chkAutoRefresh.checked) {
      await chrome.tabs.reload(tab.id);
      await waitForTabComplete(tab.id);
    }
    await showToastInTab(tab.id, `${host} cache cleared`);
  } catch (err) {
    showStatus("Couldn't clear the cache: " + err.message, true);
  }
};

// ---------- Clear cookies & data (full log out) ----------
// One button (merged): wipes the whole origin via browsingData — cookies + localStorage + IndexedDB
// + service workers + cache — so it reliably logs you out even when the session lives in storage
// rather than cookies (or on a parent-domain cookie a per-host query would miss). browsingData needs
// no host permission, so this works WITHOUT allowlisting (no "not on the allowlist" error). The
// confirm requires typing the domain name.
document.getElementById("btn-clear-cookies").onclick = async () => {
  const tab = await getActiveTab();
  let origin, host, proto;
  try { const u = new URL(tab?.url || ""); origin = u.origin; host = u.hostname; proto = u.protocol; }
  catch { showStatus("Open a normal web page first.", true); return; }
  if (!/^https?:$/.test(proto)) { showStatus("Only works on http(s) pages.", true); return; }
  const ok = await askConfirm({
    message: `Clear all cookies & site data for ${host}? This wipes cookies, localStorage, IndexedDB, service workers and cache — you'll be logged out. Type "${host}" to confirm.`,
    requireText: host,
    danger: true,
  });
  if (!ok) return;
  try {
    await chrome.browsingData.remove(
      { origins: [origin] },
      { cookies: true, localStorage: true, indexedDB: true, serviceWorkers: true, cacheStorage: true, cache: true },
    );
    showStatus(`Cookies & site data cleared for ${host} — logged out.`);
    if (chkAutoRefresh.checked && tab?.id) {
      await chrome.tabs.reload(tab.id);
      await waitForTabComplete(tab.id);
    }
    await showToastInTab(tab?.id, `${host} — cookies & site data cleared (logged out)`);
  } catch (err) {
    showStatus("Couldn't clear site data: " + err.message, true);
  }
};

// ---------- Screenshot ----------
// The popup closes after sending the capture command, because background.js carries
// the process on (including when the user needs to interact with the page).
async function triggerCapture(mode) {
  const tab = await getActiveTab();
  if (!tab?.id) {
    showStatus("Couldn't get the active tab.", true);
    return;
  }
  const output = chkSaveFile.checked ? "file" : "clipboard";
  const redact = chkRedact.checked;
  chrome.runtime.sendMessage({ type: "capture", mode, output, tab, redact });
  window.close();
}

document.getElementById("btn-capture-area").onclick = () => triggerCapture("area");
document.getElementById("btn-capture-screen").onclick = () => triggerCapture("screen");
document.getElementById("btn-capture-full").onclick = () => triggerCapture("full");
document.getElementById("btn-capture-stitch").onclick = () => triggerCapture("full-stitch");

// ---------- Capture status from a previous run ----------
// Capture (screenshot) runs in background.js because this popup is closed during it.
// When the popup reopens, show the last capture result (if it happened within the last
// 30 seconds) so success/failure never has to be guessed.
const CAPTURE_STATUS_MAX_AGE_MS = 30_000;
async function showPendingCaptureStatus() {
  const { captureStatus } = await chrome.storage.local.get("captureStatus");
  if (!captureStatus) return;
  await chrome.storage.local.remove("captureStatus");
  if (Date.now() - captureStatus.at > CAPTURE_STATUS_MAX_AGE_MS) return;

  const outputLabel = captureStatus.output === "file" ? "saved as a file" : "copied to the clipboard";
  if (captureStatus.ok) {
    showStatus(`Screenshot (${captureStatus.mode}) ${outputLabel}.`);
  } else {
    showStatus(`Screenshot (${captureStatus.mode}) failed: ${captureStatus.error}`, true);
  }
}

// ---------- Init ----------
updateButtons();
loadPrefs();
renderSites();
renderGlobalGate();
renderPopblock();
renderAdblock();
showPendingCaptureStatus();

// ---------- Dev tools ----------
// Faker form-fill: inject filler.js into the active tab.
const chkFakerSkip = document.getElementById("chk-faker-skip");
chrome.storage.local.get("fakerSkipFilled").then((v) => {
  chkFakerSkip.checked = v.fakerSkipFilled === true;
});
chkFakerSkip.addEventListener("change", () => {
  chrome.storage.local.set({ fakerSkipFilled: chkFakerSkip.checked });
});
document.getElementById("btn-fill-form").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.id) { showStatus("No active tab.", true); return; }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["filler.js"] });
    showStatus("Form filled with dummy data.");
  } catch (err) {
    showStatus("Couldn't fill the form: " + err.message, true);
  }
};

// Font inspector: inject fontinspector.js (toggle).
document.getElementById("btn-copy-unlock").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.id) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["copyunlock.js"] });
    window.close();
  } catch (err) {
    showStatus("Can't run on this page: " + err.message, true);
  }
};
// Dark mode reflects its on/off state per tab (the content script sets window.__yoshtoolDarkMode).
async function refreshDarkBtn() {
  const btn = document.getElementById("btn-dark-mode");
  const label = btn?.querySelector(".dm-label");
  if (!label) return;
  try {
    const tab = await getActiveTab();
    if (!tab?.id) return;
    const [{ result } = {}] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => !!window.__yoshtoolDarkMode,
    });
    btn.dataset.on = result ? "1" : "0";
    label.textContent = result ? "Turn off dark mode" : "Turn on dark mode";
  } catch (err) {
    /* restricted page (chrome://, Web Store) — leave the default label */
  }
}
// Inject dark mode, seeding the chosen engine (dynamic | filter) that darkmode.js reads.
async function injectDarkMode(tabId) {
  const mode = document.getElementById("dark-mode-mode")?.value === "filter" ? "filter" : "dynamic";
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (m) => { window.__yoshtoolDarkModePref = m; },
    args: [mode],
  });
  await chrome.scripting.executeScript({ target: { tabId }, files: ["darkmode.js"] });
}
document.getElementById("btn-dark-mode").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.id) return;
  try {
    await injectDarkMode(tab.id);
    await refreshDarkBtn(); // show the new state instead of closing the popup
  } catch (err) {
    showStatus("Can't run on this page: " + err.message, true);
  }
};
// Engine picker (Dynamic / Filter). Stored in chrome.storage; if dark mode is already on this tab,
// re-apply so the switch takes effect immediately (toggle off, then on with the new engine).
(() => {
  const sel = document.getElementById("dark-mode-mode");
  if (!sel) return;
  chrome.storage.local.get("darkModeMode").then((r) => {
    sel.value = r && r.darkModeMode === "filter" ? "filter" : "dynamic";
  });
  sel.onchange = async () => {
    await chrome.storage.local.set({ darkModeMode: sel.value });
    showStatus("Dark mode engine: " + (sel.value === "filter" ? "Filter (invert)" : "Dynamic") + ".");
    const tab = await getActiveTab();
    if (!tab?.id) return;
    try {
      const [{ result } = {}] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => !!window.__yoshtoolDarkMode,
      });
      if (result) {
        await injectDarkMode(tab.id); // turn off (current engine)
        await injectDarkMode(tab.id); // turn on with the new engine
        await refreshDarkBtn();
      }
    } catch (e) { /* restricted page — ignore */ }
  };
})();
refreshDarkBtn();

// Translate: target-language picker + "select text to translate" mode.
(() => {
  const sel = document.getElementById("translate-target");
  if (!sel) return;
  for (const [code, label] of TARGET_LANGUAGES) {
    const o = document.createElement("option");
    o.value = code;
    o.textContent = label;
    sel.appendChild(o);
  }
  chrome.storage.local.get("translateTarget", (r) => {
    sel.value = (r && r.translateTarget) || "id";
  });
  sel.onchange = () => {
    chrome.storage.local.set({ translateTarget: sel.value });
    showStatus("Translate to " + (sel.options[sel.selectedIndex]?.textContent || sel.value) + ".");
  };
})();
// Selection helper toggle (quick Translate/Font pill on text select). Enabling may prompt for the
// all-sites permission; the popup can close during the dialog, so the background's onAdded persists
// the choice — re-reading on next open reflects it.
(async () => {
  const chk = document.getElementById("chk-sel-helper");
  if (!chk) return;
  chk.checked = await isSelHelperEnabled();
  chk.onchange = async () => {
    if (chk.checked) {
      const ok = await enableSelectionHelper();
      if (!ok) {
        chk.checked = false;
        showStatus("Permission denied — selection helper not enabled.", true);
      } else {
        showStatus("Selection helper on. Reload open tabs for it to take effect.");
      }
    } else {
      await disableSelectionHelper();
      showStatus("Selection helper off.");
    }
  };
})();
// Floating rail toggle (edge sidebar launcher). Enabling may prompt for the all-sites permission;
// the popup can close during the dialog, so the background's onAdded persists the choice.
(async () => {
  const chk = document.getElementById("chk-rail");
  if (!chk) return;
  chk.checked = await isRailEnabled();
  chk.onchange = async () => {
    if (chk.checked) {
      const ok = await enableFloatingRail();
      if (!ok) {
        chk.checked = false;
        showStatus("Permission denied — floating rail not enabled.", true);
      } else {
        showStatus("Floating rail on. Reload open tabs for it to take effect.");
      }
    } else {
      await disableFloatingRail();
      showStatus("Floating rail off.");
    }
    refreshRailHiddenNote();
  };
})();
// Live ping chip on the rail — a plain storage flag the rail content script reads (no permission).
(async () => {
  const chk = document.getElementById("chk-rail-ping");
  if (!chk) return;
  const { railPing } = await chrome.storage.local.get("railPing");
  chk.checked = railPing === true;
  chk.onchange = async () => {
    await chrome.storage.local.set({ railPing: chk.checked });
    showStatus(chk.checked ? "Live ping on the rail — on (reload open tabs)." : "Rail ping off.");
  };
})();
// Show the live ping on the extension's toolbar icon badge (background reads the "pingBadge" flag).
(async () => {
  const chk = document.getElementById("chk-ping-badge");
  if (!chk) return;
  const { pingBadge } = await chrome.storage.local.get("pingBadge");
  chk.checked = pingBadge === true;
  chk.onchange = async () => {
    await chrome.storage.local.set({ pingBadge: chk.checked });
    showStatus(chk.checked ? "Ping on the icon — on (shows while a ping is running)." : "Ping-on-icon off.");
  };
})();
// Recovery for the per-site "hide rail" (×): the rail's × adds the host to railDisabledHosts, which
// persists across reloads — so without this there's no way to bring it back. Surface it here.
async function refreshRailHiddenNote() {
  const note = document.getElementById("rail-hidden-note");
  if (!note) return;
  note.textContent = "";
  note.style.display = "none";
  if (!(await isRailEnabled())) return;
  const tab = await getActiveTab();
  const host = normalizeHostname(hostnameOf(tab?.url || ""));
  const { railDisabledHosts } = await chrome.storage.local.get("railDisabledHosts");
  const list = Array.isArray(railDisabledHosts) ? railDisabledHosts : [];
  const mkBtn = (label, onClick) => {
    const b = document.createElement("button");
    b.className = "btn-ghost";
    b.textContent = label;
    b.style.cssText = "flex:none;padding:2px 9px;font-size:11px;margin-left:6px";
    b.onclick = onClick;
    return b;
  };
  if (host && list.includes(host)) {
    note.style.display = "";
    note.append(document.createTextNode(`Rail hidden on ${host}.`));
    note.append(mkBtn("Show here", async () => {
      await chrome.storage.local.set({ railDisabledHosts: list.filter((h) => h !== host) });
      showStatus(`Rail shown again on ${host}.`);
      refreshRailHiddenNote();
    }));
  } else if (list.length) {
    note.style.display = "";
    note.append(document.createTextNode(`Rail hidden on ${list.length} site${list.length > 1 ? "s" : ""}.`));
    note.append(mkBtn("Reset", async () => {
      await chrome.storage.local.set({ railDisabledHosts: [] });
      showStatus("Rail restored on all sites.");
      refreshRailHiddenNote();
    }));
  }
}
refreshRailHiddenNote();

// Custom CSS per site — persistent, injected on every load by userstyle.js (registered by the
// background for the hosts that have CSS + permission). Save stores it + requests this site's
// permission; it's also applied to the active tab immediately (same <style> id the content script
// uses) for instant feedback.
(async () => {
  const hostEl = document.getElementById("css-host");
  const editor = document.getElementById("css-editor");
  const saveBtn = document.getElementById("btn-css-save");
  const clearBtn = document.getElementById("btn-css-clear");
  if (!editor || !saveBtn) return;

  const tab = await getActiveTab();
  const host = normalizeHostname(hostnameOf(tab?.url || ""));
  if (hostEl) hostEl.textContent = host || "this site";
  if (!host) {
    editor.disabled = saveBtn.disabled = clearBtn.disabled = true;
    editor.placeholder = "Open a normal web page to add CSS.";
    return;
  }
  const { siteCss } = await chrome.storage.local.get("siteCss");
  editor.value = (siteCss && siteCss[host]) || "";

  // Apply/remove the CSS in the active tab now, using the same <style> id userstyle.js uses, so a
  // re-save updates in place instead of stacking. activeTab covers this (user clicked in the popup).
  async function applyNow(css) {
    if (!tab?.id) return;
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [css],
        func: (css) => {
          const ID = "__yoshtool_userstyle";
          let el = document.getElementById(ID);
          if (!css) { if (el) el.remove(); return; }
          if (!el) { el = document.createElement("style"); el.id = ID; (document.head || document.documentElement).appendChild(el); }
          el.textContent = css;
        },
      });
    } catch (e) { /* restricted page */ }
  }

  async function store(css) {
    const cur = (await chrome.storage.local.get("siteCss")).siteCss || {};
    if (css.trim()) cur[host] = css; else delete cur[host];
    await chrome.storage.local.set({ siteCss: cur });
  }

  saveBtn.onclick = async () => {
    const css = editor.value;
    await store(css);
    await applyNow(css);
    if (css.trim()) {
      const ok = await enableSiteCss(host);
      showStatus(ok ? `Custom CSS saved for ${host}.` : "Saved, but permission was denied — it won't persist across reloads until allowed.", !ok);
    } else {
      showStatus(`Custom CSS cleared for ${host}.`);
    }
  };
  clearBtn.onclick = async () => {
    editor.value = "";
    await store("");
    await applyNow("");
    showStatus(`Custom CSS cleared for ${host}.`);
  };
})();
document.getElementById("btn-translate").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.id) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["translate-overlay.js"] });
    window.close();
  } catch (err) {
    showStatus("Can't run on this page: " + err.message, true);
  }
};
// Full-page translate: inject fullpage-translate.js (toggle). It collects block text, batches it to
// the background, and inserts translations beneath each block. Popup closes; a toast reports progress.
document.getElementById("btn-translate-page").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.id) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["fullpage-translate.js"] });
    window.close();
  } catch (err) {
    showStatus("Can't run on this page: " + err.message, true);
  }
};

// Tech profiler: ask the background to scan the active tab and render detected technologies grouped
// by category. The popup stays open (scan is quick).
function renderTechResults(box, techs) {
  box.textContent = "";
  if (!techs.length) { box.textContent = "No known technologies detected."; return; }
  const summary = document.createElement("p");
  summary.className = "hint";
  summary.style.margin = "0 0 4px";
  summary.textContent = `${techs.length} technolog${techs.length === 1 ? "y" : "ies"} detected`;
  box.appendChild(summary);
  const groups = new Map();
  for (const t of techs) {
    const cat = (t.categories[0] && t.categories[0].name) || "Other";
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(t);
  }
  for (const [cat, items] of groups) {
    const h = document.createElement("div");
    h.textContent = cat;
    h.style.cssText = "font-size:10.5px;text-transform:uppercase;letter-spacing:.4px;opacity:.6;margin:8px 0 2px";
    box.appendChild(h);
    for (const t of items) {
      const label = t.name + (t.version ? " " + t.version : "");
      const row = document.createElement(t.website ? "a" : "div");
      if (t.website) { row.href = t.website; row.target = "_blank"; row.rel = "noopener"; row.title = t.description || t.website; }
      row.textContent = label;
      row.style.cssText = "display:block;padding:2px 0;font-size:12.5px;color:inherit;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
      box.appendChild(row);
    }
  }
}
document.getElementById("btn-tech-detect").onclick = async () => {
  const tab = await getActiveTab();
  const box = document.getElementById("tech-results");
  if (!tab?.id) { showStatus("No active tab.", true); return; }
  box.style.cssText = "display:block;margin-top:8px;max-height:240px;overflow:auto";
  box.textContent = "Scanning…";
  try {
    const res = await chrome.runtime.sendMessage({ cmd: "tech-detect", tabId: tab.id });
    if (!res || !res.ok) { box.textContent = res?.error || "Detection failed."; return; }
    renderTechResults(box, res.technologies);
  } catch (err) {
    box.textContent = "Failed: " + err.message;
  }
};

// ---- Performance (Core Web Vitals + load timing) ----
function perfMetricRow(label, name, value, display) {
  const r = perfRate(name, value);
  const color = r === "good" ? "var(--success)" : r === "needs-improvement" ? "var(--warn)" : r === "poor" ? "var(--danger)" : "var(--text-dim)";
  const row = document.createElement("div");
  row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 0;font-size:12.5px";
  const l = document.createElement("span"); l.textContent = label; l.style.opacity = ".85";
  const v = document.createElement("span"); v.textContent = display;
  v.style.cssText = "font-variant-numeric:tabular-nums;font-weight:600;color:" + color;
  row.append(l, v);
  return row;
}
function perfResRow(url, val) {
  let short = url;
  try { const u = new URL(url); short = (u.pathname.split("/").pop() || u.hostname) || url; } catch (e) {}
  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:8px;justify-content:space-between;font-size:11.5px;padding:1px 0";
  const l = document.createElement("span"); l.textContent = short; l.title = url;
  l.style.cssText = "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.8";
  const v = document.createElement("span"); v.textContent = val;
  v.style.cssText = "font-variant-numeric:tabular-nums;opacity:.9";
  row.append(l, v);
  return row;
}
function renderPerf(box, d, profile, throttled) {
  box.textContent = "";
  box.style.cssText = "display:block;margin-top:8px";
  if (!d) { box.textContent = "No data."; return; }
  if (profile) {
    const head = document.createElement("div");
    head.style.cssText = "font-size:12px;font-weight:600;margin-bottom:4px";
    head.textContent = (profile === "mobile" ? "Mobile" : "Desktop") + (throttled ? " · Slow-4G + 4× CPU" : " · unthrottled");
    box.appendChild(head);
  }
  const section = (title) => {
    const h = document.createElement("div");
    h.textContent = title;
    h.style.cssText = "font-size:10.5px;text-transform:uppercase;letter-spacing:.4px;opacity:.6;margin:8px 0 2px";
    box.appendChild(h);
  };
  section("Core Web Vitals");
  box.appendChild(perfMetricRow("FCP", "fcp", d.fcp, fmtDuration(d.fcp)));
  box.appendChild(perfMetricRow("LCP", "lcp", d.lcp, fmtDuration(d.lcp)));
  box.appendChild(perfMetricRow("CLS", "cls", d.cls, d.cls != null ? d.cls.toFixed(3) : "—"));
  box.appendChild(perfMetricRow("Interaction (worst)", "inp", d.inp, d.inp != null ? fmtDuration(d.inp) : "—"));
  if (d.nav) {
    section("Load timing");
    box.appendChild(perfMetricRow("TTFB", "ttfb", d.nav.ttfb, fmtDuration(d.nav.ttfb)));
    box.appendChild(perfMetricRow("DOMContentLoaded", null, null, fmtDuration(d.nav.dcl)));
    box.appendChild(perfMetricRow("Load", "load", d.nav.load, fmtDuration(d.nav.load)));
    const phases = document.createElement("p");
    phases.className = "hint"; phases.style.margin = "2px 0 0";
    phases.textContent = `DNS ${fmtDuration(d.nav.dns)} · TCP ${fmtDuration(d.nav.tcp)} · TLS ${fmtDuration(d.nav.tls)} · ${fmtBytes(d.nav.transferSize)} transferred`;
    box.appendChild(phases);
  }
  if (d.res && d.res.slowest && d.res.slowest.length) {
    section("Slowest resources");
    for (const r of d.res.slowest.slice(0, 3)) box.appendChild(perfResRow(r.name, fmtDuration(r.duration)));
  }
  if (d.res && d.res.heaviest && d.res.heaviest.length) {
    section("Heaviest resources");
    for (const r of d.res.heaviest.slice(0, 3)) box.appendChild(perfResRow(r.name, fmtBytes(r.transferSize)));
  }
  const note = document.createElement("p");
  note.className = "hint"; note.style.margin = "8px 0 0";
  note.textContent = "Lab run (cold reload). One run — numbers vary between runs; this isn't Google's field (CrUX) data.";
  box.appendChild(note);
}
// Lab test: background cold-reloads the page under a profile (Mobile throttled / Desktop) and measures.
async function runPerfTest(profile) {
  const tab = await getActiveTab();
  const box = document.getElementById("perf-results");
  if (!tab?.id) { showStatus("No active tab.", true); return; }
  box.style.display = "block";
  box.textContent = `Running ${profile === "mobile" ? "Mobile" : "Desktop"} test — reloading the page…`;
  try {
    const res = await chrome.runtime.sendMessage({ cmd: "perf-test", tabId: tab.id, profile });
    if (!res || !res.ok) { box.textContent = res?.error || "Test failed."; return; }
    renderPerf(box, res.data, res.profile, res.throttled);
  } catch (err) {
    box.textContent = "Test failed: " + err.message;
  }
}
document.getElementById("btn-perf-mobile").onclick = () => runPerfTest("mobile");
document.getElementById("btn-perf-desktop").onclick = () => runPerfTest("desktop");

// Open the floating on-page performance overlay (perf-overlay.js). Clear any stale run first so it
// opens on its controls, inject it, then close the popup so the overlay has the page to itself.
document.getElementById("btn-perf-overlay").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.id) { showStatus("No active tab.", true); return; }
  if (!/^https?:/.test(tab.url || "")) { showStatus("Open a normal web page first (not a chrome:// or Web Store page).", true); return; }
  try {
    await chrome.storage.local.remove("perfOverlayResult");
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["perf-overlay.js"] });
    window.close();
  } catch (err) {
    showStatus("Couldn't open the overlay: " + err.message, true);
  }
};

// ---- Dev converter (JWT / JSON / Base64 / URL) ----
(() => {
  const sel = document.getElementById("dev-op");
  const inEl = document.getElementById("dev-in");
  const outEl = document.getElementById("dev-out");
  const copyBtn = document.getElementById("dev-copy");
  if (!sel || !inEl || !outEl) return;
  for (const [value, label] of DEV_OPS) sel.add(new Option(label, value));
  const run = () => {
    const res = applyDevOp(sel.value, inEl.value);
    outEl.value = res.ok ? res.text : "⚠ " + res.error;
  };
  sel.addEventListener("change", run);
  inEl.addEventListener("input", run);
  if (copyBtn) copyBtn.onclick = async () => {
    try { await navigator.clipboard.writeText(outEl.value); copyBtn.textContent = "Copied ✓"; setTimeout(() => { copyBtn.textContent = "Copy output"; }, 1400); }
    catch (e) { showStatus("Copy failed.", true); }
  };
})();

// ---- Domain info (RDAP + DNS + security headers + rank) ----
function renderDomain(box, d) {
  box.textContent = "";
  box.style.cssText = "display:block;margin-top:8px";
  const section = (t) => { const h = document.createElement("div"); h.textContent = t; h.style.cssText = "font-size:10.5px;text-transform:uppercase;letter-spacing:.4px;opacity:.6;margin:8px 0 2px"; box.appendChild(h); };
  const kv = (k, v, title) => {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;justify-content:space-between;font-size:12.5px;padding:2px 0";
    const l = document.createElement("span"); l.textContent = k; l.style.opacity = ".8";
    const val = document.createElement("span"); val.textContent = v; val.style.cssText = "text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:200px"; if (title) val.title = title;
    row.append(l, val); box.appendChild(row);
  };
  const head = document.createElement("div"); head.style.cssText = "font-size:12px;font-weight:600;margin-bottom:2px"; head.textContent = d.host; box.appendChild(head);

  section("Registration");
  if (d.rdap) {
    kv("Registrar", d.rdap.registrar || "—", d.rdap.registrar);
    kv("Created", d.rdap.created ? `${fmtDate(d.rdap.created)} (${ageString(d.rdap.created)})` : "—");
    kv("Expires", d.rdap.expires ? `${fmtDate(d.rdap.expires)} (${ageString(d.rdap.expires)})` : "—");
  } else { kv("RDAP", "unavailable"); }

  const ranks = [];
  if (d.tranco != null) ranks.push("Tranco #" + d.tranco.toLocaleString());
  if (d.opr && d.opr.score != null) ranks.push("Authority " + d.opr.score + "/10" + (d.opr.rank ? " (OPR #" + d.opr.rank.toLocaleString() + ")" : ""));
  if (ranks.length) { section("Popularity / authority"); for (const r of ranks) kv(r.split(" ")[0], r.split(" ").slice(1).join(" ")); }

  if (d.security) {
    section("Security headers · grade " + d.security.grade + " (" + d.security.present + "/" + d.security.total + ")");
    for (const it of d.security.items) kv(it.label, it.present ? "✓" : "✗", it.value);
  }

  const dnsLines = [];
  for (const type of ["A", "MX", "NS"]) {
    const recs = (d.dns && d.dns[type]) || [];
    if (recs.length) dnsLines.push([type, recs.map((r) => r.data).slice(0, 4).join(", ")]);
  }
  if (dnsLines.length) { section("DNS"); for (const [t, v] of dnsLines) kv(t, v, v); }

  const note = document.createElement("p"); note.className = "hint"; note.style.margin = "8px 0 0";
  note.textContent = "Free, keyless lookups (RDAP / DNS-over-HTTPS / your page's headers / Tranco), best-effort.";
  box.appendChild(note);
}
document.getElementById("btn-domain").onclick = async () => {
  const tab = await getActiveTab();
  const box = document.getElementById("domain-results");
  if (!tab?.id || !tab.url) { showStatus("No active tab.", true); return; }
  box.style.display = "block";
  box.textContent = "Looking up…";
  try {
    const res = await chrome.runtime.sendMessage({ cmd: "domain-check", url: tab.url });
    if (!res || !res.ok) { box.textContent = res?.error || "Lookup failed."; return; }
    renderDomain(box, res);
  } catch (err) {
    box.textContent = "Lookup failed: " + err.message;
  }
};
(() => {
  const k = document.getElementById("opr-key");
  if (!k) return;
  chrome.storage.local.get("openPageRankKey").then((r) => { k.value = (r && r.openPageRankKey) || ""; });
  k.addEventListener("change", () => { chrome.storage.local.set({ openPageRankKey: k.value.trim() }); });
})();

// ---- Ping (latency) — a view over the background ping engine, which keeps running after the popup
// closes or the user switches tabs. Start/Stop message the service worker; the live buffer is read
// from chrome.storage.session (the fetch timing + ICMP-free HTTPS round-trip run in background.js). ----
(() => {
  const hostEl = document.getElementById("ping-host");
  const modeEl = document.getElementById("ping-mode");
  const toggle = document.getElementById("ping-toggle");
  const spark = document.getElementById("ping-spark");
  const statEl = document.getElementById("ping-stat");
  const connEl = document.getElementById("ping-conn");
  if (!toggle || !spark) return;

  // Shared target/mode (storage.local) — the Ping tool is where you set them; the rail chip + overview
  // reuse them. Default: neutral host 8.8.8.8, fixed mode (never auto-pings the current page).
  function syncModeUi() {
    const page = modeEl && modeEl.value === "page";
    if (hostEl) { hostEl.disabled = page; hostEl.style.opacity = page ? "0.5" : ""; }
  }
  (async () => {
    try {
      const r = await chrome.storage.local.get([PING_TARGET_KEY, PING_MODE_KEY]);
      if (hostEl) hostEl.value = (r && typeof r[PING_TARGET_KEY] === "string" && r[PING_TARGET_KEY].trim()) ? r[PING_TARGET_KEY].trim() : DEFAULT_PING_TARGET;
      if (modeEl) modeEl.value = normalizePingMode(r && r[PING_MODE_KEY]);
    } catch (e) {
      if (hostEl) hostEl.value = DEFAULT_PING_TARGET;
    }
    syncModeUi();
  })();
  async function persistCfg() {
    try {
      await chrome.storage.local.set({
        [PING_TARGET_KEY]: (hostEl && hostEl.value.trim()) || DEFAULT_PING_TARGET,
        [PING_MODE_KEY]: normalizePingMode(modeEl && modeEl.value),
      });
    } catch (e) {}
  }
  if (modeEl) modeEl.onchange = () => { syncModeUi(); persistCfg(); };
  if (hostEl) hostEl.addEventListener("change", persistCfg);

  // navigator.connection summary (Chromium only).
  try {
    const c = navigator.connection;
    if (c && connEl) connEl.textContent = `Conn: ${c.effectiveType || "?"}${c.rtt != null ? " ~" + c.rtt + "ms" : ""}${c.downlink != null ? " · " + c.downlink + "Mbps" : ""}`;
  } catch (e) {}

  let buf = [];
  let running = false;
  let curUrl = null;

  function drawSpark() {
    spark.style.display = "block";
    const dpr = window.devicePixelRatio || 1;
    const w = spark.clientWidth || 300, h = 40;
    spark.width = w * dpr; spark.height = h * dpr;
    const ctx = spark.getContext("2d");
    ctx.scale(dpr, dpr); ctx.clearRect(0, 0, w, h);
    const ok = buf.filter((v) => typeof v === "number");
    if (!ok.length) return;
    const max = Math.max(...ok), min = Math.min(...ok), range = max - min || 1, n = buf.length;
    const x = (i) => (n <= 1 ? 0 : (i / (n - 1)) * (w - 2) + 1);
    const y = (v) => h - 2 - ((v - min) / range) * (h - 6);
    const accent = (getComputedStyle(document.documentElement).getPropertyValue("--accent") || "#157c69").trim();
    ctx.strokeStyle = accent; ctx.lineWidth = 1.5; ctx.beginPath();
    let started = false;
    for (let i = 0; i < n; i++) { const v = buf[i]; if (typeof v !== "number") { started = false; continue; } const px = x(i), py = y(v); if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py); }
    ctx.stroke();
    ctx.fillStyle = "#dc2626";
    for (let i = 0; i < n; i++) { if (typeof buf[i] !== "number") { ctx.beginPath(); ctx.arc(x(i), h - 2, 1.5, 0, Math.PI * 2); ctx.fill(); } }
  }

  function render() {
    if (!running && !buf.length) { spark.style.display = "none"; statEl.textContent = ""; return; }
    const s = pingStats(buf);
    const last = buf.length ? buf[buf.length - 1] : null;
    if (s.min == null) {
      statEl.textContent = s.ok === 0 && s.count > 0
        ? `No response (${s.loss}% loss, ${s.count} tries)`
        : (running ? "Pinging " + (curUrl || "") + " …" : "");
    } else {
      statEl.textContent = `${last == null ? "—" : Math.round(last) + " ms"}  ·  min ${Math.round(s.min)} / avg ${Math.round(s.avg)} / max ${Math.round(s.max)} ms  ·  jitter ${Math.round(s.jitter)} ms${s.loss ? "  ·  " + s.loss + "% loss" : ""}${running ? "" : "  ·  stopped"}`;
    }
    drawSpark();
  }

  function applyState(st) {
    running = !!(st && st.pingActive);
    curUrl = st ? st.pingUrl : null;
    buf = Array.isArray(st && st.pingBuf) ? st.pingBuf.slice() : [];
    toggle.textContent = running ? "Stop" : "Start";
    render();
  }

  async function start() {
    const tab = await getActiveTab();
    const mode = normalizePingMode(modeEl && modeEl.value);
    const url = resolvePingUrl(mode, hostEl.value, tab && tab.url);
    if (!url) {
      showStatus(mode === "page" ? "Open a normal web page to ping this tab." : "Enter a host/IP to ping.", true);
      return;
    }
    await persistCfg();
    running = true; curUrl = url; buf = [];
    toggle.textContent = "Stop";
    statEl.textContent = "Pinging " + url + " …";
    drawSpark();
    try { await chrome.runtime.sendMessage({ cmd: "ping-start", url }); } catch (e) {}
  }
  async function stop() {
    running = false;
    toggle.textContent = "Start";
    render();
    try { await chrome.runtime.sendMessage({ cmd: "ping-stop" }); } catch (e) {}
  }

  toggle.onclick = () => { if (running) stop(); else start(); };

  // Live updates pushed by the background engine while the popup is open.
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "session") return;
      if (!changes.pingBuf && !changes.pingActive) return;
      if (changes.pingBuf) buf = Array.isArray(changes.pingBuf.newValue) ? changes.pingBuf.newValue.slice() : [];
      if (changes.pingActive) { running = !!changes.pingActive.newValue; toggle.textContent = running ? "Stop" : "Start"; }
      render();
    });
  } catch (e) {}

  // Reflect whatever the background is doing when the popup opens.
  (async () => {
    try { applyState(await chrome.storage.session.get(["pingActive", "pingUrl", "pingBuf"])); } catch (e) {}
  })();
})();

document.getElementById("btn-font-inspect").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.id) { showStatus("No active tab.", true); return; }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["fontinspector.js"] });
    window.close();
  } catch (err) {
    showStatus("Failed: " + err.message, true);
  }
};
// Inspect & edit: pick an element and edit it live (toggle).
document.getElementById("btn-edit-page").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.id) { showStatus("No active tab.", true); return; }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["editpage.js"] });
    window.close();
  } catch (err) {
    showStatus("Can't run on this page: " + err.message, true);
  }
};

// ---- Device mode (responsive / mobile simulation via CDP) ----
// The popup only sends sim-apply / sim-stop / sim-status; background.js drives chrome.debugger on
// the active tab. The popup stays open (applying is quick and non-interactive).
(() => {
  const sel = document.getElementById("sim-device");
  if (!sel) return;
  const customRow = document.getElementById("sim-custom");
  const wEl = document.getElementById("sim-w");
  const hEl = document.getElementById("sim-h");
  const dprEl = document.getElementById("sim-dpr");
  const pill = document.getElementById("sim-pill");
  const btnApply = document.getElementById("sim-apply");
  const btnRotate = document.getElementById("sim-rotate");
  const btnStop = document.getElementById("sim-stop");

  // Populate: Off, Phones, Tablets, Responsive (custom) — straight from the shared preset list.
  sel.add(new Option("Off (normal)", "off"));
  const phones = document.createElement("optgroup"); phones.label = "Phones";
  const tablets = document.createElement("optgroup"); tablets.label = "Tablets";
  for (const d of DEVICES) {
    const o = new Option(`${d.label} — ${d.width}×${d.height}`, d.id);
    (d.group === "tablet" ? tablets : phones).appendChild(o);
  }
  sel.appendChild(phones);
  sel.appendChild(tablets);
  sel.add(new Option("Responsive (custom)", "custom"));

  let landscape = false;

  function toggleCustom() {
    customRow.style.display = sel.value === "custom" ? "" : "none";
  }

  // "Frame view" — injects the bezel simulator as an OVERLAY on the active tab (address bar keeps the
  // site URL). Defaults to previewing the current page + the selected device (first phone for
  // Off/Custom). The overlay frames the current page reliably (same-origin); other URLs are best-effort.
  const btnFrameView = document.getElementById("btn-frame-view");
  if (btnFrameView) {
    btnFrameView.onclick = async () => {
      let device = sel.value;
      if (device === "off" || device === "custom" || !device) {
        const phone = DEVICES.find((d) => d.group === "phone" && d.mobile) || DEVICES[0];
        device = phone ? phone.id : "";
      }
      const tab = await getActiveTab();
      if (!tab?.id) { showStatus("No active tab.", true); return; }
      let url = "";
      try {
        const u = new URL(tab?.url || "");
        if (u.protocol === "http:" || u.protocol === "https:") url = u.href;
      } catch {}
      if (!url) { showStatus("Open a normal web page (http/https) to use Frame view.", true); return; }
      if (!(await isGlobalGranted())) {
        showStatus("Frame view needs all-sites access — enable it in Protect (popup blocker / rail) first.", true, true);
        return;
      }
      const res = await chrome.runtime.sendMessage({ type: "frame-overlay:open", tabId: tab.id, tabUrl: url, deviceId: device, url }).catch(() => null);
      if (res && res.ok) window.close();
      else showStatus("Couldn't open Frame view: " + ((res && res.error) || "unknown"), true, true);
    };
  }
  function buildState() {
    if (sel.value === "custom") {
      return {
        custom: {
          width: Number(wEl.value) || 390,
          height: Number(hEl.value) || 844,
          dpr: Number(dprEl.value) || 1,
        },
        landscape,
      };
    }
    return { deviceId: sel.value, landscape };
  }
  function renderPill(state) {
    if (!state) { pill.textContent = "Device mode off."; return; }
    pill.textContent = `On: ${state.label} · ${state.landscape ? "landscape" : "portrait"}`;
  }

  sel.addEventListener("change", toggleCustom);

  async function apply() {
    const tab = await getActiveTab();
    if (!tab?.id) { showStatus("No active tab.", true); return; }
    if (sel.value === "off") return stop();
    btnApply.disabled = true;
    try {
      const res = await chrome.runtime.sendMessage({ cmd: "sim-apply", tabId: tab.id, state: buildState() });
      if (res?.ok) {
        renderPill(res.state);
        showStatus(`Device mode on: ${res.state.label}.`);
      } else {
        const err = res?.error || "unknown error";
        const hint = /attached/i.test(err) ? " — close DevTools on this tab first." : "";
        showStatus(`Device mode failed: ${err}${hint}`, true);
      }
    } catch (err) {
      showStatus("Device mode failed: " + err.message, true);
    }
    btnApply.disabled = false;
  }

  async function stop() {
    const tab = await getActiveTab();
    if (!tab?.id) return;
    await chrome.runtime.sendMessage({ cmd: "sim-stop", tabId: tab.id }).catch(() => {});
    landscape = false;
    sel.value = "off";
    toggleCustom();
    renderPill(null);
    showStatus("Device mode off.");
  }

  btnApply.onclick = apply;
  btnStop.onclick = stop;
  btnRotate.onclick = () => {
    if (sel.value === "off") { showStatus("Pick a device first.", true); return; }
    landscape = !landscape;
    apply();
  };

  // Reflect the active tab's current device-mode state when the popup opens.
  (async () => {
    const tab = await getActiveTab();
    if (!tab?.id) return;
    const res = await chrome.runtime.sendMessage({ cmd: "sim-status", tabId: tab.id }).catch(() => null);
    const state = res?.state;
    if (!state) return;
    sel.value = state.custom ? "custom" : (state.deviceId || "off");
    landscape = !!state.landscape;
    if (state.custom) {
      wEl.value = state.custom.width;
      hEl.value = state.custom.height;
      dprEl.value = state.custom.dpr;
    }
    toggleCustom();
    renderPill(state);
  })();
})();

// ---- Element blocker (picker + zapper + saved rules) ----
// Zap: one-shot removal, works via activeTab (no all-sites grant needed).
document.getElementById("btn-zap").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.id) { showStatus("No active tab.", true); return; }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["zapper.js"] });
    window.close();
  } catch (err) {
    showStatus("Can't run on this page: " + err.message, true);
  }
};
// Enable (grant all-sites) — needed so saved blocks re-apply on reload.
document.getElementById("btn-elemblock-grant").onclick = async () => {
  const ok = await enableElementBlocker();
  if (ok) {
    showStatus("Element blocker enabled.");
    await renderGlobalGate();
  } else {
    showStatus("Permission denied.", true);
  }
};
// Block: pick an element to hide (persists per-site).
document.getElementById("btn-pick-block").onclick = async () => {
  const tab = await getActiveTab();
  if (!tab?.id) { showStatus("No active tab.", true); return; }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["picker.js"] });
    window.close();
  } catch (err) {
    showStatus("Can't run on this page: " + err.message, true);
  }
};
// Saved rules for the active tab's host (chips with a remove button). Reload to see a removal apply.
async function renderMyRules() {
  const wrap = document.getElementById("my-rules");
  if (!wrap) return;
  wrap.textContent = "";
  let host = "";
  try { const tab = await getActiveTab(); if (tab?.url) host = new URL(tab.url).hostname; } catch (e) {}
  const rules = host ? await listUserRulesForHost(host) : [];
  const title = document.createElement("p");
  title.className = "hint";
  title.style.margin = "8px 0 4px";
  title.textContent = rules.length
    ? "My blocks here (" + rules.length + ")"
    : (host ? "No saved blocks for " + (ruleDomain(host) || host) + "." : "Open a web page to manage blocks.");
  wrap.appendChild(title);
  for (const r of rules) {
    const row = document.createElement("div");
    row.className = "row";
    row.style.alignItems = "center";
    const code = document.createElement("code");
    code.textContent = (r.key === "*" ? "(all) " : "") + r.selector;
    code.title = r.key === "*" ? "All sites: " + r.selector : r.key + ": " + r.selector;
    code.style.cssText = "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;opacity:.85";
    const x = document.createElement("button");
    x.textContent = "×";
    x.title = "Remove this block";
    x.style.cssText = "flex:none;padding:2px 9px";
    x.onclick = async () => {
      await removeUserRule(r.key, r.selector);
      await renderMyRules();
      showStatus("Block removed. Reload the page to restore the element.");
    };
    row.append(code, x);
    wrap.appendChild(row);
  }
}

// Color picker (EyeDropper) + history.
const COLOR_HISTORY_KEY = "colorHistory";
const colorResult = document.getElementById("color-result");

function setCval(id, val) {
  const el = document.getElementById(id);
  el.querySelector(".v").textContent = val;
  el.dataset.val = val;
  el.title = val + " — click to copy";
}
const colorInputEl = document.getElementById("color-input");
const colorHexInputEl = document.getElementById("color-hex-input");
function renderColor(hex) {
  const c = normalizeColor(hex);
  if (!c) return;
  document.getElementById("color-swatch").style.background = c.hex;
  setCval("color-hex", c.hex);
  setCval("color-rgb", c.rgb);
  setCval("color-hsl", c.hsl);
  colorInputEl.value = c.hex; // native selector follows (live hex)
  colorResult.style.display = "block";
}
// Used by EXTERNAL sources (eyedropper/palette/history): set selector + text field + render.
function setPicker(hex) {
  const c = normalizeColor(hex);
  if (!c) return;
  colorHexInputEl.value = c.hex;
  renderColor(c.hex);
}
// Drag the color selector → live update.
colorInputEl.addEventListener("input", () => {
  colorHexInputEl.value = colorInputEl.value;
  renderColor(colorInputEl.value);
});
// Type hex manually → live (without writing back to the field so typing isn't disrupted).
colorHexInputEl.addEventListener("input", () => {
  const c = normalizeColor(colorHexInputEl.value.trim());
  if (c) renderColor(c.hex);
});
for (const btn of colorResult.querySelectorAll(".cval")) {
  btn.addEventListener("click", async () => {
    const v = btn.dataset.val || "";
    if (!v) return;
    try { await navigator.clipboard.writeText(v); showStatus("Copied: " + v); } catch { /* ignore */ }
  });
}

async function addColorHistory(hex) {
  const { [COLOR_HISTORY_KEY]: hist = [] } = await chrome.storage.local.get(COLOR_HISTORY_KEY);
  const next = [hex, ...hist.filter((h) => h !== hex)].slice(0, 12);
  await chrome.storage.local.set({ [COLOR_HISTORY_KEY]: next });
  renderHistory(next);
}
function renderHistory(hist) {
  const box = document.getElementById("color-history");
  const head = document.getElementById("color-history-head");
  head.style.display = hist.length ? "flex" : "none";
  box.innerHTML = "";
  for (const hex of hist) {
    const chip = document.createElement("div");
    chip.className = "chip";
    chip.style.background = hex;
    chip.title = hex + " — click to copy";
    chip.onclick = async () => {
      setPicker(hex);
      try { await navigator.clipboard.writeText(hex); showStatus("Copied: " + hex); } catch { /* ignore */ }
    };
    box.appendChild(chip);
  }
}
chrome.storage.local.get(COLOR_HISTORY_KEY).then((v) => {
  const hist = v[COLOR_HISTORY_KEY] || [];
  renderHistory(hist);
  setPicker(hist[0] || colorInputEl.value); // show the initial color + live hex
});

// Reset color history.
document.getElementById("btn-color-reset").onclick = async () => {
  await chrome.storage.local.set({ [COLOR_HISTORY_KEY]: [] });
  renderHistory([]);
  showStatus("Color history cleared.");
};

document.getElementById("btn-eyedropper").onclick = async () => {
  const tab = await getActiveTab();
  const url = tab?.url || "";
  const injectable = /^(https?|file|ftp):/i.test(url);
  // Normal page: pick the color ON THE PAGE (popup closes → doesn't block the selection).
  // The chosen color is auto-copied & added to history; visible when the popup reopens.
  if (tab?.id && injectable) {
    chrome.runtime.sendMessage({ type: "eyedropper", tab });
    window.close();
    return;
  }
  // A restricted page (chrome://, Web Store, etc.) can't be injected → fall back to the
  // native EyeDropper in the popup.
  if (!("EyeDropper" in window)) {
    showStatus("This page's colors can't be picked.", true);
    return;
  }
  try {
    const { sRGBHex } = await new window.EyeDropper().open();
    setPicker(sRGBHex);
    await addColorHistory(sRGBHex);
  } catch {
    // cancelled (Esc) — ignore
  }
};

// Extract the page's color palette. Toggle: click again while shown → hide.
document.getElementById("btn-palette").onclick = async () => {
  const wrap = document.getElementById("palette-wrap");
  const box = document.getElementById("palette-result");
  if (wrap.style.display !== "none") { wrap.style.display = "none"; box.innerHTML = ""; return; }
  const tab = await getActiveTab();
  if (!tab?.id) { showStatus("No active tab.", true); return; }
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const counts = new Map();
        for (const el of document.querySelectorAll("*")) {
          const cs = getComputedStyle(el);
          for (const prop of ["color", "background-color", "border-top-color"]) {
            const v = cs.getPropertyValue(prop);
            if (!v || v === "transparent" || /rgba\(0, 0, 0, 0\)/.test(v)) continue;
            counts.set(v, (counts.get(v) || 0) + 1);
          }
        }
        return [...counts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]).slice(0, 40);
      },
    });
    box.innerHTML = "";
    const seen = new Set();
    for (const raw of result || []) {
      const c = normalizeColor(raw);
      if (!c || seen.has(c.hex)) continue;
      seen.add(c.hex);
      const chip = document.createElement("div");
      chip.className = "chip";
      chip.style.background = c.hex;
      chip.title = c.hex + " — click to copy";
      chip.onclick = async () => { setPicker(c.hex); try { await navigator.clipboard.writeText(c.hex); showStatus("Copied: " + c.hex); } catch { /* ignore */ } };
      box.appendChild(chip);
    }
    document.getElementById("palette-head").textContent = `Page palette — ${box.children.length} colors (click to copy)`;
    wrap.style.display = box.children.length ? "block" : "none";
    if (!box.children.length) showStatus("No colors detected.", true);
  } catch (err) {
    showStatus("Couldn't extract the palette: " + err.message, true);
  }
};

// ---------- Sessions (Session Switcher, Phase 1) ----------
const sessionDomainEl = document.getElementById("session-domain");

function sessionDomain() {
  return (sessionDomainEl.value || "").trim().toLowerCase();
}

// Full hostname of the active tab (filled on init); drives the "include all subdomains" control.
let sessionTabHost = "";
const sessScopeRow = document.getElementById("sess-scope-row");
const sessScopeLabel = document.getElementById("sess-scope-label");
const chkSessionWide = document.getElementById("chk-session-wide");

// Show the "include all subdomains" control only when the tab host actually HAS a subdomain to
// widen from (reg !== host), and reflect whether the field is currently scoped to that reg domain.
async function renderSessionScope() {
  if (!sessScopeRow) return;
  const host = sessionTabHost;
  const reg = host ? registrableDomain(host) : "";
  if (!reg || reg === host) {
    sessScopeRow.style.display = "none";
    return;
  }
  sessScopeRow.style.display = "flex";
  sessScopeLabel.textContent = `Include all subdomains (${reg})`;
  chkSessionWide.checked = sessionDomain() === reg;
}

// Checking this scopes sessions to the registrable domain so cookies on sibling subdomains (e.g. a
// backend API host) are captured and switched too. It needs the broader *.<reg> host permission,
// so it reuses the cookie-allow flow (which opens Chrome's dialog and closes the popup).
if (chkSessionWide) {
  chkSessionWide.onchange = async () => {
    const host = sessionTabHost;
    const reg = host ? registrableDomain(host) : "";
    if (!reg || reg === host) return;
    if (chkSessionWide.checked) {
      // Persist the choice BEFORE requesting permission — permissions.request closes the popup,
      // so the next open re-reads this to default the field to the registrable domain.
      await setWideScope(reg, true);
      if (await isDomainGranted(reg)) {
        sessionDomainEl.value = reg;
        await renderSessions();
        await renderSessionScope();
        showStatus(`Sessions scoped to ${reg} (all subdomains).`);
      } else {
        const ok = await addDomainForHostname(reg); // opens Chrome's dialog; closes the popup
        if (!ok) {
          await setWideScope(reg, false);
          chkSessionWide.checked = false;
          showStatus(`Permission for ${reg} was declined.`, true);
        }
      }
    } else {
      await setWideScope(reg, false);
      sessionDomainEl.value = host;
      await renderSessions();
      await renderSessionScope();
      showStatus(`Sessions scoped back to ${host}.`);
    }
  };
}

// ---------- Session encryption (opt-in) ----------
// The key derived from the master passphrase is cached for the popup's lifetime after unlock
// and never persisted. Listing works while locked (metadata is clear text); saving, switching
// and updating need the key.
let sessionKey = null; // CryptoKey when unlocked, else null

// Returns null when encryption is OFF (no key needed), the CryptoKey when unlocked, or false
// when the user cancelled / mistyped the passphrase (the caller should then abort).
async function ensureSessionKey() {
  if (!(await isEncEnabled())) return null;
  if (sessionKey) return sessionKey;
  const pass = await askInput({ message: "Enter your session passphrase to unlock:", placeholder: "passphrase", password: true });
  if (pass === null) return false;
  try {
    sessionKey = await unlock(pass);
    renderEncUi();
    return sessionKey;
  } catch {
    showStatus("Wrong passphrase.", true);
    return false;
  }
}

async function renderEncUi() {
  const statusEl = document.getElementById("session-enc-status");
  const bEnc = document.getElementById("btn-session-enc");
  const bOff = document.getElementById("btn-session-enc-off");
  if (!statusEl || !bEnc || !bOff) return;
  const on = await isEncEnabled();
  if (!on) {
    statusEl.textContent = "Saved sessions are stored unencrypted.";
    bEnc.textContent = "🔒 Encrypt";
    bEnc.style.display = "";
    bOff.style.display = "none";
  } else {
    statusEl.textContent = sessionKey ? "🔒 Encrypted — unlocked." : "🔒 Encrypted — locked.";
    bEnc.textContent = "Unlock";
    bEnc.style.display = sessionKey ? "none" : "";
    bOff.style.display = "";
  }
}

document.getElementById("btn-session-enc").onclick = async () => {
  if (await isEncEnabled()) {
    const key = await ensureSessionKey(); // locked → prompt to unlock
    if (key && key !== false) showStatus("Sessions unlocked.");
    return;
  }
  const p1 = await askInput({
    message: "Set a passphrase to encrypt saved sessions. If you forget it, saved sessions can't be recovered.",
    placeholder: "new passphrase",
    password: true,
  });
  if (p1 === null) return;
  if (p1.length < 4) {
    showStatus("Passphrase must be at least 4 characters.", true);
    return;
  }
  const p2 = await askInput({ message: "Confirm passphrase:", placeholder: "repeat passphrase", password: true });
  if (p2 === null) return;
  if (p1 !== p2) {
    showStatus("Passphrases don't match.", true);
    return;
  }
  try {
    sessionKey = await enableEncryption(p1);
    showStatus("Encryption enabled — saved sessions are now encrypted.");
    renderEncUi();
    await renderSessions();
  } catch (err) {
    showStatus("Couldn't enable encryption: " + err.message, true);
  }
};

document.getElementById("btn-session-enc-off").onclick = async () => {
  const ok = await askConfirm({ message: "Disable encryption and store saved sessions as plain text again?" });
  if (!ok) return;
  const pass = await askInput({ message: "Enter your passphrase to disable encryption:", placeholder: "passphrase", password: true });
  if (pass === null) return;
  try {
    await disableEncryption(pass);
    sessionKey = null;
    showStatus("Encryption disabled.");
    renderEncUi();
    await renderSessions();
  } catch {
    showStatus("Wrong passphrase.", true);
  }
};

// Many SPAs (e.g. Supabase Auth → key `sb-<ref>-auth-token`) store the session in
// localStorage, not cookies. localStorage is per-ORIGIN and can only be read from a tab
// currently on that origin — so capture/apply only happens when the active tab is
// actually on the session's domain (guarded by the caller).
async function captureStorageFromTab(tabId) {
  const EMPTY = { local: {}, session: {}, idb: [] };
  if (tabId == null) return EMPTY;
  try {
    const [inj] = await chrome.scripting.executeScript({
      target: { tabId },
      func: async () => {
        const dump = (s) => {
          const o = {};
          try {
            for (let i = 0; i < s.length; i++) {
              const k = s.key(i);
              o[k] = s.getItem(k);
            }
          } catch (e) {}
          return o;
        };
        // IndexedDB: enumerate databases → object stores (+ schema) → records. Each record is
        // JSON.stringify-checked so non-serializable values (Blobs, etc.) are skipped rather
        // than breaking the whole capture. Covers SPAs that keep auth state in IndexedDB.
        const idb = [];
        try {
          const list = indexedDB.databases ? (await indexedDB.databases()) || [] : [];
          for (const info of list) {
            const dbName = info && info.name;
            if (!dbName) continue;
            try {
              const db = await new Promise((res, rej) => {
                const r = indexedDB.open(dbName);
                r.onsuccess = () => res(r.result);
                r.onerror = () => rej(r.error);
                r.onblocked = () => rej(new Error("blocked"));
              });
              const stores = [];
              for (const sn of Array.from(db.objectStoreNames)) {
                try {
                  const os = db.transaction(sn, "readonly").objectStore(sn);
                  const indexes = Array.from(os.indexNames).map((n) => {
                    const ix = os.index(n);
                    return { name: n, keyPath: ix.keyPath, unique: ix.unique, multiEntry: ix.multiEntry };
                  });
                  const getAll = (req) =>
                    new Promise((res, rej) => {
                      req.onsuccess = () => res(req.result);
                      req.onerror = () => rej(req.error);
                    });
                  const values = await getAll(os.getAll());
                  const outOfLine = os.keyPath == null;
                  const keys = outOfLine ? await getAll(os.getAllKeys()) : null;
                  const records = [];
                  for (let i = 0; i < values.length; i++) {
                    try {
                      const rec = outOfLine ? { key: keys[i], value: values[i] } : { value: values[i] };
                      JSON.stringify(rec); // skip non-serializable records
                      records.push(rec);
                    } catch (e) {}
                  }
                  stores.push({ name: sn, keyPath: os.keyPath, autoIncrement: os.autoIncrement, indexes, records });
                } catch (e) {}
              }
              idb.push({ name: dbName, version: db.version, stores });
              db.close();
            } catch (e) {}
          }
        } catch (e) {}
        return { local: dump(localStorage), session: dump(sessionStorage), idb };
      },
    });
    return inj?.result || EMPTY;
  } catch {
    return EMPTY;
  }
}

async function applyStorageToTab(tabId, storage) {
  if (tabId == null || !storage) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      args: [storage],
      func: async (st) => {
        const restore = (s, obj) => {
          try {
            s.clear();
            for (const k in obj) s.setItem(k, obj[k]);
          } catch (e) {}
        };
        restore(localStorage, (st && st.local) || {});
        restore(sessionStorage, (st && st.session) || {});
        // IndexedDB: recreate each captured database (schema + records). Delete the existing
        // DB first so the restored snapshot fully replaces it.
        for (const dbdef of (st && st.idb) || []) {
          if (!dbdef || !dbdef.name) continue;
          try {
            await new Promise((res) => {
              const r = indexedDB.deleteDatabase(dbdef.name);
              r.onsuccess = r.onerror = r.onblocked = () => res();
            });
            const db = await new Promise((res, rej) => {
              const open = indexedDB.open(dbdef.name, dbdef.version || 1);
              open.onupgradeneeded = () => {
                const d = open.result;
                for (const stt of dbdef.stores || []) {
                  try {
                    const os = d.createObjectStore(stt.name, {
                      keyPath: stt.keyPath == null ? undefined : stt.keyPath,
                      autoIncrement: !!stt.autoIncrement,
                    });
                    for (const ix of stt.indexes || []) {
                      try {
                        os.createIndex(ix.name, ix.keyPath, { unique: !!ix.unique, multiEntry: !!ix.multiEntry });
                      } catch (e) {}
                    }
                  } catch (e) {}
                }
              };
              open.onsuccess = () => res(open.result);
              open.onerror = () => rej(open.error);
              open.onblocked = () => rej(new Error("blocked"));
            });
            for (const stt of dbdef.stores || []) {
              try {
                const os = db.transaction(stt.name, "readwrite").objectStore(stt.name);
                for (const rec of stt.records || []) {
                  try {
                    if (rec && "key" in rec) os.put(rec.value, rec.key);
                    else os.put(rec.value);
                  } catch (e) {}
                }
              } catch (e) {}
            }
            db.close();
          } catch (e) {}
        }
      },
    });
  } catch {
    /* restricted page / tab not on that origin — ignore */
  }
}

async function renderSessions() {
  const ul = document.getElementById("session-items");
  const gate = document.getElementById("session-gate");
  const domain = sessionDomain();
  ul.innerHTML = "";
  if (!domain) {
    gate.style.display = "none";
    return;
  }
  const allowed = await isHostnameAllowed(domain);
  gate.style.display = allowed ? "none" : "block";
  gate.innerHTML = allowed
    ? ""
    : 'Domain not allowed yet — open the <strong>Sites</strong> tab and "Allow this tab\'s domain". Saving/switching sessions needs cookie permission for this domain.';

  const [sessions, activeId] = await Promise.all([listSessions(domain), getActiveSession(domain)]);
  if (!sessions.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No saved sessions yet.";
    ul.appendChild(li);
    return;
  }
  for (const s of sessions) {
    const li = document.createElement("li");
    const top = document.createElement("div");
    top.className = "sess-top";
    const name = document.createElement("span");
    name.className = "sess-name";
    name.textContent = s.name;
    if (s.id === activeId) {
      const b = document.createElement("span");
      b.className = "badge active";
      b.textContent = "active";
      name.appendChild(b);
    }
    const count = document.createElement("span");
    count.className = "sess-count";
    const sc = s.scount || 0;
    count.textContent = `${s.count} cookies${sc ? ` · ${sc} storage` : ""}`;
    top.append(name, count);

    const acts = document.createElement("div");
    acts.className = "sess-actions";
    const isActive = s.id === activeId;
    const bSwitch = document.createElement("button");
    // The active session can still be "Re-applied" — important for restoring the snapshot
    // after logout (when the live state no longer reflects the saved session).
    bSwitch.textContent = isActive ? "Re-apply" : "Switch";
    if (!isActive) bSwitch.className = "btn-primary";
    bSwitch.disabled = !allowed;
    bSwitch.style.flex = "1";
    bSwitch.onclick = () => switchToSession(domain, s);
    // "Update" (active session only): overwrite this session's snapshot with the state that
    // is live right now. Switching is non-destructive and never refreshes a snapshot, so a
    // login made after the session was saved is only remembered once you Update it here.
    let bUpdate = null;
    if (isActive) {
      bUpdate = document.createElement("button");
      bUpdate.textContent = "Update";
      bUpdate.className = "btn-primary";
      bUpdate.disabled = !allowed;
      bUpdate.style.flex = "1";
      bUpdate.title = "Overwrite this session's saved snapshot with the current browser state (e.g. to capture a fresh login)";
      bUpdate.onclick = () => updateSessionSnapshot(domain, s);
    }
    const bRename = document.createElement("button");
    bRename.textContent = "Rename";
    bRename.style.flex = "none";
    bRename.onclick = async () => {
      const nm = await askInput({ message: `Rename session "${s.name}":`, value: s.name });
      if (nm === null || nm === "") return;
      await renameSession(domain, s.id, nm);
      await renderSessions();
      showStatus("Session renamed.");
    };
    const bDel = document.createElement("button");
    bDel.textContent = "Delete";
    bDel.className = "btn-danger";
    bDel.style.flex = "none";
    bDel.onclick = async () => {
      const ok = await askConfirm({ message: `Delete session "${s.name}"? This can't be undone.`, danger: true });
      if (!ok) return;
      await deleteSession(domain, s.id);
      await renderSessions();
      showStatus("Session deleted.");
    };
    if (bUpdate) acts.append(bSwitch, bUpdate, bRename, bDel);
    else acts.append(bSwitch, bRename, bDel);
    li.append(top, acts);
    ul.appendChild(li);
  }
}

// Capture the state that is live right now (cookies, plus localStorage when the active tab
// is on this domain) and overwrite the session's saved snapshot with it. This is how a login
// made AFTER a session was saved gets remembered — switching alone never refreshes a snapshot.
async function updateSessionSnapshot(domain, target) {
  if (!(await isHostnameAllowed(domain))) {
    showStatus("Domain not allowed yet (Sites tab).", true);
    return;
  }
  const tab = await getActiveTab();
  const onDomain = !!(tab?.url && hostMatchesDomain(hostnameOf(tab.url), domain));
  const ok = await askConfirm({
    message: onDomain
      ? `Update "${target.name}" with the current state for ${domain}? This overwrites its saved snapshot with the cookies + localStorage that are live right now (e.g. to capture a fresh login).`
      : `Update "${target.name}" with the current cookies for ${domain}? The active tab isn't on this domain, so localStorage keeps its saved value — open the site's tab to refresh that too.`,
    danger: true,
  });
  if (!ok) return;
  const key = await ensureSessionKey();
  if (key === false) return;
  try {
    const storeId = tab?.id != null ? await getStoreIdForTab(tab.id) : undefined;
    const cookies = await captureCurrent(domain, storeId);
    // When not on the domain we can't read live storage, so keep the session's saved storage
    // (decrypting it first if encrypted).
    const storage = onDomain
      ? await captureStorageFromTab(tab.id)
      : (await getSessionPayload(target, key || null)).storage;
    await updateSessionData(domain, target.id, cookies, storage, key || undefined);
    await setActiveSession(domain, target.id);
    const scN = storageCount(storage);
    showStatus(`Updated "${target.name}" — ${cookies.length} cookies${scN ? ` + ${scN} storage` : ""} saved from the current state.`);
    await renderSessions();
  } catch (err) {
    showStatus("Couldn't update the session: " + err.message, true);
  }
}

async function switchToSession(domain, target) {
  const tab = await getActiveTab();
  if (!(await isHostnameAllowed(domain))) {
    showStatus("Domain not allowed yet (Sites tab).", true);
    return;
  }
  const activeId = await getActiveSession(domain);
  const isReapply = target.id === activeId;
  const ok = await askConfirm({
    message: isReapply
      ? `Re-apply session "${target.name}" for ${domain}? The site's cookies & localStorage will be restored from the saved snapshot (e.g. bringing back a login after logout).`
      : `Switch to session "${target.name}" for ${domain}? The site's current cookies will be replaced (same effect as logout/login).`,
  });
  if (!ok) return;
  const storeId = tab?.id != null ? await getStoreIdForTab(tab.id) : undefined;
  // localStorage/sessionStorage can only be written when the active tab is on this domain.
  const onDomain = !!(tab?.url && hostMatchesDomain(hostnameOf(tab.url), domain));
  const key = await ensureSessionKey();
  if (key === false) return;
  try {
    // Switching is NON-DESTRUCTIVE: it only applies the target snapshot, never overwriting
    // another one. (There used to be an auto-save of the active session before switching,
    // but that overwrote the snapshot with the logged-out state if you'd logged out →
    // dropped. To update a snapshot, use "Save current session".)
    const payload = await getSessionPayload(target, key || null);
    const res = await applySession(domain, payload.cookies, storeId);
    if (onDomain) await applyStorageToTab(tab.id, payload.storage);
    await setActiveSession(domain, target.id);
    const bad = res.failed.length > 0;
    const scN = storageCount(payload.storage);
    const verb = isReapply ? "Re-applied" : "Switched to";
    showStatus(
      `${verb} "${target.name}" — ${res.set} cookies${scN ? ` + ${scN} storage` : ""} applied${bad ? `, ${res.failed.length} cookies failed` : ""}.`,
      bad,
      bad,
    );
    await renderSessions();
    if (tab?.id && onDomain) {
      await chrome.tabs.reload(tab.id);
      await waitForTabComplete(tab.id);
      await showToastInTab(tab.id, `${verb} session "${target.name}"`);
    } else {
      showStatus(
        `Session "${target.name}" applied for ${domain}. Open/refresh the site in a tab on that domain (localStorage needs a tab on that origin).`,
      );
    }
  } catch (err) {
    showStatus("Couldn't switch session: " + err.message, true);
  }
}

document.getElementById("btn-session-save").onclick = async () => {
  const domain = sessionDomain();
  if (!domain) {
    showStatus("Enter the site domain first.", true);
    return;
  }
  if (!(await isHostnameAllowed(domain))) {
    showStatus("Domain not allowed yet — open the Sites tab.", true);
    return;
  }
  const tab = await getActiveTab();
  const storeId = tab?.id != null ? await getStoreIdForTab(tab.id) : undefined;
  const onDomain = !!(tab?.url && hostMatchesDomain(hostnameOf(tab.url), domain));
  const cookies = await captureCurrent(domain, storeId);
  // Grab localStorage/sessionStorage from the tab (important for SPA/Supabase logins that
  // store the token in localStorage, not cookies). Only when the active tab is on that domain.
  const storage = onDomain ? await captureStorageFromTab(tab.id) : { local: {}, session: {} };
  const scN = storageCount(storage);
  if (!cookies.length && scN === 0) {
    const extra = onDomain
      ? ""
      : " Note: the active tab isn't on this domain, so localStorage can't be read.";
    const ok = await askConfirm({
      message: `No cookies or localStorage data for ${domain} right now. Save an empty session anyway?${extra}`,
    });
    if (!ok) return;
  }
  const name = await askInput({ message: `Save the ${domain} session as:`, placeholder: "e.g. Main account" });
  if (name === null) return;
  const key = await ensureSessionKey();
  if (key === false) return;
  const s = await saveSession(domain, name || `Session ${new Date().toLocaleString()}`, cookies, storage, key || undefined);
  await setActiveSession(domain, s.id);
  showStatus(`Session "${s.name}" saved (${cookies.length} cookies${scN ? ` + ${scN} storage` : ""}).`);
  await renderSessions();
};

sessionDomainEl.addEventListener("input", () => {
  renderSessions();
  renderSessionScope();
});

// Fill the domain from the active tab's FULL HOSTNAME (editable), consistent with Export/Import
// and the allowlist which also use the tab hostname — e.g. "staging-app.konsultanedu.com", not
// the broader registrable "konsultanedu.com" which you may not have allowed. Exception: if the user
// previously chose "include all subdomains" for this registrable domain (and the permission still
// holds), default to the registrable domain so sibling-subdomain cookies are captured/switched.
(async () => {
  const tab = await getActiveTab();
  const guess = hostnameOf(tab?.url || "");
  sessionTabHost = guess || "";
  const reg = guess ? registrableDomain(guess) : "";
  if (!sessionDomainEl.value && guess) {
    sessionDomainEl.value =
      reg && reg !== guess && (await isWideScope(reg)) && (await isDomainGranted(reg)) ? reg : guess;
  }
  await renderSessions();
  await renderSessionScope();
})();
renderEncUi();
