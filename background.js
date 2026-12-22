// background.js
// Service worker: seeds the default allowlist on install and orchestrates screenshots
// (capture area/screen/full page), since the popup closes as soon as the user interacts
// with the page or while a capture is running.

import {
  seedDefaultIfEmpty,
  domainsFromOrigins,
  addDomainsToStore,
  addSensorDomainsToStore,
  removeDomainsFromStore,
  removeSensorDomainsFromStore,
  readPendingGrant,
  clearPendingGrant,
  getSensorMatchPatterns,
  isSensorEnabled,
  SENSOR_KEY,
  SENSOR_ENABLED_KEY,
  seedPopblockDefaults,
  isGlobalGranted,
  isPbEnabled,
  setPbEnabled,
  addPbWhitelistHost,
  addPbDisabledHost,
  rememberPbHostAction,
  clearPbHostActions,
  PB_ENABLED_KEY,
  PB_CONFIG_KEY,
  isSelHelperEnabled,
  setSelHelperEnabled,
  SELHELPER_ENABLED_KEY,
  isRailEnabled,
  setRailEnabled,
  RAIL_ENABLED_KEY,
  isCosmeticEnabled,
  setCosmeticEnabled,
  isConsentEnabled,
  setConsentEnabled,
  isScriptletsEnabled,
  isYtSkipEnabled,
  YT_SKIP_ENABLED_KEY,
  hasUserCosmetics,
  getUserCosmetics,
} from "./allowlist.js";
import { ADBLOCK_SCRIPTLETS_KEY } from "./adblock-scriptlets-core.js";
import { USER_COSMETICS_KEY } from "./picker-core.js";
import { bestPopupUrl, isOpenableUrl } from "./popblock-core.js";
import { resolvePerfProfile, buildWaterfall, pickFilmstrip, computeInsights, monitorDerive } from "./perf-core.js";
import {
  pingBadgeText,
  pingBadgeColor,
  PING_BADGE_BG,
  resolvePingUrl,
  normalizePingMode,
  DEFAULT_PING_TARGET,
  PING_TARGET_KEY,
  PING_MODE_KEY,
} from "./ping-core.js";
import { STATS_KEY, emptyStats, dayKey, rollDay, addDelta } from "./stats-core.js";
import { selectorsForHost } from "./adblock-cosmetic-core.js";
import { isProcedural } from "./adblock-procedural-core.js";
import { showToastInTab } from "./toast.js";
import { buildTranslateUrl, parseTranslateResponse } from "./translate-core.js";
import {
  FRAME_SPOOFER_ID,
  FRAME_DNR_STRIP_ID,
  FRAME_DNR_UA_ID,
  buildFrameDnrRules,
  buildFrameUaRule,
} from "./device-frame-core.js";
import {
  DEVICES,
  getDevice,
  getLiveChromeMajor,
  buildMetricsOverride,
  buildUserAgentOverride,
  buildTouchOverride,
} from "./device-presets.js";
import {
  setCategories as techSetCategories,
  prepareTechnologies,
  collectProbePlan,
  detect as techDetect,
} from "./tech-core.js";
import {
  parseRdap,
  parseDohAnswers,
  summarizeSecurityHeaders,
  parseTranco,
  parseOpenPageRank,
} from "./domain-core.js";
import {
  desiredRulesets,
  rulesetDiff,
  buildAllowRules,
  ALLOW_ID_START,
  ALLOW_ID_END,
  ADBLOCK_ADS_KEY,
  ADBLOCK_TRACKERS_KEY,
  ADBLOCK_ALLOWLIST_KEY,
  ADBLOCK_COSMETIC_KEY,
  ADBLOCK_CONSENT_KEY,
  ADBLOCK_PARAMSTRIP_KEY,
  ADBLOCK_EXTENDED_KEY,
  ADBLOCK_EXTENDED_META_KEY,
  EXTENDED_ID_START,
  EXTENDED_ID_END,
  EXTENDED_MAX,
  prepareExtendedRules,
} from "./adblock-core.js";

chrome.runtime.onInstalled.addListener(() => {
  seedDefaultIfEmpty().then(syncSensorContentScripts);
  seedPopblockDefaults().then(syncPopblockScripts);
  syncSelectionHelper();
  syncRail();
  syncSiteCss();
  syncAdblock();
  syncCosmeticScripts();
  syncConsentScripts();
  syncScriptletScripts();
  syncYtSkip();
  syncExtended();
  createContextMenus();
});
chrome.runtime.onStartup.addListener(() => {
  syncSensorContentScripts();
  syncPopblockScripts();
  syncSelectionHelper();
  syncRail();
  syncSiteCss();
  syncAdblock();
  syncCosmeticScripts();
  syncConsentScripts();
  syncScriptletScripts();
  syncYtSkip();
  syncExtended();
});

// Right-click menu: quick access to the Dev tools without opening the popup.
function createContextMenus() {
  try {
    chrome.contextMenus.removeAll(() => {
      // All under one "YoshTool" submenu, in every context so none disappear depending on
      // whether text is selected / a field is focused / etc.
      const C = ["all"];
      chrome.contextMenus.create({ id: "yosh-fill", title: "Fill form with dummy data", contexts: C });
      chrome.contextMenus.create({ id: "yosh-font", title: "Inspect fonts (WhatFont)", contexts: C });
      chrome.contextMenus.create({ id: "yosh-copyunlock", title: "Unlock copy & selection", contexts: C });
      chrome.contextMenus.create({ id: "yosh-darkmode", title: "Toggle dark mode", contexts: C });
      chrome.contextMenus.create({ id: "yosh-translate", title: "Translate selection", contexts: C });
      chrome.contextMenus.create({ id: "yosh-translate-page", title: "Translate full page", contexts: C });
    });
  } catch { /* contextMenus unavailable */ }
}
chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  // Dark mode reads its engine choice from window.__yoshtoolDarkModePref — set it first from storage.
  if (info.menuItemId === "yosh-darkmode") {
    injectDarkMode(tab.id);
    return;
  }
  const file = info.menuItemId === "yosh-fill" ? "filler.js"
    : info.menuItemId === "yosh-font" ? "fontinspector.js"
    : info.menuItemId === "yosh-copyunlock" ? "copyunlock.js"
    : info.menuItemId === "yosh-translate" ? "translate-overlay.js"
    : info.menuItemId === "yosh-translate-page" ? "fullpage-translate.js" : null;
  if (file) chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [file] }).catch(() => {});
});

// Inject dark mode, seeding the engine choice (dynamic | filter) so darkmode.js picks it up. Used by
// the context menu and the keyboard command; the popup does the same two-step inline.
async function injectDarkMode(tabId) {
  let mode = "dynamic";
  try {
    const r = await chrome.storage.local.get("darkModeMode");
    if (r && r.darkModeMode === "filter") mode = "filter";
  } catch (e) {}
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (m) => { window.__yoshtoolDarkModePref = m; },
      args: [mode],
    });
    await chrome.scripting.executeScript({ target: { tabId }, files: ["darkmode.js"] });
  } catch (e) {}
}

// Allowlist persistence is handled here, NOT in the popup. When Chrome's permission dialog
// appears, the popup loses focus and closes, so any code after chrome.permissions.request in
// the popup never runs. These onAdded/onRemoved events still reach the service worker even
// after the popup closes, so a domain enters/leaves the list with a single dialog approval.
//
// Important (security): from the origin pattern alone we CAN'T tell which list (cookie vs
// redact) is meant. The popup records its intent in `pendingGrant` before triggering the
// dialog; here we route to the matching list. No pendingGrant → do nothing, so a permission
// requested by a redact button can't leak into a cookie permission.
chrome.permissions.onAdded.addListener(async (perms) => {
  syncAdblockRulesets(); // a newly granted host may let the redirect ruleset turn on
  const pending = await readPendingGrant();
  if (!pending) return; // intent unknown → don't guess
  // Popup blocker: GLOBAL permission (*://*/*), not per-domain — enable the master & register the scripts.
  if (pending.type === "popblock") {
    await setPbEnabled(true);
    await syncPopblockScripts();
    await clearPendingGrant();
    return;
  }
  if (pending.type === "selhelper") {
    await setSelHelperEnabled(true);
    await syncSelectionHelper();
    await clearPendingGrant();
    return;
  }
  if (pending.type === "rail") {
    await setRailEnabled(true);
    await syncRail();
    await clearPendingGrant();
    return;
  }
  if (pending.type === "css") {
    await syncSiteCss();
    await clearPendingGrant();
    return;
  }
  if (pending.type === "cosmetic") {
    await setCosmeticEnabled(true);
    await syncCosmeticScripts();
    await clearPendingGrant();
    return;
  }
  // Element blocker: no master flag — just (re)register the cosmetic script so saved picker rules
  // re-apply now that the all-sites permission exists.
  if (pending.type === "elemblock") {
    await syncCosmeticScripts();
    await clearPendingGrant();
    return;
  }
  if (pending.type === "consent") {
    await setConsentEnabled(true);
    await syncConsentScripts();
    await clearPendingGrant();
    return;
  }
  const domains = domainsFromOrigins(perms.origins);
  if (domains.length === 0) {
    await clearPendingGrant();
    return;
  }
  const target = domains.includes(pending.domain) ? [pending.domain] : domains;
  if (pending.type === "sensor") {
    await addSensorDomainsToStore(target);
    await syncSensorContentScripts();
  } else {
    await addDomainsToStore(target);
  }
  await clearPendingGrant();
});
chrome.permissions.onRemoved.addListener(async (perms) => {
  const domains = domainsFromOrigins(perms.origins);
  if (domains.length === 0) return;
  // Host permission gone → nothing can run on this domain anymore; prune BOTH lists.
  await removeDomainsFromStore(domains);
  await removeSensorDomainsFromStore(domains);
  await syncSensorContentScripts();
  // If the global permission is revoked, the popup blocker / selection helper can't run → sync.
  await syncPopblockScripts();
  await syncSelectionHelper();
  await syncRail();
  await syncSiteCss();
  await syncCosmeticScripts();
  await syncConsentScripts();
  await syncScriptletScripts();
  await syncYtSkip();
  await syncAdblockRulesets();
});

// Redact list / master toggle / popup-blocker master changed → sync the scripts.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[SENSOR_KEY] || changes[SENSOR_ENABLED_KEY]) {
    syncSensorContentScripts();
  }
  if (changes[PB_ENABLED_KEY]) {
    syncPopblockScripts();
  }
  if (changes[SELHELPER_ENABLED_KEY]) {
    syncSelectionHelper();
  }
  if (changes[RAIL_ENABLED_KEY]) {
    syncRail();
  }
  if (changes.siteCss) {
    syncSiteCss();
  }
  if (changes[ADBLOCK_ADS_KEY] || changes[ADBLOCK_TRACKERS_KEY]) {
    syncAdblockRulesets();
    chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => {
      if (t?.id) updateNetCount(t.id);
    });
  }
  if (changes[ADBLOCK_PARAMSTRIP_KEY]) {
    syncAdblockRulesets();
  }
  if (changes[ADBLOCK_ALLOWLIST_KEY]) {
    syncAdblockAllowlist();
  }
  if (changes[ADBLOCK_COSMETIC_KEY] || changes[USER_COSMETICS_KEY]) {
    syncCosmeticScripts();
  }
  if (changes[ADBLOCK_CONSENT_KEY]) {
    syncConsentScripts();
  }
  if (changes[ADBLOCK_SCRIPTLETS_KEY]) {
    syncScriptletScripts();
  }
  if (changes[YT_SKIP_ENABLED_KEY]) {
    syncYtSkip();
  }
  if (changes[ADBLOCK_EXTENDED_KEY]) {
    syncExtended();
  }
});

// ---------- Ad / tracker blocker (declarativeNetRequest) ----------
// Network blocking via static DNR rulesets — needs NO host permission. The rulesets are declared
// `enabled:false` in the manifest and toggled here from the user's prefs. Per-site allowlisting
// uses dynamic allowAllRequests rules in a reserved id range.
async function syncAdblockRulesets() {
  if (!chrome.declarativeNetRequest?.updateEnabledRulesets) return;
  try {
    const [st, granted] = await Promise.all([
      chrome.storage.local.get([ADBLOCK_ADS_KEY, ADBLOCK_TRACKERS_KEY, ADBLOCK_PARAMSTRIP_KEY]),
      isGlobalGranted(),
    ]);
    const desired = desiredRulesets({
      ads: !!st[ADBLOCK_ADS_KEY],
      trackers: !!st[ADBLOCK_TRACKERS_KEY],
      redirectGranted: granted,
      paramStrip: !!st[ADBLOCK_PARAMSTRIP_KEY],
    });
    const current = await chrome.declarativeNetRequest.getEnabledRulesets();
    const { enable, disable } = rulesetDiff(desired, current);
    if (enable.length || disable.length) {
      await chrome.declarativeNetRequest.updateEnabledRulesets({
        enableRulesetIds: enable,
        disableRulesetIds: disable,
      });
    }
  } catch (e) {
    console.error("[adblock] updateEnabledRulesets failed:", e);
  }
}
async function syncAdblockAllowlist() {
  if (!chrome.declarativeNetRequest?.updateDynamicRules) return;
  try {
    const st = await chrome.storage.local.get(ADBLOCK_ALLOWLIST_KEY);
    const hosts = Array.isArray(st[ADBLOCK_ALLOWLIST_KEY]) ? st[ADBLOCK_ALLOWLIST_KEY] : [];
    const addRules = buildAllowRules(hosts, ALLOW_ID_START);
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeRuleIds = existing
      .filter((r) => r.id >= ALLOW_ID_START && r.id < ALLOW_ID_END)
      .map((r) => r.id);
    if (addRules.length || removeRuleIds.length) {
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
    }
  } catch (e) {
    console.error("[adblock] updateDynamicRules failed:", e);
  }
}
function syncAdblock() {
  syncAdblockRulesets();
  syncAdblockAllowlist();
}

// ---------- Extended blocklist (optional, downloadable, applied as DYNAMIC rules) ----------
// MV3 can't add/download static rulesets at runtime, and dynamic rules are capped at ~30k, so this
// is a curated supplement (not "every list"), fetched fresh from the repo with a bundled fallback.
const EXTENDED_URL =
  "https://raw.githubusercontent.com/alfatihart/yoshtool/refs/heads/main/rule_resources/extended-blocklist.json";
const EXTENDED_LOCAL = "rule_resources/extended-blocklist.json";

// Try the remote copy (fresh) first, fall back to the bundled copy (offline / pre-release).
async function loadExtendedRules() {
  for (const [url, source] of [
    [EXTENDED_URL, "remote"],
    [chrome.runtime.getURL(EXTENDED_LOCAL), "bundled"],
  ]) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) continue;
      const data = await res.json();
      if (Array.isArray(data) && data.length) return { rules: data, source };
    } catch {
      /* try next */
    }
  }
  return { rules: [], source: null };
}
async function extendedRuleIds() {
  if (!chrome.declarativeNetRequest?.getDynamicRules) return [];
  const rules = await chrome.declarativeNetRequest.getDynamicRules();
  return rules.filter((r) => r.id >= EXTENDED_ID_START && r.id < EXTENDED_ID_END).map((r) => r.id);
}
// Download + (re)apply the extended pack. Returns meta, also stored for the popup to show.
async function updateExtended() {
  if (!chrome.declarativeNetRequest?.updateDynamicRules) return { ok: false, error: "unsupported" };
  const { rules, source } = await loadExtendedRules();
  let meta;
  if (!rules.length) {
    meta = { ok: false, error: "fetch-failed", at: Date.now() };
  } else {
    try {
      const addRules = prepareExtendedRules(rules, EXTENDED_ID_START, EXTENDED_MAX);
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: await extendedRuleIds(),
        addRules,
      });
      meta = { ok: true, count: addRules.length, source, at: Date.now() };
    } catch (e) {
      meta = { ok: false, error: String(e?.message || e), at: Date.now() };
    }
  }
  await chrome.storage.local.set({ [ADBLOCK_EXTENDED_META_KEY]: meta });
  return meta;
}
// Apply/remove to match the toggle. Re-downloads only when enabling with nothing applied yet
// (dynamic rules persist across restarts, so we don't re-apply 25k rules every startup).
async function syncExtended() {
  if (!chrome.declarativeNetRequest?.updateDynamicRules) return;
  try {
    const st = await chrome.storage.local.get(ADBLOCK_EXTENDED_KEY);
    const on = st[ADBLOCK_EXTENDED_KEY] === true;
    const present = (await extendedRuleIds()).length;
    if (on && !present) {
      await updateExtended();
    } else if (!on && present) {
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: await extendedRuleIds() });
    }
  } catch (e) {
    console.error("[adblock] syncExtended failed:", e);
  }
}
// "Update now" from the popup.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.cmd === "adblock-update-extended") {
    updateExtended().then(sendResponse);
    return true; // async response
  }
});

// Serve the bundled cosmetic selectors for a host to the content script. The content script CANNOT
// fetch rule_resources/cosmetics.json itself on sites with a strict connect-src CSP (e.g. YouTube) —
// Chrome blocks the extension-resource fetch from the page's frame ("Unsafe attempt to load URL …").
// The service worker's fetch of its own resource is NOT subject to any page CSP, so we fetch+cache
// here and hand back only this host's selectors.
let cosmeticsCache = null;
async function getCosmeticsData() {
  if (!cosmeticsCache) {
    const res = await fetch(chrome.runtime.getURL("rule_resources/cosmetics.json"));
    cosmeticsCache = await res.json();
  }
  return cosmeticsCache;
}
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.cmd === "adblock-cosmetics") {
    getCosmeticsData()
      .then((data) => sendResponse(selectorsForHost(data, message.host || "")))
      .catch(() => sendResponse([]));
    return true; // async response
  }
});

// Registers adblock-cosmetic.js on all sites (document_start) only when the cosmetic toggle is on
// AND the global host permission is granted. Mirrors syncSelectionHelper. Element-hiding needs a
// content script, hence the all-sites permission (unlike network blocking, which needs none).
const COSMETIC_SCRIPT_ID = "yoshtool-adblock-cosmetic";
async function syncCosmeticScripts() {
  try {
    // On when the bundled cosmetic filter is enabled OR the user has saved element-block rules
    // (the picker) — either way the content script must run to hide elements. Needs all-sites perm.
    const on = ((await isCosmeticEnabled()) || (await hasUserCosmetics())) && (await isGlobalGranted());
    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids: [COSMETIC_SCRIPT_ID] })
      .catch(() => []);
    const isReg = existing.some((s) => s.id === COSMETIC_SCRIPT_ID);
    if (!on) {
      if (isReg) await chrome.scripting.unregisterContentScripts({ ids: [COSMETIC_SCRIPT_ID] });
      return;
    }
    const def = {
      id: COSMETIC_SCRIPT_ID,
      js: ["adblock-cosmetic.js"],
      matches: ["*://*/*"],
      runAt: "document_start",
      persistAcrossSessions: true,
      allFrames: false,
    };
    if (isReg) await chrome.scripting.updateContentScripts([def]);
    else await chrome.scripting.registerContentScripts([def]);
  } catch (err) {
    console.error("syncCosmeticScripts failed:", err);
  }
}

// Robust persistence for the element PICKER's saved rules, independent of the cosmetic content
// script: on every full page load, apply the host's saved PLAIN selectors as USER-origin CSS from the
// service worker. USER-origin !important beats the page's own author styles (even layered !important),
// and this path doesn't depend on a content-script fetch/registration succeeding — which is why Block
// now reliably survives a reload. Procedural user rules (:has-text/:upward/…) still run via
// adblock-cosmetic.js (they need JS).
function userPlainCss(uc, host) {
  const sels = selectorsForHost({ generic: uc["*"] || [], specific: uc }, host).filter((s) => !isProcedural(s));
  return sels.length ? sels.join(",\n") + "{display:none!important}" : "";
}
async function applyUserCssToTab(tabId, url) {
  try {
    if (!/^https?:/i.test(url || "")) return;
    if (!(await isGlobalGranted())) return;
    const uc = await getUserCosmetics();
    const css = userPlainCss(uc, new URL(url).hostname);
    if (!css) return;
    await chrome.scripting.insertCSS({ target: { tabId }, origin: "USER", css });
  } catch (e) { /* restricted page / tab gone */ }
}
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  // Fire on both so it's early (loading) AND guaranteed (complete); only full navigations set status,
  // so SPA soft-navigations don't re-inject. Identical USER sheets are harmless.
  if ((changeInfo.status === "loading" || changeInfo.status === "complete") && tab && tab.url) {
    applyUserCssToTab(tabId, tab.url);
  }
});

// Registers adblock-consent.js (document_idle, top frame) when the consent toggle is on AND the
// global permission is granted. Auto-clicks "reject all" on common cookie banners.
const CONSENT_SCRIPT_ID = "yoshtool-adblock-consent";
async function syncConsentScripts() {
  try {
    const on = (await isConsentEnabled()) && (await isGlobalGranted());
    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids: [CONSENT_SCRIPT_ID] })
      .catch(() => []);
    const isReg = existing.some((s) => s.id === CONSENT_SCRIPT_ID);
    if (!on) {
      if (isReg) await chrome.scripting.unregisterContentScripts({ ids: [CONSENT_SCRIPT_ID] });
      return;
    }
    const def = {
      id: CONSENT_SCRIPT_ID,
      js: ["adblock-consent.js"],
      matches: ["*://*/*"],
      runAt: "document_idle",
      persistAcrossSessions: true,
      allFrames: false,
    };
    if (isReg) await chrome.scripting.updateContentScripts([def]);
    else await chrome.scripting.registerContentScripts([def]);
  } catch (err) {
    console.error("syncConsentScripts failed:", err);
  }
}

// Registers adblock-scriptlets.js in the MAIN world (document_start, top frame) when the
// anti-adblock scriptlets toggle is on AND the global permission is granted. MAIN world so the
// scriptlets can define/lock page globals before the page's own anti-adblock scripts read them.
const SCRIPTLET_SCRIPT_ID = "yoshtool-adblock-scriptlets";
async function syncScriptletScripts() {
  try {
    const on = (await isScriptletsEnabled()) && (await isGlobalGranted());
    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids: [SCRIPTLET_SCRIPT_ID] })
      .catch(() => []);
    const isReg = existing.some((s) => s.id === SCRIPTLET_SCRIPT_ID);
    if (!on) {
      if (isReg) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPTLET_SCRIPT_ID] });
      return;
    }
    const def = {
      id: SCRIPTLET_SCRIPT_ID,
      js: ["adblock-scriptlets.js"],
      matches: ["*://*/*"],
      runAt: "document_start",
      world: "MAIN",
      persistAcrossSessions: true,
      allFrames: false,
    };
    if (isReg) await chrome.scripting.updateContentScripts([def]);
    else await chrome.scripting.registerContentScripts([def]);
  } catch (err) {
    console.error("syncScriptletScripts failed:", err);
  }
}

// Registers yt-skip.js on youtube.com (document_start) when the "Auto-skip YouTube ads" toggle is on
// AND the global permission is granted. DOM-only — it never touches the player response, so it can't
// break playback (unlike pruning the ad descriptors, which YouTube detects and 403s the stream).
const YT_SKIP_SCRIPT_ID = "yoshtool-yt-skip";
async function syncYtSkip() {
  try {
    const on = (await isYtSkipEnabled()) && (await isGlobalGranted());
    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids: [YT_SKIP_SCRIPT_ID] })
      .catch(() => []);
    const isReg = existing.some((s) => s.id === YT_SKIP_SCRIPT_ID);
    if (!on) {
      if (isReg) await chrome.scripting.unregisterContentScripts({ ids: [YT_SKIP_SCRIPT_ID] });
      return;
    }
    const def = {
      id: YT_SKIP_SCRIPT_ID,
      js: ["yt-skip.js"],
      matches: ["*://*.youtube.com/*"],
      runAt: "document_start",
      persistAcrossSessions: true,
      allFrames: false,
    };
    if (isReg) await chrome.scripting.updateContentScripts([def]);
    else await chrome.scripting.registerContentScripts([def]);
  } catch (err) {
    console.error("syncYtSkip failed:", err);
  }
}

// ---------- Unified blocked-count badge (best-effort) ----------
// One per-tab badge summing three sources, so they no longer clobber each other:
//   net — network requests blocked by the ad/tracker rulesets (declarativeNetRequest)
//   cos — elements hidden by the cosmetic filter / element blocker (reported by the content script)
//   pop — popups blocked by the popup blocker (counted live)
// MV3 gives no per-request callback in packed builds and getMatchedRules is rate-limited
// (~20 calls / 10 min), so the NET slice refreshes only for the ACTIVE tab and degrades silently;
// cos/pop are exact per-tab. Resets on navigation.
const tabBadgeSince = new Map();
const tabCounts = new Map(); // tabId -> { net, cos, pop, sensor }  (sensor is NOT summed into the badge)
function getCounts(tabId) {
  let c = tabCounts.get(tabId);
  if (!c) { c = { net: 0, cos: 0, pop: 0, sensor: 0 }; tabCounts.set(tabId, c); }
  return c;
}

// ---------- Cumulative protection stats (today + lifetime) — the Overview's hero numbers ----------
// cos/net/sensor arrive as per-tab ABSOLUTE running totals; pop arrives as +1 events. We convert the
// absolutes to positive deltas (per tab, reset on navigation) and fold every delta into a persistent
// store. Writes are debounced; "today" rolls over at local midnight. No per-site stats are kept.
let statsMem = null;
let statsSaveTimer = 0;
const lastReported = new Map(); // tabId -> { cos, net, sensor } last absolute value we counted
async function loadStats() {
  if (statsMem) return rollDay(statsMem, dayKey());
  try {
    const r = await chrome.storage.local.get(STATS_KEY);
    statsMem = rollDay(r[STATS_KEY] || emptyStats(), dayKey());
  } catch {
    statsMem = rollDay(emptyStats(), dayKey());
  }
  return statsMem;
}
function saveStatsSoon() {
  clearTimeout(statsSaveTimer);
  statsSaveTimer = setTimeout(() => {
    if (statsMem) chrome.storage.local.set({ [STATS_KEY]: statsMem }).catch(() => {});
  }, 1500);
}
async function bumpStat(key, delta) {
  if (!delta || delta <= 0) return;
  const s = await loadStats();
  addDelta(s, key, delta);
  saveStatsSoon();
}
// Positive change in an absolute per-tab counter since we last counted it (resets to 0 on navigation).
function absDelta(tabId, key, absVal) {
  if (tabId == null) return 0;
  let m = lastReported.get(tabId);
  if (!m) { m = { cos: 0, net: 0, sensor: 0 }; lastReported.set(tabId, m); }
  const prev = m[key] || 0;
  const d = Math.max(0, (absVal || 0) - prev);
  m[key] = absVal || 0;
  return d;
}
// Which protections are effectively ON for this page's host (resolved per-site where it matters:
// popups honour the per-site disable list, sensor is a per-domain opt-in).
async function getProtections(url) {
  let host = "";
  try { host = new URL(url).hostname; } catch { /* non-http tab */ }
  const inList = (list) =>
    Array.isArray(list) && list.some((h) => host === h || (host && host.endsWith("." + h)));
  let st = {};
  try {
    st = await chrome.storage.local.get([
      ADBLOCK_ADS_KEY, ADBLOCK_TRACKERS_KEY, ADBLOCK_COSMETIC_KEY, USER_COSMETICS_KEY,
      ADBLOCK_PARAMSTRIP_KEY, ADBLOCK_SCRIPTLETS_KEY, PB_ENABLED_KEY, PB_CONFIG_KEY,
      SENSOR_ENABLED_KEY, SENSOR_KEY,
    ]);
  } catch { /* storage gone */ }
  const pbCfg = st[PB_CONFIG_KEY] || {};
  const userCos = st[USER_COSMETICS_KEY];
  const userCosCount = userCos && typeof userCos === "object" ? Object.keys(userCos).length : 0;
  return {
    ads: !!st[ADBLOCK_ADS_KEY],
    trackers: !!st[ADBLOCK_TRACKERS_KEY],
    cosmetics: !!st[ADBLOCK_COSMETIC_KEY] || userCosCount > 0,
    params: !!st[ADBLOCK_PARAMSTRIP_KEY],
    scriptlets: !!st[ADBLOCK_SCRIPTLETS_KEY],
    popups: !!st[PB_ENABLED_KEY] && !inList(pbCfg.disabledHosts),
    sensor: !!st[SENSOR_ENABLED_KEY] && inList(st[SENSOR_KEY]),
  };
}
// Full payload for the rail's overview card: this page's live counts + today/lifetime totals +
// per-site protection state. One round-trip so the card never shows mismatched numbers.
async function buildRailStats(sender) {
  const id = sender.tab?.id;
  const c = (id != null && tabCounts.get(id)) || { net: 0, cos: 0, pop: 0, sensor: 0 };
  const s = await loadStats();
  const protections = await getProtections(sender.tab?.url);
  return {
    net: c.net || 0, cos: c.cos || 0, pop: c.pop || 0, sensor: c.sensor || 0,
    today: { ...s.today }, total: { ...s.total }, protections,
  };
}
async function renderBadge(tabId) {
  if (tabId == null) return;
  if (pingOwnsBadge()) return; // the live-ping badge owns the icon while it's running
  const c = tabCounts.get(tabId);
  const n = c ? c.net + c.cos + c.pop : 0;
  try {
    await chrome.action.setBadgeBackgroundColor({ color: "#475569", tabId }); // slate (brand)
    await chrome.action.setBadgeText({ tabId, text: n ? String(n) : "" });
  } catch { /* tab gone */ }
}
function resetTabBadge(tabId) {
  tabCounts.delete(tabId);
  lastReported.delete(tabId); // next page's absolute counts restart from 0 (already-counted deltas stay)
  tabBadgeSince.set(tabId, Date.now());
  if (pingOwnsBadge()) return; // don't wipe the live-ping badge on navigation
  chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
}
async function updateNetCount(tabId) {
  if (!tabId || !chrome.declarativeNetRequest?.getMatchedRules) return;
  try {
    const st = await chrome.storage.local.get([ADBLOCK_ADS_KEY, ADBLOCK_TRACKERS_KEY]);
    if (!st[ADBLOCK_ADS_KEY] && !st[ADBLOCK_TRACKERS_KEY]) {
      getCounts(tabId).net = 0;
    } else {
      const minTimeStamp = tabBadgeSince.get(tabId);
      const res = await chrome.declarativeNetRequest.getMatchedRules(
        minTimeStamp ? { tabId, minTimeStamp } : { tabId },
      );
      const n = res?.rulesMatchedInfo?.length || 0;
      getCounts(tabId).net = n;
      bumpStat("net", absDelta(tabId, "net", n));
    }
    await renderBadge(tabId);
  } catch {
    /* rate-limited / no feedback permission / tab gone */
  }
}
chrome.tabs?.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === "loading") {
    resetTabBadge(tabId);
  } else if (info.status === "complete" && tab?.active) {
    updateNetCount(tabId);
  }
});
chrome.tabs?.onActivated.addListener(({ tabId }) => updateNetCount(tabId));
chrome.tabs?.onRemoved.addListener((tabId) => { tabBadgeSince.delete(tabId); tabCounts.delete(tabId); lastReported.delete(tabId); });
// Cosmetic filter / element blocker reports how many elements it hid on this tab.
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.cmd === "cosmetic-count" && sender.tab?.id != null) {
    const n = Math.max(0, parseInt(message.n, 10) || 0);
    getCounts(sender.tab.id).cos = n;
    bumpStat("cos", absDelta(sender.tab.id, "cos", n));
    renderBadge(sender.tab.id);
  }
  // Auto-sensor reports how many fields/areas it has masked on this tab (absolute running total).
  // Privacy metric only — folded into stats, NOT into the blocked badge.
  if (message?.cmd === "sensor-count" && sender.tab?.id != null) {
    const n = Math.max(0, parseInt(message.n, 10) || 0);
    getCounts(sender.tab.id).sensor = n;
    bumpStat("sensor", absDelta(sender.tab.id, "sensor", n));
  }
  return false;
});

// Registers selection-helper.js on all sites (document_idle) only when the toggle is on AND the
// global host permission is granted. Mirrors syncPopblockScripts.
const SELHELPER_ID = "yoshtool-selhelper";
async function syncSelectionHelper() {
  try {
    const on = (await isSelHelperEnabled()) && (await isGlobalGranted());
    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids: [SELHELPER_ID] })
      .catch(() => []);
    const isReg = existing.some((s) => s.id === SELHELPER_ID);
    if (!on) {
      if (isReg) await chrome.scripting.unregisterContentScripts({ ids: [SELHELPER_ID] });
      return;
    }
    const def = {
      id: SELHELPER_ID,
      js: ["selection-helper.js"],
      matches: ["*://*/*"],
      runAt: "document_idle",
      persistAcrossSessions: true,
      allFrames: false,
    };
    if (isReg) await chrome.scripting.updateContentScripts([def]);
    else await chrome.scripting.registerContentScripts([def]);
  } catch (err) {
    console.error("syncSelectionHelper failed:", err);
  }
}

// Registers rail.js (the floating edge sidebar) on all sites (document_idle) only when the toggle is
// on AND the global host permission is granted. Mirrors syncSelectionHelper.
const RAIL_ID = "yoshtool-rail";
async function syncRail() {
  try {
    const on = (await isRailEnabled()) && (await isGlobalGranted());
    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids: [RAIL_ID] })
      .catch(() => []);
    const isReg = existing.some((s) => s.id === RAIL_ID);
    if (!on) {
      if (isReg) await chrome.scripting.unregisterContentScripts({ ids: [RAIL_ID] });
      return;
    }
    const def = {
      id: RAIL_ID,
      js: ["rail.js"],
      matches: ["*://*/*"],
      runAt: "document_idle",
      persistAcrossSessions: true,
      allFrames: false,
    };
    if (isReg) await chrome.scripting.updateContentScripts([def]);
    else await chrome.scripting.registerContentScripts([def]);
  } catch (err) {
    console.error("syncRail failed:", err);
  }
}

// Registers userstyle.js (persistent per-site custom CSS) at document_start for the hosts that have
// saved CSS AND whose host permission is granted. One content script, matches = all such hosts.
const USERSTYLE_ID = "yoshtool-userstyle";
async function syncSiteCss() {
  try {
    const { siteCss } = await chrome.storage.local.get("siteCss");
    const hosts = Object.keys(siteCss || {}).filter((h) => (siteCss[h] || "").trim());
    const global = await isGlobalGranted();
    const granted = [];
    for (const h of hosts) {
      if (global || (await chrome.permissions.contains({ origins: [`*://${h}/*`] }).catch(() => false))) {
        granted.push(h);
      }
    }
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [USERSTYLE_ID] }).catch(() => []);
    const isReg = existing.some((s) => s.id === USERSTYLE_ID);
    if (!granted.length) {
      if (isReg) await chrome.scripting.unregisterContentScripts({ ids: [USERSTYLE_ID] });
      return;
    }
    const def = {
      id: USERSTYLE_ID,
      js: ["userstyle.js"],
      matches: granted.map((h) => `*://${h}/*`),
      runAt: "document_start",
      persistAcrossSessions: true,
      allFrames: false,
    };
    if (isReg) await chrome.scripting.updateContentScripts([def]);
    else await chrome.scripting.registerContentScripts([def]);
  } catch (err) {
    console.error("syncSiteCss failed:", err);
  }
}

// Run one of the rail's on-page actions by injecting the matching content script into the sender's
// tab (same scripts the context menu / shortcuts use). Toggling scripts flip off on a second run.
async function runRailAction(action, tab) {
  if (!tab?.id) return;
  const tabId = tab.id;
  const FILE = { translate: "translate-overlay.js", fill: "filler.js", font: "fontinspector.js", unlock: "copyunlock.js", edit: "editpage.js" };
  if (action === "dark") { injectDarkMode(tabId); return; }
  if (action === "screenshot-area") {
    const { saveFileScreenshot, redactScreenshot } = await chrome.storage.local.get(["saveFileScreenshot", "redactScreenshot"]);
    runCaptureWithStatus({ mode: "area", output: saveFileScreenshot ? "file" : "clipboard", tab, redact: !!redactScreenshot });
    return;
  }
  const file = FILE[action];
  if (file) chrome.scripting.executeScript({ target: { tabId }, files: [file] }).catch(() => {});
}

// Dynamically registers sensor.js ONLY for redact origins whose permission is granted, and
// only when the auto-redact master is on. Called on install/startup, on permission
// grant/revoke, and when the list/master changes. persistAcrossSessions:true keeps it
// registered after the browser restarts.
const SENSOR_SCRIPT_ID = "yoshtool-sensor";
async function syncSensorContentScripts() {
  try {
    const enabled = await isSensorEnabled();
    const matches = enabled ? await getSensorMatchPatterns() : [];
    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids: [SENSOR_SCRIPT_ID] })
      .catch(() => []);
    const isRegistered = existing.some((s) => s.id === SENSOR_SCRIPT_ID);

    if (matches.length === 0) {
      if (isRegistered) {
        await chrome.scripting.unregisterContentScripts({ ids: [SENSOR_SCRIPT_ID] });
      }
      return;
    }
    const def = {
      id: SENSOR_SCRIPT_ID,
      js: ["sensor.js"],
      matches,
      runAt: "document_idle",
      persistAcrossSessions: true,
      allFrames: false,
    };
    if (isRegistered) {
      await chrome.scripting.updateContentScripts([def]);
    } else {
      await chrome.scripting.registerContentScripts([def]);
    }
  } catch (err) {
    console.error("syncSensorContentScripts failed:", err);
  }
}

// --- Popup blocker ----------------------------------------------------------
// Registers two scripts at document_start + allFrames for ALL sites (*://*/*), ONLY when the
// pbEnabled master is on AND the global host permission is granted. MAIN replaces
// window.open; ISOLATED makes the decision and shows the bar.
const PB_MAIN_ID = "yoshtool-pb-main";
const PB_ISO_ID = "yoshtool-pb-isolated";
async function syncPopblockScripts() {
  try {
    const on = (await isPbEnabled()) && (await isGlobalGranted());
    const ids = [PB_MAIN_ID, PB_ISO_ID];
    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids })
      .catch(() => []);
    const registered = new Set(existing.map((s) => s.id));

    if (!on) {
      const toRemove = ids.filter((id) => registered.has(id));
      if (toRemove.length) {
        await chrome.scripting.unregisterContentScripts({ ids: toRemove });
      }
      return;
    }

    const common = {
      matches: ["*://*/*"],
      allFrames: true,
      matchOriginAsFallback: true,
      runAt: "document_start",
      persistAcrossSessions: true,
    };
    const defs = [
      { id: PB_ISO_ID, js: ["popblock-isolated.js"], world: "ISOLATED", ...common },
      { id: PB_MAIN_ID, js: ["popblock-main.js"], world: "MAIN", ...common },
    ];
    const toRegister = defs.filter((d) => !registered.has(d.id));
    const toUpdate = defs.filter((d) => registered.has(d.id));
    if (toRegister.length) await chrome.scripting.registerContentScripts(toRegister);
    if (toUpdate.length) await chrome.scripting.updateContentScripts(toUpdate);
  } catch (err) {
    console.error("syncPopblockScripts failed:", err);
  }
}

// Opens an allowed popup. Preferred path: chrome.tabs.create with the real URL — it's privileged
// and does NOT need user activation. Replaying window.open in the MAIN world DOES need a gesture,
// and the replay runs from a message handler (no gesture), so Chrome re-blocks it and nothing
// opens — which is why "Allow" did nothing on SPAs that script the opened window (e.g. WhatsApp
// Web). So: find the best URL (href, or a window.open arg, or a `location` the page assigned to the
// stub window) and tabs.create it; only fall back to the MAIN-world replay when there's no URL.
async function runPopblockRecords(message, sender) {
  const tabId = sender.tab?.id;
  if (tabId == null) return;
  const recs = message.records;
  const hasRecs = Array.isArray(recs) && recs.length > 0;
  const url = bestPopupUrl(message.url, message.args, recs);

  if (isOpenableUrl(url)) {
    await chrome.tabs.create({ url, openerTabId: tabId, active: true }).catch(() => {});
    return;
  }

  // No openable URL anywhere, but the page scripted the stub window → last-resort MAIN-world replay.
  if (!hasRecs) return;
  const frameId = sender.frameId || 0;
  await chrome.scripting
    .executeScript({
      target: { tabId, frameIds: [frameId] },
      world: "MAIN",
      args: [hasRecs ? recs : null, url || "", message.args || []],
      func: (records, href, args) => {
        if (records) {
          const w = window.open(...args);
          if (w) {
            for (const record of records) {
              let c = w;
              for (const name of record.tree || []) c = c && c[name];
              if (!c) continue;
              if (record.action.method) c[record.action.method](...record.action.args);
              if (record.action.prop) c[record.action.prop] = record.action.value;
            }
          }
        } else if (href) {
          const a = document.createElement("a");
          a.target = "_blank";
          a.href = href;
          a.click();
        }
      },
    })
    .catch((e) => console.warn("pb-run-records failed:", e));
}

// Count blocked popups into the unified badge (reset on navigation by resetTabBadge above).
function bumpPopblockBadge(tabId) {
  if (tabId == null) return;
  getCounts(tabId).pop += 1;
  bumpStat("pop", 1);
  renderBadge(tabId);
}

function handlePopblockMessage(message, sender, sendResponse) {
  const tab = sender.tab;
  switch (message.cmd) {
    case "pb-blocked":
      bumpPopblockBadge(tab?.id);
      return false;
    case "pb-open-tab":
      if (tab && isOpenableUrl(message.url)) {
        // `active` is set by an auto-allow (countdown) so the popup opens in front;
        // the manual "Background" button leaves it false.
        chrome.tabs.create({ url: message.url, active: !!message.active, index: tab.index + 1 });
      }
      return false;
    case "pb-redirect":
      if (tab && isOpenableUrl(message.url)) {
        chrome.tabs.update(tab.id, { url: message.url });
      }
      return false;
    case "pb-whitelist":
      addPbWhitelistHost(message.host);
      clearPbHostActions(message.host); // trusting a domain supersedes its remembered action
      return false;
    case "pb-disable":
      addPbDisabledHost(message.host);
      return false;
    case "pb-remember":
      rememberPbHostAction(message.host, message.action);
      return false;
    case "pb-forget":
      clearPbHostActions(message.host); // host omitted → clear all
      return false;
    case "pb-run-records":
      runPopblockRecords(message, sender).finally(() => {
        try {
          sendResponse(true);
        } catch (e) {}
      });
      return true; // async response
    case "pb-subframe-blocked":
      // A popup was blocked inside a sub-frame; the bar must be drawn by the TOP frame so a
      // position:fixed bar anchors to the real viewport, not the sub-frame's box. Relay to frame 0.
      if (tab?.id != null) {
        chrome.tabs
          .sendMessage(
            tab.id,
            { cmd: "pb-show-remote", href: message.href, hostname: message.hostname },
            { frameId: 0 },
          )
          .catch(() => {});
      }
      return false;
    default:
      return false;
  }
}

const MAX_CAPTURE_DIMENSION = 16384; // safe max canvas width/height in Chrome

// Tabs this service-worker instance has the debugger attached to for Device mode (responsive
// simulation). Shared with captureFullPage so a full-page screenshot taken WHILE device mode is on
// reuses that attachment instead of attaching a second time (which would fail) — and does not detach
// it (which would drop device mode). Declared here so captureFullPage can read it; the rest of the
// device-mode machinery lives at the bottom of this file.
const simAttached = new Set();

// The clipboard is written from inside the captured tab, not from an offscreen document.
// An offscreen document never has focus, so navigator.clipboard.write there is always
// rejected ("Document is not focused"), and the execCommand fallback only copies the HTML
// <img>, not the bitmap. The captured tab is the active tab, which regains focus after the
// popup closes, and Chrome allows clipboard writes from the active tab.
async function writeImageToClipboard(tabId, dataUrl) {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [dataUrl],
    func: async (url) => {
      try {
        // Decode base64 manually instead of fetch(dataUrl), to avoid the page's CSP.
        const binary = atob(url.slice(url.indexOf(",") + 1));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const blob = new Blob([bytes], { type: "image/png" });

        // clipboard.write requires a focused document. After a full-page capture, the
        // debugger infobar briefly steals focus, so request focus then poll
        // document.hasFocus() for up to ~3 seconds before writing.
        window.focus();
        const deadline = Date.now() + 3000;
        while (!document.hasFocus() && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: `${err.name}: ${err.message}` };
      }
    },
  });
  const result = injection?.result;
  if (!result?.ok) throw new Error(result?.error || "Failed to write to clipboard");
}

async function downloadImage(dataUrl, filename) {
  await chrome.downloads.download({ url: dataUrl, filename, saveAs: true });
}

async function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function cropDataUrl(dataUrl, rect, devicePixelRatio) {
  const sourceBlob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(sourceBlob);
  const sx = Math.round(rect.x * devicePixelRatio);
  const sy = Math.round(rect.y * devicePixelRatio);
  const sw = Math.round(rect.width * devicePixelRatio);
  const sh = Math.round(rect.height * devicePixelRatio);
  const canvas = new OffscreenCanvas(sw, sh);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  const croppedBlob = await canvas.convertToBlob({ type: "image/png" });
  return blobToDataUrl(croppedBlob);
}

async function captureVisible(windowId) {
  return chrome.tabs.captureVisibleTab(windowId, { format: "png" });
}

// Many modern sites trigger scroll-reveal animations or lazy-loaded images via an
// IntersectionObserver that only fires when an element actually crosses the viewport from a
// real scroll. If the viewport is enlarged straight to the page's full height without ever
// scrolling, below-the-fold elements were never "seen", so their animations haven't settled
// (they can look blank, or on sites with scroll-pin/sticky sections appear repeated).
// Scrolling down gradually first triggers those animations/lazy-loads naturally before the
// capture.
async function autoScrollThroughPage(tabId) {
  const expression = `
    (function () {
      return new Promise((resolve) => {
        const scroller = document.scrollingElement || document.documentElement;
        const step = Math.max(window.innerHeight * 0.8, 200);
        function tick() {
          const before = scroller.scrollTop;
          window.scrollBy(0, step);
          const reachedBottom = scroller.scrollTop >= scroller.scrollHeight - window.innerHeight - 1;
          if (reachedBottom || scroller.scrollTop === before) {
            setTimeout(() => {
              window.scrollTo(0, 0);
              setTimeout(resolve, 150);
            }, 250);
          } else {
            setTimeout(tick, 120);
          }
        }
        tick();
      });
    })()
  `;
  await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", {
    expression,
    awaitPromise: true,
  });
}

// Some pages put their scrollable content inside an `overflow:auto`/`scroll` element (common in
// SPA/flex layouts) instead of the window. Then window.scrollBy can't scroll it AND the document's
// scrollHeight/cssContentSize is only the viewport — so a full-page capture gets just one screen.
// Temporarily flatten those containers into normal document flow so the whole page is captured.
const EXPAND_SCROLLERS = `(function () {
  window.__yoshtoolCapRestore = [];
  try { window.scrollTo(0, 0); } catch (e) {} // pin fixed elements relative to the document top
  for (const el of document.querySelectorAll("*")) {
    const s = getComputedStyle(el);
    const isScroller = (s.overflowY === "auto" || s.overflowY === "scroll") &&
        el.scrollHeight > el.clientHeight + 50 && el.clientHeight > 150;
    // sticky/fixed bars float over whatever scrolls under them; in a full-page shot (which captures
    // past the viewport) they'd paint ONCE at their stuck position, covering the content there.
    const isSticky = s.position === "sticky";
    const isFixed = s.position === "fixed";
    if (!isScroller && !isSticky && !isFixed) continue;
    window.__yoshtoolCapRestore.push([el, el.getAttribute("style") || ""]);
    if (isScroller) {
      el.style.height = "auto";
      el.style.maxHeight = "none";
      el.style.overflow = "visible";
    }
    if (isSticky) {
      // Sticky header/footer -> static: it flows to its natural spot, drawn once, no overlap.
      el.style.setProperty("position", "static", "important");
    } else if (isFixed) {
      // Fixed sidebar/header -> absolute, pinned at its current document position. This leaves the
      // page layout untouched (no content shift) AND stops it floating over the scrolled content, so
      // it's drawn once where it sits rather than repeated down every viewport band.
      const r = el.getBoundingClientRect();
      el.style.setProperty("position", "absolute", "important");
      el.style.setProperty("top", (r.top + window.scrollY) + "px", "important");
      el.style.setProperty("left", (r.left + window.scrollX) + "px", "important");
      el.style.setProperty("bottom", "auto", "important");
      el.style.setProperty("right", "auto", "important");
      el.style.setProperty("margin", "0", "important");
    }
  }
  return window.__yoshtoolCapRestore.length;
})()`;
const RESTORE_SCROLLERS = `(function () {
  (window.__yoshtoolCapRestore || []).forEach(function (p) { p[0].setAttribute("style", p[1]); });
  window.__yoshtoolCapRestore = [];
})()`;

async function captureFullPage(tabId, { redact = false } = {}) {
  // If Device mode already holds the debugger on this tab, reuse that session (and leave it
  // attached afterwards) so the shot captures the emulated mobile viewport without dropping device
  // mode. Otherwise attach/detach as usual.
  const ownsAttach = !simAttached.has(tabId);
  if (ownsAttach) await chrome.debugger.attach({ tabId }, "1.3");
  let expanded = false;
  let redactActive = false;
  try {
    // Flatten inner scroll containers first, so their content becomes part of the tall document.
    await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", { expression: EXPAND_SCROLLERS });
    expanded = true;
    await autoScrollThroughPage(tabId);
    if (redact) {
      // Detect + let the user confirm redactions ON THE FLATTENED, fully-scrolled page, so the solid
      // boxes (document coordinates) line up exactly with what captureBeyondViewport renders. Running
      // the overlay BEFORE the flatten (the old order) left every box misaligned once fixed/sticky
      // elements were neutralised and the page reflowed — and the shot could miss the lower page.
      redactActive = true;
      const proceed = await runRedactOverlay({ id: tabId });
      if (!proceed) throw new Error("Redaction cancelled");
    }
    // Measure layout AFTER scroll/lazy-load completes — newly loaded images can change the height.
    const metrics = await chrome.debugger.sendCommand({ tabId }, "Page.getLayoutMetrics");
    // cssContentSize is CSS px; contentSize is the fallback on older Chrome.
    const size = metrics.cssContentSize || metrics.contentSize;
    // Use the LARGER of cssContentSize and the live scrollHeight — some layouts under-report one.
    const sh = await chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", {
      expression:
        "Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)",
      returnByValue: true,
    });
    const width = Math.ceil(size.width);
    const height = Math.min(
      Math.max(Math.ceil(size.height), sh.result?.value || 0),
      MAX_CAPTURE_DIMENSION,
    );

    // Settle so lazy-load / expanded content paints.
    await new Promise((resolve) => setTimeout(resolve, 350));

    // Capture beyond the viewport WITHOUT resizing it. Resizing (setDeviceMetricsOverride) breaks
    // pages that size sections in vh units — each 100vh block balloons to the full page height and
    // pushes the rest off the captured area. captureBeyondViewport is the Puppeteer/Playwright
    // approach; verified against real inner-scroll (obfusgated) and vh-based (superadblocktest) pages.
    const result = await chrome.debugger.sendCommand({ tabId }, "Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    return "data:image/png;base64," + result.data;
  } finally {
    if (redactActive) {
      // Remove the (now-captured) redaction overlay from the live page.
      chrome.tabs.sendMessage(tabId, { type: "redact-cleanup" }).catch(() => {});
    }
    if (expanded) {
      await chrome.debugger
        .sendCommand({ tabId }, "Runtime.evaluate", { expression: RESTORE_SCROLLERS })
        .catch(() => {}); // put the inner scroll containers back
    }
    if (ownsAttach) {
      await chrome.debugger.detach({ tabId }).catch(() => {});
      // Pause so the "is debugging" infobar disappears and focus can return to the page —
      // important so the clipboard write that follows isn't rejected.
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
}

// ---- Full page via scroll-and-stitch (the "Full (stitch)" button) ----
// Instead of one giant captureBeyondViewport paint (which can mis-render dynamic charts and misses
// some inner-scroll layouts), scroll the page one screen at a time, capture each VISIBLE viewport
// (where charts render at their real size), and stitch the screens into one tall PNG. Fixed/sticky
// elements are hidden after the first tile so they appear once. Inner scroll containers are flattened
// first so their content joins the window flow. Leaves the original "Full page" button untouched.
const STITCH_FLATTEN = `(function () {
  window.__yoshtoolStitch = { scrollers: [], hidden: [] };
  try { window.scrollTo(0, 0); } catch (e) {}
  const seen = new Set();
  const relax = (el) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    window.__yoshtoolStitch.scrollers.push([el, el.getAttribute("style") || ""]);
    el.style.setProperty("height", "auto", "important");
    el.style.setProperty("max-height", "none", "important");
    el.style.setProperty("overflow", "visible", "important");
  };
  for (const el of document.querySelectorAll("*")) {
    const s = getComputedStyle(el);
    if ((s.overflowY === "auto" || s.overflowY === "scroll") &&
        el.scrollHeight > el.clientHeight + 50 && el.clientHeight > 150) {
      // Flatten the scroller AND every ancestor that could clip it (a fixed/vh height or a
      // hidden/auto/scroll overflow) up to <html>. Otherwise an ancestor with height:100vh +
      // overflow:hidden keeps the document one screen tall, so the window can't scroll and a
      // full-page / stitch capture only gets the first screen (common app-shell layout).
      relax(el);
      let node = el.parentElement;
      while (node) {
        const cs = getComputedStyle(node);
        if (cs.overflowY === "hidden" || cs.overflowY === "auto" || cs.overflowY === "scroll" ||
            cs.maxHeight !== "none" || cs.height !== "auto") {
          relax(node);
        }
        node = node.parentElement;
      }
    }
  }
  // Make sure html/body never clip the now-tall content.
  relax(document.documentElement);
  if (document.body) relax(document.body);
  return window.__yoshtoolStitch.scrollers.length;
})()`;
const STITCH_HIDE_STUCK = `(function () {
  const st = window.__yoshtoolStitch || (window.__yoshtoolStitch = { scrollers: [], hidden: [] });
  for (const el of document.querySelectorAll("*")) {
    const p = getComputedStyle(el).position;
    if (p === "fixed" || p === "sticky") {
      st.hidden.push([el, el.style.visibility]);
      el.style.setProperty("visibility", "hidden", "important"); // keeps layout (no reflow)
    }
  }
  return st.hidden.length;
})()`;
const STITCH_RESTORE = `(function () {
  const st = window.__yoshtoolStitch || { scrollers: [], hidden: [] };
  st.hidden.forEach(function (p) { p[0].style.visibility = p[1]; });
  st.scrollers.forEach(function (p) { p[0].setAttribute("style", p[1]); });
  window.__yoshtoolStitch = { scrollers: [], hidden: [] };
})()`;

async function captureFullPageStitch(tabId, { redact = false } = {}) {
  const ownsAttach = !simAttached.has(tabId);
  if (ownsAttach) await chrome.debugger.attach({ tabId }, "1.3");
  const evalJS = (expression, awaitPromise = false) =>
    chrome.debugger.sendCommand({ tabId }, "Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
  let flattened = false, redactActive = false, stuckHidden = false;
  try {
    await evalJS(STITCH_FLATTEN);
    flattened = true;
    await autoScrollThroughPage(tabId); // load lazy content, return to top
    if (redact) {
      redactActive = true;
      const ok = await runRedactOverlay({ id: tabId });
      if (!ok) throw new Error("Redaction cancelled");
    }
    const info = JSON.parse(
      (await evalJS(`JSON.stringify({
        width: Math.max(document.documentElement.clientWidth, document.documentElement.scrollWidth),
        height: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
        vw: window.innerWidth, vh: window.innerHeight
      })`)).result.value,
    );
    const vh = Math.max(1, Math.floor(info.vh));
    const totalH = Math.min(Math.ceil(info.height), MAX_CAPTURE_DIMENSION);

    // Capture tiles top-to-bottom.
    const tiles = [];
    let targetY = 0, idx = 0, guard = 0;
    while (targetY < totalH && guard++ < 400) {
      await evalJS(`window.scrollTo(0, ${targetY})`);
      if (idx === 1 && !stuckHidden) { await evalJS(STITCH_HIDE_STUCK); stuckHidden = true; }
      await new Promise((r) => setTimeout(r, 140)); // let charts/lazy content paint while visible
      const realY = Math.round((await evalJS("window.scrollY || document.documentElement.scrollTop || 0")).result.value);
      const shot = await chrome.debugger.sendCommand({ tabId }, "Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
      });
      tiles.push({ data: shot.data, y: realY });
      idx++;
      if (realY + vh >= totalH - 1) break; // reached the bottom
      const nextY = realY + vh;
      if (nextY <= targetY) break; // page didn't advance (unscrollable) — stop instead of looping
      targetY = nextY;
    }

    // Stitch into one tall PNG. The per-tile image is viewport-sized × the real device scale; derive
    // that scale from the first tile so the math is correct on any DPR / zoom.
    let canvas = null, ctx = null, scale = 1;
    for (let i = 0; i < tiles.length; i++) {
      const blob = await (await fetch("data:image/png;base64," + tiles[i].data)).blob();
      const bmp = await createImageBitmap(blob);
      if (i === 0) {
        scale = bmp.width / Math.max(1, info.vw);
        const cw = bmp.width;
        const ch = Math.min(Math.max(1, Math.round(totalH * scale)), MAX_CAPTURE_DIMENSION);
        canvas = new OffscreenCanvas(cw, ch);
        ctx = canvas.getContext("2d");
      }
      ctx.drawImage(bmp, 0, Math.round(tiles[i].y * scale));
      bmp.close();
    }
    if (!canvas) throw new Error("No frames captured");
    const outBlob = await canvas.convertToBlob({ type: "image/png" });
    return await blobToDataUrl(outBlob);
  } finally {
    if (redactActive) chrome.tabs.sendMessage(tabId, { type: "redact-cleanup" }).catch(() => {});
    if (flattened) await evalJS(STITCH_RESTORE).catch(() => {});
    if (ownsAttach) {
      await chrome.debugger.detach({ tabId }).catch(() => {});
      await new Promise((r) => setTimeout(r, 300)); // let the debugger infobar clear before clipboard
    }
  }
}

// Select a crop area: inject selector.js, return {rect, devicePixelRatio}. The image capture
// is done separately so (for area + redact mode) the redact overlay can run AFTER the area
// is selected.
function selectArea(tab) {
  return new Promise((resolve, reject) => {
    chrome.scripting
      .executeScript({ target: { tabId: tab.id }, files: ["selector.js"] })
      .then(() => {
        const listener = (message, sender) => {
          if (sender.tab?.id !== tab.id) return;
          if (message.type === "area-selected") {
            chrome.runtime.onMessage.removeListener(listener);
            resolve({ rect: message.rect, devicePixelRatio: message.devicePixelRatio });
          } else if (message.type === "area-cancelled") {
            chrome.runtime.onMessage.removeListener(listener);
            reject(new Error("Area selection cancelled"));
          }
        };
        chrome.runtime.onMessage.addListener(listener);
      })
      .catch(reject);
  });
}

// Phase 1 "detect then propose": inject redact-overlay.js, wait for the user to confirm (box
// turns solid) or cancel. A solid box gets captured as a permanent redaction. clipRect
// (optional, viewport coords) limits detection candidates to the crop area. Returns true to
// proceed, false if cancelled.
function runRedactOverlay(tab, clipRect) {
  const prep = clipRect
    ? chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (c) => {
          window.__yoshtoolRedactClip = c;
        },
        args: [clipRect],
      })
    : Promise.resolve();
  return new Promise((resolve, reject) => {
    prep
      .then(() => chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["redact-overlay.js"] }))
      .then(() => {
        const listener = (message, sender) => {
          if (sender.tab?.id !== tab.id) return;
          if (message.type === "redact-ready") {
            chrome.runtime.onMessage.removeListener(listener);
            resolve(true);
          } else if (message.type === "redact-cancelled") {
            chrome.runtime.onMessage.removeListener(listener);
            resolve(false);
          }
        };
        chrome.runtime.onMessage.addListener(listener);
      })
      .catch(reject);
  });
}

async function handleCapture({ mode, output, tab, redact }) {
  let dataUrl;
  let redactShown = false;
  try {
    if (mode === "area") {
      // Area: pick the crop FIRST, then redact (limited to the crop), then capture + crop.
      const area = await selectArea(tab);
      if (redact) {
        redactShown = true;
        const proceed = await runRedactOverlay(tab, area.rect);
        if (!proceed) throw new Error("Redaction cancelled");
      }
      const full = await captureVisible(tab.windowId);
      dataUrl = await cropDataUrl(full, area.rect, area.devicePixelRatio);
    } else if (mode === "screen") {
      // Screen: redact the current viewport first, then capture it.
      if (redact) {
        redactShown = true;
        const proceed = await runRedactOverlay(tab);
        if (!proceed) throw new Error("Redaction cancelled");
      }
      dataUrl = await captureVisible(tab.windowId);
    } else if (mode === "full") {
      // Full page: captureFullPage runs the redact overlay ITSELF, after it has flattened and scrolled
      // the page, so the boxes align with the captured (reflowed) layout. It also owns the cleanup.
      dataUrl = await captureFullPage(tab.id, { redact });
    } else if (mode === "full-stitch") {
      // Full page via scroll-and-stitch (also owns the redact overlay + cleanup).
      dataUrl = await captureFullPageStitch(tab.id, { redact });
    } else {
      throw new Error(`Unknown capture mode: ${mode}`);
    }
  } finally {
    // Clean up the redact overlay from the page after the capture (success or failure).
    if (redactShown) {
      chrome.tabs.sendMessage(tab.id, { type: "redact-cleanup" }).catch(() => {});
    }
  }

  const filename = `screenshot-${mode}-${Date.now()}.png`;
  if (output === "file") {
    await downloadImage(dataUrl, filename);
    // The toast is shown AFTER the image is taken, so it isn't captured in the shot.
    await showToastInTab(tab.id, "Screenshot saved");
  } else {
    // Refocus the target window+tab before writing the clipboard. For full page, the debugger
    // infobar briefly steals focus; without this clipboard.write is rejected "Document is not
    // focused".
    try {
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tab.id, { active: true });
    } catch {
      // ignore; the clipboard-writer script still waits for focus on its own
    }
    try {
      await writeImageToClipboard(tab.id, dataUrl);
      await showToastInTab(tab.id, "Screenshot copied to clipboard");
    } catch (err) {
      // Don't lose the capture: if the clipboard is rejected, offer to save as a file.
      await downloadImage(dataUrl, filename);
      await showToastInTab(tab.id, "Clipboard rejected — image saved as a file", true);
      throw new Error(`clipboard rejected (${err.message}), image offered for saving as a file`);
    }
  }
}

// The popup is already closed while the capture runs, so there's nowhere to show the
// result/error directly. The status is stored here and read by popup.js when reopened, so
// success/failure stays visible (no need to guess from whether a result landed on the
// clipboard).
async function reportCaptureStatus(status) {
  await chrome.storage.local.set({ captureStatus: { ...status, at: Date.now() } });
}

function runCaptureWithStatus(opts) {
  handleCapture(opts)
    .then(() => reportCaptureStatus({ ok: true, mode: opts.mode, output: opts.output }))
    .catch((err) => {
      console.error("Capture failed:", err);
      reportCaptureStatus({ ok: false, mode: opts.mode, output: opts.output, error: err.message });
    });
}

// In-page color picker: snapshot the viewport then inject eyedropper.js, so the popup can
// close and not block the selection (the ColorZilla approach). eyedropper.js itself copies to
// the clipboard and saves to the color history.
async function runEyedropper(tab) {
  if (!tab?.id) return;
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (d) => {
        window.__yoshtoolEyeImg = d;
      },
      args: [dataUrl],
    });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["eyedropper.js"] });
  } catch (err) {
    console.warn("eyedropper failed:", err);
  }
}

// ---------- Frame view (live iframe device simulator) ----------
// Separate from CDP "Device mode": frame.html loads a site inside a device-sized iframe. To let
// arbitrary sites be framed + render mobile, we (a) add scoped session DNR rules that strip
// X-Frame-Options/CSP and set the device UA ONLY on sub_frames our extension initiates, and (b)
// register the MAIN-world spoofer (inert unless a frame carries our window.name payload). Both are
// torn down when the last Frame view tab closes. Needs the global *://*/* host grant.

async function registerFrameSpoofer() {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [FRAME_SPOOFER_ID] }).catch(() => []);
  if (existing.some((s) => s.id === FRAME_SPOOFER_ID)) return;
  await chrome.scripting.registerContentScripts([
    {
      id: FRAME_SPOOFER_ID,
      js: ["device-frame-spoofer.js"],
      world: "MAIN",
      matches: ["*://*/*"],
      allFrames: true,
      matchOriginAsFallback: true,
      runAt: "document_start",
      persistAcrossSessions: false,
    },
  ]);
}

async function startFrameView(ua) {
  if (!(await isGlobalGranted())) {
    return { ok: false, error: "All-sites access is required to load sites in a frame." };
  }
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [FRAME_DNR_STRIP_ID, FRAME_DNR_UA_ID],
      addRules: buildFrameDnrRules(chrome.runtime.id, ua || ""),
    });
    await registerFrameSpoofer();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: "Couldn't start Frame view: " + err.message };
  }
}

async function setFrameUa(ua) {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [FRAME_DNR_UA_ID],
      addRules: [buildFrameUaRule(chrome.runtime.id, ua || "")],
    });
  } catch (err) {
    /* ignore */
  }
}

async function teardownFrameView() {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [FRAME_DNR_STRIP_ID, FRAME_DNR_UA_ID] });
  } catch (e) {}
  try {
    const reg = await chrome.scripting.getRegisteredContentScripts({ ids: [FRAME_SPOOFER_ID] }).catch(() => []);
    if (reg.some((s) => s.id === FRAME_SPOOFER_ID)) {
      await chrome.scripting.unregisterContentScripts({ ids: [FRAME_SPOOFER_ID] });
    }
  } catch (e) {}
}

// Keep rules/spoofer alive only while a frame.html tab exists; tear down when the last one closes.
async function syncFrameView() {
  const base = chrome.runtime.getURL("frame.html");
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const anyOpen = tabs.some((t) => typeof t.url === "string" && t.url.startsWith(base));
  if (!anyOpen && frameOverlays.size === 0) await teardownFrameView();
}

chrome.tabs.onRemoved.addListener((tid) => { closeFrameOverlay(tid); syncFrameView(); });

// --- Frame view OVERLAY (injected into the ACTIVE tab, so the address bar keeps the site URL) ---
// Unlike the frame.html tab, the overlay's iframe is initiated by the HOST page, so the DNR rules are
// scoped to the host page's domain(s) where an overlay is currently open (not the extension id).
const frameOverlays = new Map(); // tabId -> { host, deviceId, url }
let frameOverlayUa = "";

function overlayHosts() {
  return [...new Set([...frameOverlays.values()].map((o) => o.host).filter(Boolean))];
}
async function syncOverlayDnr() {
  const hosts = overlayHosts();
  if (!hosts.length) { await teardownFrameView(); return; }
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [FRAME_DNR_STRIP_ID, FRAME_DNR_UA_ID],
      addRules: buildFrameDnrRules(hosts, frameOverlayUa || ""),
    });
    await registerFrameSpoofer();
  } catch (e) {}
}
async function openFrameOverlay({ tabId, tabUrl, deviceId, url }) {
  if (tabId == null) return { ok: false, error: "No active tab." };
  if (!(await isGlobalGranted())) return { ok: false, error: "All-sites access is required — enable it first (e.g. the popup blocker / rail toggle)." };
  let host = "";
  try { host = new URL(tabUrl).hostname; } catch (e) {}
  const dev = DEVICES.find((d) => d.id === deviceId) || DEVICES.find((d) => d.mobile) || DEVICES[0];
  frameOverlays.set(tabId, { host, deviceId: dev ? dev.id : "", url: url || tabUrl || "" });
  frameOverlayUa = (dev && dev.ua) || frameOverlayUa;
  await syncOverlayDnr();
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["frame-overlay.js"] });
  } catch (err) {
    frameOverlays.delete(tabId);
    await syncOverlayDnr();
    return { ok: false, error: "Couldn't open the overlay on this page: " + err.message };
  }
  return { ok: true };
}
async function setOverlayUa(ua) {
  frameOverlayUa = ua || frameOverlayUa;
  if (!overlayHosts().length) return;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [FRAME_DNR_UA_ID],
      addRules: [buildFrameUaRule(overlayHosts(), frameOverlayUa || "")],
    });
  } catch (e) {}
}
async function closeFrameOverlay(tabId) {
  if (tabId != null && frameOverlays.has(tabId)) {
    frameOverlays.delete(tabId);
    await syncOverlayDnr();
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "capture") {
    runCaptureWithStatus(message);
    return false;
  }
  if (message?.type === "eyedropper") {
    runEyedropper(message.tab);
    return false;
  }
  if (message?.type === "frame-view:start") {
    startFrameView(message.ua).then((r) => { try { sendResponse(r); } catch (e) {} });
    return true; // async
  }
  if (message?.type === "frame-view:ua") {
    setFrameUa(message.ua).then(() => { try { sendResponse({ ok: true }); } catch (e) {} });
    return true; // async
  }
  if (message?.type === "frame-view:stop") {
    syncFrameView();
    return false;
  }
  if (message?.type === "frame-overlay:open") {
    openFrameOverlay({ tabId: message.tabId, tabUrl: message.tabUrl, deviceId: message.deviceId, url: message.url })
      .then((r) => { try { sendResponse(r); } catch (e) {} });
    return true; // async
  }
  if (message?.type === "frame-overlay:config") {
    const cfg = frameOverlays.get(sender?.tab?.id);
    try { sendResponse({ devices: DEVICES, deviceId: cfg ? cfg.deviceId : "", url: cfg ? cfg.url : "" }); } catch (e) {}
    return false;
  }
  if (message?.type === "frame-overlay:ua") {
    setOverlayUa(message.ua).then(() => { try { sendResponse({ ok: true }); } catch (e) {} });
    return true; // async
  }
  if (message?.type === "frame-overlay:close") {
    closeFrameOverlay(sender?.tab?.id);
    return false;
  }
  if (message?.cmd && String(message.cmd).startsWith("pb-")) {
    return handlePopblockMessage(message, sender, sendResponse);
  }
  if (message?.cmd === "translate") {
    handleTranslate(message).then((r) => { try { sendResponse(r); } catch (e) {} });
    return true; // async response
  }
  if (message?.cmd === "translate-batch") {
    handleTranslateBatch(message).then((r) => { try { sendResponse(r); } catch (e) {} });
    return true; // async response
  }
  if (message?.cmd === "fill-form") {
    if (sender.tab?.id) {
      chrome.scripting.executeScript({ target: { tabId: sender.tab.id }, files: ["filler.js"] }).catch(() => {});
    }
    return false;
  }
  if (message?.cmd === "rail-run") {
    runRailAction(message.action, sender.tab);
    return false;
  }
  if (message?.cmd === "rail-stats") {
    // Blocked breakdown + cumulative totals + protection state for the rail's overview card. net =
    // ads+trackers (DNR can't split them, best-effort for the active tab), cos = elements hidden,
    // pop = popups blocked, sensor = fields masked. today/total are persistent.
    buildRailStats(sender)
      .then((r) => { try { sendResponse(r); } catch (e) {} })
      .catch(() => { try { sendResponse(null); } catch (e) {} });
    return true; // async response
  }
  return false;
});

// One translation request to the free Google endpoint. Throws on HTTP/parse failure.
async function translateOne(text, to) {
  const resp = await fetch(buildTranslateUrl(text, to), { credentials: "omit" });
  if (!resp.ok) throw new Error(`Endpoint ${resp.status}${resp.status === 429 ? " (rate-limited)" : ""}`);
  const data = await resp.json();
  return parseTranslateResponse(data); // { text, source }
}

// Translate text via the free Google endpoint. The SW can fetch it (host permission +
// CORS-exempt) where a content script can't. Target language comes from storage (default id).
async function handleTranslate(message) {
  const text = String(message.text || "").trim();
  if (!text) return { ok: false, error: "No text" };
  try {
    const r = await chrome.storage.local.get("translateTarget");
    const to = message.to || (r && r.translateTarget) || "id";
    const { text: translated, source } = await translateOne(text, to);
    if (!translated) return { ok: false, error: "Empty translation" };
    return { ok: true, text: translated, source };
  } catch (e) {
    return { ok: false, error: "Request failed (" + (e && e.message ? e.message : "network") + ")" };
  }
}

// Batched translation for full-page mode. The content script sends every block's text at once;
// here we de-duplicate, translate with a small concurrency pool (the free endpoint rate-limits
// under bulk, so we cap in-flight requests and back off on failure), then map results back onto the
// original (possibly repeated) input order. Best-effort: failed items come back as "" and are left
// untranslated on the page.
async function handleTranslateBatch(message) {
  const texts = Array.isArray(message.texts) ? message.texts.map((t) => String(t || "")) : [];
  if (!texts.length) return { ok: true, translations: [] };
  let to = message.to;
  if (!to) {
    const r = await chrome.storage.local.get("translateTarget");
    to = (r && r.translateTarget) || "id";
  }
  const unique = [...new Set(texts.filter((t) => t.trim()))];
  const result = new Map();
  const CONCURRENCY = 5;
  let cursor = 0;
  let failures = 0;
  async function worker() {
    while (cursor < unique.length) {
      const t = unique[cursor++];
      let out = "";
      for (let attempt = 0; attempt < 3; attempt++) {
        try { out = (await translateOne(t, to)).text || ""; break; }
        catch (e) {
          failures++;
          await new Promise((res) => setTimeout(res, 300 * (attempt + 1))); // backoff
        }
      }
      result.set(t, out);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, unique.length) }, worker));
  return { ok: true, translations: texts.map((t) => result.get(t) || ""), failures };
}

// Keyboard shortcuts (manifest "commands"). _execute_action opens the popup automatically;
// here it's only capture modes. The output/redact preference is read from storage, same as
// when triggered from the popup. activeTab is granted automatically when a command fires.
const COMMAND_MODE = {
  "capture-area": "area",
  "capture-screen": "screen",
  "capture-full": "full",
};
chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  // Fill the form with dummy data (inject filler.js; its options are read from storage by filler.js).
  if (command === "fill-dummy") {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["filler.js"] }).catch(() => {});
    return;
  }
  // Element blocker: pick (persist per-site) or zap (one-shot). Injected like the other overlays.
  if (command === "pick-element") {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["picker.js"] }).catch(() => {});
    return;
  }
  if (command === "zap-element") {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["zapper.js"] }).catch(() => {});
    return;
  }
  if (command === "edit-page") {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["editpage.js"] }).catch(() => {});
    return;
  }
  if (command === "reveal-password") {
    chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["password-reveal.js"] }).catch(() => {});
    return;
  }
  const mode = COMMAND_MODE[command];
  if (!mode) return;
  const { saveFileScreenshot, redactScreenshot } = await chrome.storage.local.get([
    "saveFileScreenshot",
    "redactScreenshot",
  ]);
  runCaptureWithStatus({
    mode,
    output: saveFileScreenshot ? "file" : "clipboard",
    tab,
    redact: !!redactScreenshot,
  });
});

// ============================================================================
// Device mode (responsive / mobile simulation) — drives Chrome's own emulation
// engine over CDP (chrome.debugger) on the REAL tab. See device-presets.js for
// why CDP rather than an <iframe> simulator. State per tab is persisted under
// storage "deviceModes" ({ [tabId]: {deviceId, custom, landscape, label} }) so
// the popup reflects it; `simAttached` (declared near the top) tracks which tabs
// this SW instance currently holds the debugger on.
// ============================================================================
const DEVICE_MODES_KEY = "deviceModes";

let CHROME_MAJOR = null;
function chromeMajor() {
  if (CHROME_MAJOR == null) CHROME_MAJOR = getLiveChromeMajor(navigator.userAgent) || 0;
  return CHROME_MAJOR;
}

async function getDeviceModes() {
  const r = await chrome.storage.local.get(DEVICE_MODES_KEY);
  return (r && r[DEVICE_MODES_KEY]) || {};
}
async function setDeviceModes(modes) {
  await chrome.storage.local.set({ [DEVICE_MODES_KEY]: modes });
}

// Turn a stored request into the device object the builders expect. A preset resolves by id; a
// custom size becomes a synthetic desktop-UA device (plain resize + touch, real UA kept).
function resolveSimDevice(state) {
  if (state && state.custom) {
    const c = state.custom;
    const w = Math.max(50, Math.min(4000, Math.round(Number(c.width) || 390)));
    const h = Math.max(50, Math.min(4000, Math.round(Number(c.height) || 844)));
    const dpr = Math.max(0.5, Math.min(4, Number(c.dpr) || 1));
    return {
      __custom: true,
      os: "custom",
      width: w,
      height: h,
      deviceScaleFactor: dpr,
      mobile: w < 768,
      maxTouchPoints: 5,
    };
  }
  return getDevice(state && state.deviceId) || null;
}

function simLabel(state, device) {
  if (device.__custom) return `Responsive ${device.width}×${device.height}`;
  return device.label;
}

async function ensureSimAttached(tabId) {
  if (simAttached.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
  } catch (err) {
    const msg = String((err && err.message) || err);
    // A debugger already attached by this extension (e.g. a lost-state device mode) is fine to
    // reuse. "Another debugger"/DevTools conflicts must surface to the caller.
    if (!/already attached/i.test(msg)) throw err;
  }
  simAttached.add(tabId);
}

async function applySimOverrides(tabId, device, landscape) {
  await chrome.debugger.sendCommand({ tabId }, "Emulation.setDeviceMetricsOverride", buildMetricsOverride(device, landscape));
  await chrome.debugger.sendCommand({ tabId }, "Emulation.setTouchEmulationEnabled", buildTouchOverride(device));
  if (device.__custom) {
    // Responsive (custom) keeps the real desktop UA. Set it explicitly so switching here FROM a
    // real device clears that device's mobile UA override on the reused session.
    await chrome.debugger.sendCommand({ tabId }, "Emulation.setUserAgentOverride", { userAgent: navigator.userAgent });
  } else {
    await chrome.debugger.sendCommand({ tabId }, "Emulation.setUserAgentOverride", buildUserAgentOverride(device, chromeMajor()));
  }
}

async function applyDeviceMode(tabId, state, { reload = true } = {}) {
  const device = resolveSimDevice(state);
  if (!device) throw new Error("Unknown device");
  await ensureSimAttached(tabId);
  await applySimOverrides(tabId, device, !!state.landscape);
  const modes = await getDeviceModes();
  modes[tabId] = {
    deviceId: state.deviceId || null,
    custom: state.custom || null,
    landscape: !!state.landscape,
    label: simLabel(state, device),
  };
  await setDeviceModes(modes);
  // Reload so the main document re-requests with the emulated UA and re-runs mobile detection.
  // (The override persists on the attached session, so the fresh navigation uses it.)
  if (reload) {
    try { await chrome.tabs.reload(tabId); } catch (e) {}
  }
  return modes[tabId];
}

async function stopDeviceMode(tabId, { reload = true } = {}) {
  // Clear overrides then detach (detaching alone also clears them; clearing first is belt-and-braces
  // in case detach is refused). Reset UA to the real one explicitly for the still-loaded page.
  try {
    await chrome.debugger.sendCommand({ tabId }, "Emulation.clearDeviceMetricsOverride").catch(() => {});
    await chrome.debugger.sendCommand({ tabId }, "Emulation.setTouchEmulationEnabled", { enabled: false }).catch(() => {});
    await chrome.debugger.sendCommand({ tabId }, "Emulation.setUserAgentOverride", { userAgent: navigator.userAgent }).catch(() => {});
  } catch (e) {}
  await chrome.debugger.detach({ tabId }).catch(() => {});
  simAttached.delete(tabId);
  const modes = await getDeviceModes();
  if (modes[tabId]) {
    delete modes[tabId];
    await setDeviceModes(modes);
  }
  if (reload) {
    try { await chrome.tabs.reload(tabId); } catch (e) {}
  }
}

// The debugger detached on its own: the user clicked "Cancel" on the infobar, opened DevTools on the
// tab (device mode can't coexist with DevTools), or the tab closed. Clear the stored state so the
// popup shows device mode off. (A detach caused by SW termination does not reach this listener,
// because the SW is gone; it re-establishes via tabs.onUpdated below when the tab next loads.)
chrome.debugger.onDetach.addListener(async (source, _reason) => {
  const tabId = source && source.tabId;
  if (tabId == null) return;
  simAttached.delete(tabId);
  const modes = await getDeviceModes();
  if (modes[tabId]) {
    delete modes[tabId];
    await setDeviceModes(modes);
  }
});

// Re-establish device mode after a navigation — insurance for the case where the SW was terminated
// (losing the attachment) and later woken by the tab loading. No reload here (that would loop).
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status !== "loading") return;
  const modes = await getDeviceModes();
  const state = modes[tabId];
  if (!state) return;
  const device = resolveSimDevice(state);
  if (!device) return;
  try {
    await ensureSimAttached(tabId);
    await applySimOverrides(tabId, device, !!state.landscape);
  } catch (e) {
    // Attach can fail (DevTools open, tab gone) — leave the stored state; onDetach/close will clean up.
  }
});

// Forget a tab's device-mode state when it closes.
chrome.tabs.onRemoved.addListener(async (tabId) => {
  simAttached.delete(tabId);
  const modes = await getDeviceModes();
  if (modes[tabId]) {
    delete modes[tabId];
    await setDeviceModes(modes);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.cmd !== "string" || !message.cmd.startsWith("sim-")) return;
  if (message.cmd === "sim-apply") {
    applyDeviceMode(message.tabId, message.state || {})
      .then((state) => sendResponse({ ok: true, state }))
      .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true; // async
  }
  if (message.cmd === "sim-stop") {
    stopDeviceMode(message.tabId)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true; // async
  }
  if (message.cmd === "sim-status") {
    getDeviceModes()
      .then((modes) => sendResponse({ ok: true, state: modes[message.tabId] || null }))
      .catch(() => sendResponse({ ok: true, state: null }));
    return true; // async
  }
  return false;
});

// ============================================================================
// Tech profiler — identify the technologies a page is built with (Wappalyzer-style).
// The GPL webappanalyzer dataset (tech-data/) is fetched + parsed in the SW and cached; a MAIN-world
// probe collects page signals (url, scriptSrc, inline scripts, meta, cookies, js globals, dom), and
// tech-core.js does the matching. On-demand via the popup; no new permission (activeTab + scripting).
// ============================================================================
let techCache = null; // { technologies, byName, categories, plan }
async function getTechData() {
  if (techCache) return techCache;
  const letters = ["_", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z"];
  const [catJson, ...techJsons] = await Promise.all([
    fetch(chrome.runtime.getURL("tech-data/categories.json")).then((r) => r.json()),
    ...letters.map((c) => fetch(chrome.runtime.getURL(`tech-data/technologies/${c}.json`)).then((r) => r.json()).catch(() => ({}))),
  ]);
  const data = Object.assign({}, ...techJsons);
  const categories = techSetCategories(catJson);
  const { technologies, conditional, byName } = prepareTechnologies(data);
  // The probe must also evaluate js chains / dom selectors used by conditional techs (e.g. Radix).
  const plan = collectProbePlan([...technologies, ...conditional]);
  techCache = { technologies, conditional, byName, categories, plan };
  return techCache;
}

// MAIN-world probe: resolves the requested js chains + dom selectors and collects static signals.
// Self-contained (runs in the page context); returns a serializable signals object.
function techProbe(jsChains, domSpec) {
  const out = { url: location.href, scriptSrc: [], scripts: "", meta: {}, cookies: {}, js: {}, dom: {} };
  try {
    for (const s of document.scripts) {
      if (s.src) out.scriptSrc.push(s.src);
      else if (s.textContent) out.scripts += s.textContent + "\n";
    }
  } catch (e) {}
  out.scripts = out.scripts.slice(0, 100000);
  try {
    for (const m of document.querySelectorAll("meta[name],meta[property]")) {
      const k = (m.getAttribute("name") || m.getAttribute("property") || "").toLowerCase();
      const v = m.getAttribute("content");
      if (k && v != null) (out.meta[k] = out.meta[k] || []).push(v);
    }
  } catch (e) {}
  try {
    for (const c of String(document.cookie || "").split(";")) {
      const i = c.indexOf("=");
      if (i > 0) { const k = c.slice(0, i).trim().toLowerCase(); (out.cookies[k] = out.cookies[k] || []).push(c.slice(i + 1).trim()); }
    }
  } catch (e) {}
  const owns = Object.prototype.hasOwnProperty;
  for (const chain of jsChains) {
    try {
      let v = window, ok = true;
      for (const part of chain.split(".")) {
        if (v != null && (typeof v === "object" || typeof v === "function") && owns.call(v, part)) v = v[part];
        else { ok = false; break; }
      }
      if (ok && v !== undefined) out.js[chain] = typeof v === "string" || typeof v === "number" ? v : !!v;
    } catch (e) {}
  }
  for (const selector of Object.keys(domSpec)) {
    let nodes = null;
    try { nodes = document.querySelectorAll(selector); } catch (e) { continue; }
    if (!nodes || !nodes.length) continue;
    const spec = domSpec[selector];
    const arr = [];
    const limit = Math.min(nodes.length, 10); // check several matches, not just the first
    for (let i = 0; i < limit; i++) {
      const node = nodes[i];
      const o = { exists: true, attrs: {}, props: {} };
      if (spec.needText) { try { o.text = (node.textContent || "").slice(0, 2000); } catch (e) {} }
      for (const a of spec.attrs || []) { try { const av = node.getAttribute(a); if (av != null) o.attrs[a] = av; } catch (e) {} }
      for (const p of spec.props || []) { try { if (p in node) { const pv = node[p]; o.props[p] = typeof pv === "string" || typeof pv === "number" ? pv : !!pv; } } catch (e) {} }
      arr.push(o);
    }
    out.dom[selector] = arr;
  }

  // CSS: same-origin stylesheet rules + inline <style> text (cross-origin sheets throw on cssRules
  // and are skipped). Catches CSS-variable fingerprints — Tailwind (--tw-*), Radix (--radix-*),
  // shadcn (--destructive-foreground), etc. Capped to bound the message + matching cost.
  try {
    let css = "";
    const CAP = 150000;
    for (const sheet of document.styleSheets) {
      let rules = null;
      try { rules = sheet.cssRules; } catch (e) { rules = null; }
      if (!rules) continue;
      for (const rule of rules) { css += rule.cssText + "\n"; if (css.length > CAP) break; }
      if (css.length > CAP) break;
    }
    if (css.length < CAP) for (const s of document.querySelectorAll("style")) { css += (s.textContent || "") + "\n"; if (css.length > CAP) break; }
    out.css = css.slice(0, CAP);
  } catch (e) { out.css = ""; }

  // Built-in detectors for bundled SPA frameworks that the open dataset's legacy patterns miss
  // (modern Vite/React-18 builds don't set window.React or _reactRootContainer). Names match the
  // dataset so they resolve to its categories/icons/implies. Reported in out.custom.
  out.custom = [];
  try {
    const owns = Object.prototype.hasOwnProperty;
    const reactKey = (node) => {
      if (!node) return false;
      for (const k of Object.keys(node)) if (k.indexOf("__reactContainer$") === 0 || k.indexOf("__reactFiber$") === 0 || k === "_reactRootContainer") return true;
      return false;
    };
    let react = !!document.querySelector("[data-reactroot]");
    if (!react) {
      const roots = [document.getElementById("root"), document.getElementById("app"), document.body];
      for (const r of roots) { if (reactKey(r)) { react = true; break; } }
    }
    if (!react) { const els = document.querySelectorAll("body *"); for (let i = 0; i < els.length && i < 60; i++) { if (reactKey(els[i])) { react = true; break; } } }
    if (react) out.custom.push("React");
    if (owns.call(window, "__NEXT_DATA__") || document.getElementById("__next")) out.custom.push("Next.js");
    if (owns.call(window, "__NUXT__") || document.getElementById("__nuxt")) out.custom.push("Nuxt.js");
    if (owns.call(window, "__VUE__") || document.querySelector("[data-v-app]") || (document.body && document.body.__vue_app__)) out.custom.push("Vue.js");
    if (document.querySelector("[ng-version]")) out.custom.push("Angular");
    if (owns.call(window, "__remixContext")) out.custom.push("Remix");
    if (owns.call(window, "__svelte") || document.querySelector("[class*='svelte-']")) out.custom.push("Svelte");
  } catch (e) {}

  return out;
}

// Read the page's response headers with a short background fetch (activeTab grants host access, so
// the SW can read all headers). credentials omitted — server/CDN/security headers (Cloudflare, HSTS,
// server) are the same whether or not authenticated, and this avoids touching the logged-in session.
// Best-effort: returns {} on any failure.
async function fetchHeaders(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return {};
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const resp = await fetch(url, { method: "GET", credentials: "omit", redirect: "follow", signal: ctrl.signal }).finally(() => clearTimeout(timer));
    const headers = {};
    resp.headers.forEach((v, k) => { const key = k.toLowerCase(); (headers[key] = headers[key] || []).push(v); });
    return headers;
  } catch (e) {
    return {};
  }
}

async function handleTechDetect(tabId) {
  if (tabId == null) return { ok: false, error: "No tab" };
  let data;
  try { data = await getTechData(); }
  catch (e) { return { ok: false, error: "Couldn't load the technology dataset" }; }
  let signals;
  try {
    const [inj] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: techProbe,
      args: [data.plan.jsChains, data.plan.domSpec],
    });
    signals = inj && inj.result;
  } catch (e) {
    return { ok: false, error: "Can't run on this page (" + (e && e.message ? e.message : "restricted") + ")" };
  }
  if (!signals) return { ok: false, error: "No signals collected" };
  try {
    signals.headers = await fetchHeaders(signals.url); // enrich with response headers (best-effort)
    // Seed with the built-in SPA detectors (resolved against the dataset for categories/implies, and
    // so conditional techs like Radix UI — which require a UI framework — can then be satisfied).
    const seed = [];
    for (const name of signals.custom || []) {
      const tech = data.byName.get(name);
      if (tech) seed.push({ technology: tech, pattern: { confidence: 100, type: "builtin" }, version: "" });
    }
    const result = techDetect(signals, data, data.categories, seed);
    return { ok: true, technologies: result, url: signals.url };
  } catch (e) {
    return { ok: false, error: "Detection failed (" + (e && e.message ? e.message : "error") + ")" };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.cmd === "tech-detect") {
    handleTechDetect(message.tabId).then((r) => { try { sendResponse(r); } catch (e) {} });
    return true; // async
  }
  return false;
});

// ============================================================================
// Performance LAB TEST (GTmetrix/Lighthouse-style) — unlike a passive read of the already-loaded
// page, this attaches the debugger, applies a profile (Mobile = device emulation + Slow-4G network +
// 4× CPU throttle; Desktop = unthrottled), COLD-RELOADS the page (ignoreCache), waits for load, then
// reads the fresh timeline via perf.js. Shows the "started debugging" infobar while it runs.
// ============================================================================
function waitForDebuggerEvent(tabId, method, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const onEvent = (source, m) => {
      if (!done && source.tabId === tabId && m === method) { finish(true); }
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    function finish(v) { if (done) return; done = true; clearTimeout(timer); chrome.debugger.onEvent.removeListener(onEvent); resolve(v); }
    chrome.debugger.onEvent.addListener(onEvent);
  });
}
function waitForPerfResult(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const onMsg = (msg, sender) => {
      if (!done && msg && msg.cmd === "perf-result" && sender.tab && sender.tab.id === tabId) { finish(msg.data); }
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    function finish(v) { if (done) return; done = true; clearTimeout(timer); chrome.runtime.onMessage.removeListener(onMsg); resolve(v); }
    chrome.runtime.onMessage.addListener(onMsg);
  });
}

// Lighthouse "Slow 4G": 150ms RTT, 1.6 Mbit/s down, 750 Kbit/s up.
const PERF_SLOW_4G = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };

async function handlePerfTest(tabId, profile) {
  if (tabId == null) return { ok: false, error: "No tab" };
  if (simAttached.has(tabId)) return { ok: false, error: "Stop Device mode on this tab first." };
  const mobile = profile === "mobile";
  const device = getDevice("pixel-7"); // mobile emulation profile
  const cmd = (method, params) => chrome.debugger.sendCommand({ tabId }, method, params || {});
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
  } catch (e) {
    const m = String((e && e.message) || e);
    return { ok: false, error: /already attached/i.test(m) ? "Can't run — close DevTools on this tab first." : m };
  }
  try {
    await cmd("Page.enable");
    await cmd("Network.enable");
    if (mobile) {
      await cmd("Emulation.setDeviceMetricsOverride", buildMetricsOverride(device, false));
      await cmd("Emulation.setUserAgentOverride", buildUserAgentOverride(device, chromeMajor()));
      await cmd("Emulation.setTouchEmulationEnabled", buildTouchOverride(device));
      await cmd("Network.emulateNetworkConditions", PERF_SLOW_4G);
      await cmd("Emulation.setCPUThrottlingRate", { rate: 4 });
    }
    const loaded = waitForDebuggerEvent(tabId, "Page.loadEventFired", 45000);
    await cmd("Page.reload", { ignoreCache: true });
    await loaded;
    // Let LCP / late layout-shifts settle, then read the fresh timeline with perf.js.
    const resultP = waitForPerfResult(tabId, 15000); // the collector waits adaptively for a late FCP/LCP
    await new Promise((r) => setTimeout(r, 300));
    await chrome.scripting.executeScript({ target: { tabId }, files: ["perf.js"] });
    const data = await resultP;
    if (!data) return { ok: false, error: "No metrics collected (page may have blocked the reload)" };
    return { ok: true, data, profile, throttled: mobile };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    try { await cmd("Emulation.setCPUThrottlingRate", { rate: 1 }); } catch (e) {}
    try { await cmd("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); } catch (e) {}
    if (mobile) {
      try { await cmd("Emulation.clearDeviceMetricsOverride"); } catch (e) {}
      try { await cmd("Emulation.setUserAgentOverride", { userAgent: navigator.userAgent }); } catch (e) {}
      try { await cmd("Emulation.setTouchEmulationEnabled", { enabled: false }); } catch (e) {}
    }
    await chrome.debugger.detach({ tabId }).catch(() => {});
    await new Promise((r) => setTimeout(r, 200)); // let the infobar clear
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.cmd === "perf-test") {
    handlePerfTest(message.tabId, message.profile).then((r) => { try { sendResponse(r); } catch (e) {} });
    return true; // async
  }
  return false;
});

// ============================================================================
// Performance OVERLAY run — the richer, on-page sibling of the lab test above. Driven by
// perf-overlay.js (a Shadow-DOM overlay). It applies the chosen CPU/network/device profile, COLD-
// RELOADS, and while the page loads it records a screencast (→ filmstrip) and Network events
// (→ request waterfall) in addition to the Core Web Vitals (perf.js). Because the cold reload destroys
// the overlay's own DOM, the result is stored in storage and perf-overlay.js is re-injected afterwards
// so the overlay re-appears already showing the run.
// ============================================================================
// Resolve when the MAIN frame commits a new document (reload done), or after a timeout.
function waitForMainFrameNavigated(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const onEvt = (source, method, params) => {
      if (done || !source || source.tabId !== tabId) return;
      if (method === "Page.frameNavigated" && params && params.frame && !params.frame.parentId) finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    function finish() { if (done) return; done = true; clearTimeout(timer); chrome.debugger.onEvent.removeListener(onEvt); resolve(); }
    chrome.debugger.onEvent.addListener(onEvt);
  });
}
// Resolve on the first Page.lifecycleEvent whose name is in `names` (e.g. the new page's first paint),
// or after a timeout. Requires Page.setLifecycleEventsEnabled.
function waitForLifecycle(tabId, names, timeoutMs) {
  const want = new Set(names);
  return new Promise((resolve) => {
    let done = false;
    const onEvt = (source, method, params) => {
      if (done || !source || source.tabId !== tabId) return;
      if (method === "Page.lifecycleEvent" && params && want.has(params.name)) finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    function finish() { if (done) return; done = true; clearTimeout(timer); chrome.debugger.onEvent.removeListener(onEvt); resolve(); }
    chrome.debugger.onEvent.addListener(onEvt);
  });
}

async function handlePerfOverlayRun(tabId, rawProfile) {
  if (tabId == null) return { ok: false, error: "No tab" };
  if (simAttached.has(tabId)) return { ok: false, error: "Stop Device mode on this tab first." };
  if (perfMonitors.has(tabId)) await stopMonitor(tabId); // free the single debugger client for the run
  const prof = resolvePerfProfile(rawProfile);
  const cmd = (method, params) => chrome.debugger.sendCommand({ tabId }, method, params || {});

  const frames = []; // { data(base64), ts(epoch sec) }
  const reqs = new Map(); // requestId -> record
  let t0wall = null; // navigation start, epoch seconds (from the main Document request)
  let monoToWall = null; // Network.MonotonicTime -> epoch-seconds offset (constant per session)

  const onEvent = (source, method, params) => {
    if (!source || source.tabId !== tabId || !params) return;
    if (method === "Page.screencastFrame") {
      const ts = params.metadata ? params.metadata.timestamp : null;
      if (frames.length < 1500) frames.push({ data: params.data, ts }); // bound memory on very long loads
      cmd("Page.screencastFrameAck", { sessionId: params.sessionId }).catch(() => {});
      return;
    }
    if (method === "Network.requestWillBeSent") {
      if (monoToWall == null && params.wallTime != null && params.timestamp != null) monoToWall = params.wallTime - params.timestamp;
      if (t0wall == null && params.type === "Document" && params.wallTime != null) t0wall = params.wallTime;
      const req = params.request || {};
      const init = params.initiator || {};
      let initiatorUrl = init.url || "";
      if (!initiatorUrl && init.stack && init.stack.callFrames && init.stack.callFrames[0]) initiatorUrl = init.stack.callFrames[0].url || "";
      reqs.set(params.requestId, {
        url: req.url || "",
        type: String(params.type || "other").toLowerCase(),
        priority: req.initialPriority || "",
        initiatorUrl,
        wallTime: params.wallTime,
        endMono: null,
        status: 0,
        size: 0,
        protocol: "",
        mime: "",
        timing: null,
        headers: {},
        fromCache: false,
      });
      return;
    }
    if (method === "Network.responseReceived") {
      const r = reqs.get(params.requestId);
      if (!r) return;
      const resp = params.response || {};
      if (resp.status) r.status = resp.status;
      if (params.type) r.type = String(params.type).toLowerCase();
      r.protocol = resp.protocol || r.protocol;
      r.mime = resp.mimeType || r.mime;
      r.timing = resp.timing || r.timing;
      r.fromCache = !!resp.fromDiskCache || !!resp.fromServiceWorker;
      // Keep only the few response headers the insights read (lower-cased keys).
      const h = resp.headers || {};
      const keep = {};
      for (const k in h) {
        const lk = k.toLowerCase();
        if (lk === "cache-control" || lk === "expires" || lk === "age" || lk === "content-encoding" || lk === "content-type" || lk === "content-length") keep[lk] = h[k];
      }
      r.headers = keep;
      return;
    }
    if (method === "Network.loadingFinished") {
      const r = reqs.get(params.requestId);
      if (!r) return;
      r.endMono = params.timestamp;
      if (params.encodedDataLength) r.size = params.encodedDataLength;
      return;
    }
    if (method === "Network.loadingFailed") {
      const r = reqs.get(params.requestId);
      if (!r) return;
      r.endMono = params.timestamp;
      r.failed = true;
    }
  };

  try {
    await chrome.debugger.attach({ tabId }, "1.3");
  } catch (e) {
    const m = String((e && e.message) || e);
    return { ok: false, error: /already attached/i.test(m) ? "Can't run — close DevTools on this tab first." : m };
  }

  try {
    chrome.debugger.onEvent.addListener(onEvent);
    await cmd("Page.enable");
    await cmd("Network.enable");
    try { await cmd("Page.setLifecycleEventsEnabled", { enabled: true }); } catch (e) {}
    const device = getDevice("pixel-7");
    if (prof.mobile && device) {
      await cmd("Emulation.setDeviceMetricsOverride", buildMetricsOverride(device, false));
      await cmd("Emulation.setUserAgentOverride", buildUserAgentOverride(device, chromeMajor()));
      await cmd("Emulation.setTouchEmulationEnabled", buildTouchOverride(device));
    }
    await cmd("Network.emulateNetworkConditions", prof.net);
    await cmd("Emulation.setCPUThrottlingRate", { rate: prof.cpuRate });

    // Reload FIRST; start the screencast only once the NEW page has committed AND taken its first paint.
    // Chrome's paint-holding keeps the OLD page (including YoshTool's own overlay) on screen through the
    // reload transition — capturing from first paint drops those stale frames so the filmstrip is the
    // genuine fresh load, not the pre-reload page (and never shows the overlay).
    const loaded = waitForDebuggerEvent(tabId, "Page.loadEventFired", 45000);
    await cmd("Page.reload", { ignoreCache: true });
    await waitForMainFrameNavigated(tabId, 12000);
    await waitForLifecycle(tabId, ["firstPaint", "firstContentfulPaint"], 44000);
    await cmd("Page.startScreencast", { format: "jpeg", quality: 62, maxWidth: 640, maxHeight: 1200, everyNthFrame: 1 });
    await loaded;

    const resultP = waitForPerfResult(tabId, 15000);
    await new Promise((r) => setTimeout(r, 400));
    await chrome.scripting.executeScript({ target: { tabId }, files: ["perf.js"] });
    const vitals = await resultP;
    await new Promise((r) => setTimeout(r, 300)); // let a few late frames land
    try { await cmd("Page.stopScreencast"); } catch (e) {}

    if (!vitals) return { ok: false, error: "No metrics collected (page may have blocked the reload)" };

    // Anchor the timeline. Prefer the main Document request's wallTime; fall back to the earliest
    // request, then the first frame.
    if (t0wall == null) {
      let min = null;
      for (const r of reqs.values()) if (r.wallTime != null && (min == null || r.wallTime < min)) min = r.wallTime;
      if (min == null && frames.length && frames[0].ts != null) min = frames[0].ts;
      t0wall = min;
    }

    const relFrames =
      t0wall == null
        ? []
        : frames
            .filter((f) => f.ts != null)
            .map((f) => ({ data: "data:image/jpeg;base64," + f.data, rel: (f.ts - t0wall) * 1000 }));
    const filmstrip = pickFilmstrip(relFrames, 12, vitals.lcp);

    const enriched = [];
    for (const r of reqs.values()) {
      if (!r.url || /^data:/i.test(r.url)) continue;
      const start = t0wall != null && r.wallTime != null ? (r.wallTime - t0wall) * 1000 : 0;
      let end = start;
      if (r.endMono != null && monoToWall != null && t0wall != null) end = (r.endMono + monoToWall - t0wall) * 1000;
      const durFromRequestTime =
        r.timing && r.timing.requestTime != null && r.endMono != null ? (r.endMono - r.timing.requestTime) * 1000 : end - start;
      enriched.push({
        url: r.url,
        type: r.type,
        priority: r.priority || "",
        protocol: r.protocol || "",
        status: r.status || 0,
        mime: r.mime || "",
        transfer: r.size || 0,
        start,
        end,
        durFromRequestTime,
        timing: r.timing || null,
        headers: r.headers || {},
        initiatorUrl: r.initiatorUrl || "",
        fromCache: !!r.fromCache,
        renderBlocking: false,
      });
    }
    const rbSet = new Set(vitals.renderBlocking || []);
    for (const e of enriched) if (rbSet.has(e.url)) e.renderBlocking = true;

    const waterfall = buildWaterfall(enriched, { limit: 30 });
    let pageHost = "";
    try { pageHost = new URL(vitals.url).hostname; } catch (e) {}
    const insights = computeInsights({
      vitals,
      reqs: enriched,
      renderBlockingUrls: vitals.renderBlocking || [],
      lcpInfo: vitals.lcpInfo || null,
      domStats: vitals.domStats || null,
      pageHost,
    });

    return { ok: true, vitals, filmstrip, waterfall, insights, profile: { cpu: prof.cpuKey, net: prof.netKey, device: prof.deviceKey } };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    chrome.debugger.onEvent.removeListener(onEvent);
    try { await cmd("Page.stopScreencast"); } catch (e) {}
    try { await cmd("Emulation.setCPUThrottlingRate", { rate: 1 }); } catch (e) {}
    try { await cmd("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); } catch (e) {}
    if (prof.mobile) {
      try { await cmd("Emulation.clearDeviceMetricsOverride"); } catch (e) {}
      try { await cmd("Emulation.setUserAgentOverride", { userAgent: navigator.userAgent }); } catch (e) {}
      try { await cmd("Emulation.setTouchEmulationEnabled", { enabled: false }); } catch (e) {}
    }
    await chrome.debugger.detach({ tabId }).catch(() => {});
    await new Promise((r) => setTimeout(r, 200)); // let the infobar clear
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.cmd !== "perf-overlay-run") return false;
  const tabId = sender && sender.tab && sender.tab.id != null ? sender.tab.id : message.tabId;
  handlePerfOverlayRun(tabId, message.profile).then(async (r) => {
    try { await chrome.storage.local.set({ perfOverlayResult: Object.assign({}, r, { at: Date.now() }) }); } catch (e) {}
    // The cold reload destroyed the overlay — re-inject it so it re-appears already showing the run.
    try { if (tabId != null) await chrome.scripting.executeScript({ target: { tabId }, files: ["perf-overlay.js"] }); } catch (e) {}
    try { sendResponse(r); } catch (e) {}
  });
  return true; // async
});

// ============================================================================
// Live Performance MONITOR — attaches the debugger and polls Performance.getMetrics ~1×/s, pushing
// each sample to the overlay (perf-overlay.js renders sparklines). Independent of a Record & reload;
// the yellow debugger bar stays while monitoring. One debugger client per tab, so this can't run
// alongside Device mode (guarded) or a perf run on the same tab (the run stops it first).
// ============================================================================
const perfMonitors = new Map(); // tabId -> { timer }

async function stopMonitor(tabId) {
  const m = perfMonitors.get(tabId);
  if (!m) return;
  perfMonitors.delete(tabId);
  if (m.timer) clearInterval(m.timer);
  try { await chrome.debugger.sendCommand({ tabId }, "Performance.disable"); } catch (e) {}
  try { await chrome.debugger.detach({ tabId }); } catch (e) {}
}

async function startMonitor(tabId) {
  if (tabId == null) return { ok: false, error: "No tab" };
  if (perfMonitors.has(tabId)) return { ok: true };
  if (simAttached.has(tabId)) return { ok: false, error: "Stop Device mode on this tab first." };
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
  } catch (e) {
    const msg = String((e && e.message) || e);
    return { ok: false, error: /already attached/i.test(msg) ? "Can't monitor — close DevTools on this tab first." : msg };
  }
  try {
    await chrome.debugger.sendCommand({ tabId }, "Performance.enable");
  } catch (e) {
    await chrome.debugger.detach({ tabId }).catch(() => {});
    return { ok: false, error: String((e && e.message) || e) };
  }
  const tick = async () => {
    const mon = perfMonitors.get(tabId);
    if (!mon) return;
    let res;
    try {
      res = await chrome.debugger.sendCommand({ tabId }, "Performance.getMetrics");
    } catch (e) {
      stopMonitor(tabId); // tab closed / debugger gone
      return;
    }
    const metrics = {};
    for (const x of (res && res.metrics) || []) metrics[x.name] = x.value;
    const now = Date.now();
    const derived = monitorDerive(mon.prev, metrics, mon.prevT ? now - mon.prevT : 1000);
    mon.prev = metrics;
    mon.prevT = now;
    try { await chrome.tabs.sendMessage(tabId, { cmd: "perf-monitor-tick", derived, t: now }); } catch (e) {}
  };
  const timer = setInterval(tick, 1000);
  perfMonitors.set(tabId, { timer, prev: null, prevT: 0 });
  tick(); // first sample immediately
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender && sender.tab && sender.tab.id != null ? sender.tab.id : message && message.tabId;
  if (message?.cmd === "perf-monitor-start") {
    startMonitor(tabId).then((r) => { try { sendResponse(r); } catch (e) {} });
    return true;
  }
  if (message?.cmd === "perf-monitor-stop") {
    stopMonitor(tabId).then(() => { try { sendResponse({ ok: true }); } catch (e) {} });
    return true;
  }
  return false;
});

// Clean up a tab's monitor if it closes or its debugger detaches (e.g. the user clicks the infobar's
// Cancel). The existing device-mode onDetach/onRemoved listeners handle their own state separately.
chrome.tabs.onRemoved.addListener((tabId) => { if (perfMonitors.has(tabId)) stopMonitor(tabId); });
chrome.debugger.onDetach.addListener((source) => {
  const tabId = source && source.tabId;
  if (tabId != null && perfMonitors.has(tabId)) { const m = perfMonitors.get(tabId); perfMonitors.delete(tabId); if (m.timer) clearInterval(m.timer); }
});

// ============================================================================
// Domain checker — free, keyless core (RDAP registrar/age, DNS-over-HTTPS records, HTTP security
// headers) + a popularity rank (Tranco), and an OPTIONAL authority score (Open PageRank, user key).
// No new permission: third-party APIs are reached via their CORS (best-effort — a source that blocks
// us just comes back null), and the site's own security headers via the activeTab fetch. DA/PA are
// Moz-proprietary/paid and are not included.
// ============================================================================
async function fetchJson(url, opts) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, Object.assign({ signal: ctrl.signal, credentials: "omit" }, opts || {}));
    if (!r.ok) return null;
    return await r.json();
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function handleDomainCheck(url) {
  let host;
  try { host = new URL(url).hostname; } catch (e) { return { ok: false, error: "No page URL" }; }
  if (!host || !host.includes(".") || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return { ok: false, error: "Not a domain page" };
  const base = host.replace(/^www\./, "");
  const doh = (type) => fetchJson(`https://dns.google/resolve?name=${encodeURIComponent(host)}&type=${type}`);
  const [rdapJson, aJson, mxJson, nsJson, headers, trancoJson] = await Promise.all([
    fetchJson(`https://rdap.org/domain/${encodeURIComponent(base)}`),
    doh("A"), doh("MX"), doh("NS"),
    fetchHeaders(url),
    fetchJson(`https://tranco-list.eu/api/ranks/domain/${encodeURIComponent(base)}`),
  ]);
  let opr = null;
  try {
    const { openPageRankKey } = await chrome.storage.local.get("openPageRankKey");
    if (openPageRankKey) {
      const oprJson = await fetchJson(
        `https://openpagerank.com/api/v1.0/getPageRank?domains%5B%5D=${encodeURIComponent(base)}`,
        { headers: { "API-OPR": openPageRankKey } },
      );
      opr = parseOpenPageRank(oprJson);
    }
  } catch (e) {}
  return {
    ok: true,
    host,
    base,
    rdap: parseRdap(rdapJson),
    dns: { A: parseDohAnswers(aJson), MX: parseDohAnswers(mxJson), NS: parseDohAnswers(nsJson) },
    security: summarizeSecurityHeaders(headers),
    tranco: parseTranco(trancoJson),
    opr,
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.cmd === "domain-check") {
    handleDomainCheck(message.url).then((r) => { try { sendResponse(r); } catch (e) {} });
    return true; // async
  }
  return false;
});

// ---- Ping (latency) — runs in the service worker so it keeps going after the popup closes or the
// user switches tabs. Honest limit is unchanged: no ICMP / no raw sockets in MV3, so each sample is
// an HTTPS round-trip (timed no-cors fetch). The popup is just a view — it sends ping-start/ping-stop
// and renders the buffer we keep in chrome.storage.session.
//
// State lives in chrome.storage.session (in-memory, survives the SW being suspended, but cleared on a
// full browser restart so there's no zombie pinger). A 30s alarm + resume-on-wake restart the loop if
// the SW was suspended while the popup was closed. No host permission; adds only "alarms".
const PING_CAP = 60;
const PING_INTERVAL_MS = 1000;
const PING_ALARM = "yoshtool-ping-keepalive";
let pingTimer = 0;
let pingUrl = null;
let pingBuf = [];
let pingActive = false;

// Optional: mirror the live ping onto the toolbar icon badge. While a ping is running AND this toggle
// is on, the ping "owns" the badge (the per-tab blocked-count badge is suppressed); when it stops, the
// blocked count is restored. The ping engine targets one host globally, so the badge is global.
let pingBadgeOn = false;
function pingOwnsBadge() { return pingBadgeOn && pingActive; }
async function applyPingBadge() {
  try {
    if (pingOwnsBadge()) {
      const rtt = pingBuf.length ? pingBuf[pingBuf.length - 1] : null;
      const text = pingBadgeText(rtt);
      const fg = pingBadgeColor(rtt); // latency signal on the TEXT; neutral-dark background
      await chrome.action.setBadgeBackgroundColor({ color: PING_BADGE_BG });
      try { await chrome.action.setBadgeTextColor({ color: fg }); } catch (e) {}
      await chrome.action.setBadgeText({ text });
      // Also set the active tab so a prior per-tab blocked-count override doesn't mask the ping.
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tab && tab.id != null) {
        await chrome.action.setBadgeBackgroundColor({ color: PING_BADGE_BG, tabId: tab.id });
        try { await chrome.action.setBadgeTextColor({ color: fg, tabId: tab.id }); } catch (e) {}
        await chrome.action.setBadgeText({ tabId: tab.id, text });
      }
    } else {
      // Ping no longer owns the badge → clear the ping text, reset the text colour (so the blocked-count
      // badge isn't left tinted), and restore the active tab's count.
      try { await chrome.action.setBadgeTextColor({ color: "#ffffff" }); } catch (e) {}
      await chrome.action.setBadgeText({ text: "" });
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tab && tab.id != null) {
        try { await chrome.action.setBadgeTextColor({ color: "#ffffff", tabId: tab.id }); } catch (e) {}
        await chrome.action.setBadgeText({ tabId: tab.id, text: "" });
        renderBadge(tab.id);
      }
    }
  } catch (e) {}
}
chrome.storage.local.get("pingBadge").then((r) => { pingBadgeOn = !!(r && r.pingBadge === true); applyPingBadge(); }).catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.pingBadge) { pingBadgeOn = changes.pingBadge.newValue === true; applyPingBadge(); }
});
chrome.tabs.onActivated.addListener(() => { if (pingOwnsBadge()) applyPingBadge(); });

// Shared ping target/mode (storage.local), used by the one-off `ping-probe` the rail/overview call in
// "fixed" mode so they never self-ping the current page. Default: neutral host, fixed mode.
let pingCfgTarget = DEFAULT_PING_TARGET;
let pingCfgMode = "fixed";
chrome.storage.local.get([PING_TARGET_KEY, PING_MODE_KEY]).then((r) => {
  if (r && typeof r[PING_TARGET_KEY] === "string" && r[PING_TARGET_KEY].trim()) pingCfgTarget = r[PING_TARGET_KEY].trim();
  pingCfgMode = normalizePingMode(r && r[PING_MODE_KEY]);
}).catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[PING_TARGET_KEY]) {
    const v = changes[PING_TARGET_KEY].newValue;
    pingCfgTarget = typeof v === "string" && v.trim() ? v.trim() : DEFAULT_PING_TARGET;
  }
  if (changes[PING_MODE_KEY]) pingCfgMode = normalizePingMode(changes[PING_MODE_KEY].newValue);
});

function pingOnce(url) {
  return new Promise((resolve) => {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 5000);
    const t0 = performance.now();
    fetch(url + (url.includes("?") ? "&" : "?") + "_yp=" + Date.now(), { mode: "no-cors", cache: "no-store", signal: ctrl.signal })
      .then(() => resolve(performance.now() - t0))
      .catch(() => resolve(null))
      .finally(() => clearTimeout(to));
  });
}

function persistPing() {
  try { chrome.storage.session.set({ pingActive, pingUrl, pingBuf }); } catch (e) {}
}

function stopPingLoop() {
  if (pingTimer) { clearInterval(pingTimer); pingTimer = 0; }
}

function runPingLoop() {
  if (pingTimer) return;
  pingTimer = setInterval(async () => {
    if (!pingActive || !pingUrl) { stopPingLoop(); return; }
    const rtt = await pingOnce(pingUrl);
    if (!pingActive) return; // may have been stopped mid-fetch
    pingBuf.push(rtt);
    if (pingBuf.length > PING_CAP) pingBuf.shift();
    persistPing();
    applyPingBadge();
    pushPingToActiveTab(rtt); // let the active tab's rail chip/overview update at this exact instant
  }, PING_INTERVAL_MS);
}

// Push the just-measured sample to the active tab's rail content script, so its chip + hover overview
// update the moment the sample lands (same instant the popup gets it via storage.onChanged) — no poll
// lag. Only the active tab (where a hover overview could be visible); missing listeners are ignored.
async function pushPingToActiveTab(rtt) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab && tab.id != null) chrome.tabs.sendMessage(tab.id, { cmd: "rail-ping-tick", rtt, url: pingUrl }).catch(() => {});
  } catch (e) {}
}

async function startPing(url) {
  stopPingLoop();
  pingUrl = url;
  pingActive = true;
  pingBuf = [];
  persistPing();
  try { chrome.alarms.create(PING_ALARM, { periodInMinutes: 0.5 }); } catch (e) {}
  await pingOnce(url); // warm-up (establish the connection), discarded
  if (pingActive) runPingLoop();
}

function stopPing() {
  pingActive = false;
  stopPingLoop();
  pingUrl = null;
  try { chrome.alarms.clear(PING_ALARM); } catch (e) {}
  persistPing();
  applyPingBadge(); // ping no longer owns the badge → clear it and restore the blocked count
}

// Pick a running ping back up after the SW was suspended/restarted within the same browser session.
async function resumePingIfActive() {
  if (pingActive && pingTimer) return; // already running in this SW instance
  let st;
  try { st = await chrome.storage.session.get(["pingActive", "pingUrl", "pingBuf"]); } catch (e) { return; }
  if (st && st.pingActive && st.pingUrl) {
    pingActive = true;
    pingUrl = st.pingUrl;
    pingBuf = Array.isArray(st.pingBuf) ? st.pingBuf : [];
    try { chrome.alarms.create(PING_ALARM, { periodInMinutes: 0.5 }); } catch (e) {}
    runPingLoop();
  } else {
    try { chrome.alarms.clear(PING_ALARM); } catch (e) {} // tidy up a stale alarm (e.g. after restart)
  }
}

chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === PING_ALARM) resumePingIfActive();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.cmd === "ping-start") {
    startPing(message.url);
    try { sendResponse({ ok: true }); } catch (e) {}
    return false;
  }
  if (message?.cmd === "ping-stop") {
    stopPing();
    try { sendResponse({ ok: true }); } catch (e) {}
    return false;
  }
  if (message?.cmd === "ping-state") {
    try { sendResponse({ active: pingActive, url: pingUrl, buf: pingBuf }); } catch (e) {}
    return false;
  }
  if (message?.cmd === "ping-probe") {
    // One-off probe of the shared FIXED target (default 8.8.8.8), run in the SW (no page CSP, and the
    // traffic goes to the neutral host, not the current page). Used by the rail chip / overview in
    // "fixed" mode so enabling the live chip doesn't hit a traffic-sensitive page.
    const url = resolvePingUrl("fixed", pingCfgTarget);
    if (!url) { try { sendResponse({ rtt: null }); } catch (e) {} return false; }
    pingOnce(url).then((rtt) => { try { sendResponse({ rtt, url }); } catch (e) {} });
    return true; // async
  }
  return false;
});

// Whenever this SW is (re)started by any event, resume a ping that was running before it slept.
resumePingIfActive();
