// rail.js
// A floating, collapsible action rail — like an Android edge sidebar — that puts the on-page YoshTool
// tools one click away without opening the popup or the right-click menu. All UI lives in a Shadow DOM
// (fully isolated from page CSS), pinned to the left/right edge; it collapses to a small handle, can be
// dragged up/down and flipped to the other edge, and can be hidden per-site. Registered dynamically on
// all sites (document_idle) only while the "Floating rail" toggle is on and the all-sites permission is
// granted (see background.syncRail). Each action is run by the service worker (which injects the right
// content script); the rail only sends { cmd:"rail-run", action }.
(() => {
  if (window.__yoshtoolRail) return;
  window.__yoshtoolRail = true;

  // Don't run inside frames (top frame only) or on non-http(s) pages.
  try { if (window.top !== window.self) return; } catch (e) { return; }
  if (!/^https?:$/.test(location.protocol)) return;

  const Z = 2147483600;
  const host = (() => { try { return location.hostname || ""; } catch (e) { return ""; } })();
  const contextAlive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };

  // ---- state (persisted in chrome.storage.local) ----
  let st = { railOpen: false, railSide: "right", railTop: 0.5, railDisabledHosts: [], railPing: false, pingMode: "fixed" };
  let mounted = false;
  let hostEl = null, root = null, wrap = null, panel = null, handleEl = null;
  let chipEl = null, pvalEl = null, pdotEl = null, pingTimer = 0, lastRtt = null, lastProbeUrl = null;
  let ovEl = null, ovBtnEl = null, ovOpen = false, ovLiveTimer = 0, lcpObs = null, clsObs = null, lcpMs = null, clsVal = 0;
  let railTickListener = null; // background push of each ping sample (instant chip/overview sync)
  let dragging = false, moved = false, dragDX = 0, dragStartY = 0, dragStartClientY = 0;

  const svg = (p) =>
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="pointer-events:none">${p}</svg>`;

  // On-page actions — each maps to a background "rail-run" action (reusing the same content scripts the
  // context menu / shortcuts inject). Toggling scripts (dark/unlock/font/edit) flip off on a second run.
  const ACTIONS = [
    { local: "overview", title: "Overview (blocked, speed, protections)", icon: svg('<path d="M3 3v18h18"></path><path d="M7 14l3-4 3 3 5-6"></path>') },
    { key: "screenshot-area", title: "Screenshot area", hide: true, icon: svg('<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"></path><circle cx="12" cy="13" r="3.5"></circle>') },
    { key: "translate", title: "Translate selection", icon: svg('<path d="M5 8l6 6"></path><path d="M4 14l6-6 2-3"></path><path d="M2 5h12"></path><path d="M22 22l-5-10-5 10"></path><path d="M14 18h6"></path>') },
    { key: "fill", title: "Fill form with dummy data", icon: svg('<rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="M7 9h4M7 13h7"></path>') },
    { key: "font", title: "Inspect fonts (hover)", icon: svg('<polyline points="4 7 4 4 20 4 20 7"></polyline><line x1="9" y1="20" x2="15" y2="20"></line><line x1="12" y1="4" x2="12" y2="20"></line>') },
    { key: "dark", title: "Toggle dark mode", icon: svg('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"></path>') },
    { key: "unlock", title: "Unlock copy & selection", icon: svg('<rect x="3" y="11" width="18" height="11" rx="2"></rect><path d="M7 11V7a5 5 0 0 1 9.9-1"></path>') },
    { key: "edit", title: "Inspect & edit an element", icon: svg('<path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path>') },
  ];
  const ICON_FLIP = svg('<path d="m8 6-6 6 6 6"></path><path d="m16 6 6 6-6 6"></path><path d="M3 12h18"></path>');
  const ICON_CLOSE = svg('<path d="M18 6 6 18M6 6l12 12"></path>');

  const CSS = `
    :host { all: initial; }
    .wrap { position: fixed; z-index: 2; display: flex; flex-direction: column; align-items: stretch;
      gap: 5px; pointer-events: auto; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased; }
    .wrap.left { align-items: flex-start; }
    .wrap.right { align-items: flex-end; }
    /* Collapsed: a slim, translucent tab that barely blocks the page. Hover / open -> solid tosca. */
    .handle { display: flex; align-items: center; justify-content: center; width: 10px; height: 44px;
      background: rgba(21,124,105,.30); color: #fff; border: 0; cursor: grab; padding: 0;
      box-shadow: 0 2px 10px rgba(0,0,0,.16);
      transition: background .15s ease, width .15s ease, box-shadow .15s ease;
      touch-action: none; user-select: none; }
    .wrap.right .handle { border-radius: 9px 0 0 9px; }
    .wrap.left .handle { border-radius: 0 9px 9px 0; }
    .handle:hover, .wrap.open .handle { background: #157c69; width: 16px; box-shadow: 0 4px 14px rgba(0,0,0,.34); }
    .handle:active { cursor: grabbing; }
    .dots { display: flex; flex-direction: column; gap: 3px; pointer-events: none; }
    .dots i { width: 3px; height: 3px; border-radius: 50%; background: currentColor; opacity: .55; }
    .handle:hover .dots i, .wrap.open .dots i { opacity: .95; }
    .panel { display: flex; flex-direction: column; gap: 2px; background: #1f2328;
      border: 1px solid rgba(255,255,255,.14); border-radius: 13px; padding: 5px;
      box-shadow: 0 10px 30px rgba(0,0,0,.5); }
    .btn { width: 36px; height: 34px; display: flex; align-items: center; justify-content: center; border: 0;
      background: transparent; color: #e7e9ec; border-radius: 9px; cursor: pointer; padding: 0; }
    .btn:hover { background: rgba(255,255,255,.13); }
    .sep { height: 1px; background: rgba(255,255,255,.1); margin: 3px 4px; }
    .foot { display: flex; flex-direction: column; gap: 2px; }
    .foot .btn { height: 26px; color: #9aa1ab; }
    .foot .btn:hover { color: #e7e9ec; }
    .foot .btn svg { width: 14px; height: 14px; }
    /* live ping chip (current site round-trip) */
    .chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 8px;
      background: rgba(31,35,40,.82); color: #e7e9ec; cursor: pointer;
      font: 600 10.5px/1 ui-monospace, Menlo, Consolas, monospace; white-space: nowrap;
      box-shadow: 0 2px 10px rgba(0,0,0,.25); }
    .chip .pdot { width: 6px; height: 6px; border-radius: 50%; background: #9aa1ab; flex: none; }
    /* hover overview card ("page at a glance") */
    .ov { position: fixed; z-index: 3; width: 210px; background: #1f2328; color: #e7e9ec;
      border: 1px solid rgba(255,255,255,.14); border-radius: 12px; padding: 10px 11px;
      box-shadow: 0 14px 38px rgba(0,0,0,.52); font: 11.5px/1.35 system-ui, -apple-system, sans-serif;
      pointer-events: auto; max-height: calc(100vh - 16px); overflow-y: auto; }
    .ov .ovclose { position: absolute; top: 7px; right: 7px; width: 18px; height: 18px; padding: 0;
      border: 0; border-radius: 5px; background: rgba(255,255,255,.06); color: #9aa1ab; cursor: pointer;
      font: 11px/1 system-ui, sans-serif; display: flex; align-items: center; justify-content: center; }
    .ov .ovclose:hover { background: rgba(255,255,255,.14); color: #e7e9ec; }
    .ov h5 { margin: 0 0 5px; font-size: 9.5px; letter-spacing: .06em; text-transform: uppercase; color: #8b93a0; font-weight: 700; }
    .ov .sec { margin-bottom: 9px; }
    .ov .sec:last-child { margin-bottom: 0; }
    .ov .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 10px; }
    .ov .r { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
    .ov .k { color: #9aa1ab; }
    .ov .v { font-weight: 700; font-family: ui-monospace, Menlo, Consolas, monospace; white-space: nowrap; }
    .ov .one { font-weight: 700; }
    .ov .hero .bignum { font: 800 22px/1 ui-monospace, Menlo, Consolas, monospace; color: #f3f4f6; margin: 1px 0 6px; }
    .ov .tot { display: flex; justify-content: space-between; gap: 8px; margin-top: 6px; padding-top: 6px;
      border-top: 1px solid rgba(255,255,255,.1); font: 700 10px ui-monospace, Menlo, Consolas, monospace; color: #c3c8d0; }
    .ov .prot { display: flex; flex-wrap: wrap; gap: 4px; }
    .ov .pchip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: 6px;
      font: 600 9.5px/1 system-ui, -apple-system, sans-serif; background: rgba(255,255,255,.06); color: #8b93a0; }
    .ov .pchip i { width: 5px; height: 5px; border-radius: 50%; background: #6b7280; flex: none; }
    .ov .pchip.on { color: #d7f5df; background: rgba(74,222,128,.14); }
    .ov .pchip.on i { background: #4ade80; }
    .ov .hint { margin-top: 7px; font-size: 9px; color: #6b7280; text-align: center; }
    .btn.on { background: rgba(74,222,128,.18); color: #d7f5df; }
    .hidden { display: none !important; }
  `;

  function isDisabledHere() {
    return Array.isArray(st.railDisabledHosts) && host && st.railDisabledHosts.includes(host);
  }

  function run(action) {
    if (!contextAlive()) return;
    try { chrome.runtime.sendMessage({ cmd: "rail-run", action }); } catch (e) {}
  }

  // For a screenshot the rail must not be in the shot: hide the whole host, restore when the window
  // regains focus (after the capture) or after a fallback timeout.
  function hideForCapture() {
    if (!hostEl) return;
    hostEl.style.visibility = "hidden";
    const restore = () => { if (hostEl) hostEl.style.visibility = ""; window.removeEventListener("focus", restore); clearTimeout(t); };
    const t = setTimeout(restore, 12000);
    window.addEventListener("focus", restore);
  }

  // ---- live ping chip (same-origin round-trip to the current site) ----
  function pingOnce() {
    return new Promise((resolve) => {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 4000);
      const t0 = performance.now();
      fetch(location.origin + "/?__yoshping=" + Date.now(), { method: "HEAD", cache: "no-store", signal: ctrl.signal })
        .then(() => resolve(performance.now() - t0))
        .catch(() => resolve(null))
        .finally(() => clearTimeout(to));
    });
  }
  // Fixed-mode probe: ask the background to ping the shared neutral target (default 8.8.8.8) and
  // return its RTT. This keeps traffic OFF the current page (important for your own Cloudflare
  // Pages/Workers) — the page is only pinged in "page" mode (pingOnce below).
  function probeFixed() {
    return new Promise((resolve) => {
      if (!contextAlive()) { resolve(null); return; }
      try {
        chrome.runtime.sendMessage({ cmd: "ping-probe" }, (r) => {
          void chrome.runtime.lastError;
          if (r && r.url) lastProbeUrl = r.url;
          resolve(r && typeof r.rtt === "number" ? r.rtt : null);
        });
      } catch (e) { resolve(null); }
    });
  }
  // Ping per the shared mode: "page" self-pings this origin; "fixed" probes the neutral target.
  function selfOrProbe() {
    return st.pingMode === "page" ? pingOnce() : probeFixed();
  }
  function paintChip(rtt) {
    lastRtt = rtt;
    if (!pvalEl || !pdotEl) return;
    if (rtt == null) { pvalEl.textContent = "—"; pdotEl.style.background = "#9aa1ab"; return; }
    const ms = Math.round(rtt);
    pvalEl.textContent = ms + "ms";
    pdotEl.style.background = ms < 100 ? "#4ade80" : ms < 300 ? "#fbbf24" : "#f87171";
  }
  function queryPingState() {
    return new Promise((resolve) => {
      if (!contextAlive()) { resolve(null); return; }
      try { chrome.runtime.sendMessage({ cmd: "ping-state" }, (r) => { void chrome.runtime.lastError; resolve(r || null); }); }
      catch (e) { resolve(null); }
    });
  }
  // Option B: when the Ping (latency) tool is running, the chip (and overview) show THAT host's RTT
  // instead of this site's — so both stay consistent with the tool. Self-rescheduling cadence: every
  // 1s while the tool runs (cheap buffer read → mirrors the tool/badge/popup live, no lag), every 3s
  // otherwise (a real self-ping to the current origin — no need to poll faster when idle).
  let pingRunning = false;
  function lastOf(buf) {
    for (let i = buf.length - 1; i >= 0; i--) { if (typeof buf[i] === "number") return buf[i]; }
    return null;
  }
  async function pingTick() {
    let delay = 3000;
    const st = await queryPingState();
    if (st && st.active && st.url && Array.isArray(st.buf)) {
      paintChip(lastOf(st.buf));
      delay = 1000;
    } else {
      paintChip(await selfOrProbe());
      delay = 3000;
    }
    if (pingRunning) pingTimer = setTimeout(pingTick, delay);
  }
  function startPingLoop() {
    if (pingRunning || !chipEl) return;
    pingRunning = true;
    chipEl.classList.remove("hidden");
    pvalEl.textContent = "…"; pdotEl.style.background = "#9aa1ab";
    startVitalsObservers();
    pingTick(); // schedules the next tick itself
    place();
  }
  function stopPingLoop() {
    pingRunning = false;
    if (pingTimer) { clearTimeout(pingTimer); pingTimer = 0; }
    // Vitals observers + the Overview are independent of the ping chip now, so leave them running.
    if (chipEl) chipEl.classList.add("hidden");
    if (mounted) place();
  }

  // ---- Overview card (opened from the "Overview" button in the rail panel) — passive, instant data ----
  function startVitalsObservers() {
    try {
      if (!("PerformanceObserver" in window)) return;
      if (!lcpObs) {
        lcpObs = new PerformanceObserver((list) => { const es = list.getEntries(); if (es.length) { const e = es[es.length - 1]; lcpMs = e.renderTime || e.startTime; } });
        lcpObs.observe({ type: "largest-contentful-paint", buffered: true });
      }
      if (!clsObs) {
        clsObs = new PerformanceObserver((list) => { for (const e of list.getEntries()) { if (!e.hadRecentInput) clsVal += e.value; } });
        clsObs.observe({ type: "layout-shift", buffered: true });
      }
    } catch (e) {}
  }
  function stopVitalsObservers() {
    try { if (lcpObs) lcpObs.disconnect(); } catch (e) {}
    try { if (clsObs) clsObs.disconnect(); } catch (e) {}
    lcpObs = clsObs = null;
  }
  const fmtMs = (ms) => (ms == null ? "—" : ms < 1000 ? Math.round(ms) + "ms" : (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + "s");
  const fmtBytes = (b) => (!b ? "—" : b < 1024 ? b + " B" : b < 1048576 ? Math.round(b / 1024) + " KB" : (b / 1048576).toFixed(1) + " MB");
  const vcolor = (v, good, poor) => (v == null ? "#9aa1ab" : v <= good ? "#4ade80" : v <= poor ? "#fbbf24" : "#f87171");
  function navEntry() { try { return performance.getEntriesByType("navigation")[0] || null; } catch (e) { return null; } }
  function collectOverview() {
    const nav = navEntry();
    const fcp = (() => { try { const p = performance.getEntriesByName("first-contentful-paint")[0]; return p ? p.startTime : null; } catch (e) { return null; } })();
    const ttfb = nav ? nav.responseStart : null;
    const load = nav && nav.loadEventEnd ? nav.loadEventEnd : (nav ? nav.duration || null : null);
    let count = 0, bytes = 0;
    try { const rs = performance.getEntriesByType("resource"); count = rs.length + (nav ? 1 : 0); for (const r of rs) bytes += r.transferSize || 0; if (nav) bytes += nav.transferSize || 0; } catch (e) {}
    let conn = "";
    try { const c = navigator.connection; if (c) conn = `${c.effectiveType || "?"}${c.downlink != null ? " · ~" + c.downlink + " Mbps" : ""}`; } catch (e) {}
    return { ttfb, fcp, lcp: lcpMs, cls: clsVal, load, count, bytes, conn, rtt: lastRtt };
  }
  // Compact human count — byte-identical to stats-core.js fmtCount (classic content script, no import).
  function fmtCount(n) {
    n = Number(n);
    if (!Number.isFinite(n) || n < 0) n = 0;
    n = Math.round(n);
    if (n < 1000) return String(n);
    if (n < 10000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "k";
    if (n < 1e6) return Math.round(n / 1000) + "k";
    if (n < 1e7) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    return Math.round(n / 1e6) + "M";
  }
  const PROT_LABELS = [["ads", "Ads"], ["trackers", "Trackers"], ["cosmetics", "Cosmetics"],
    ["popups", "Popups"], ["params", "Params"], ["sensor", "Sensor"], ["scriptlets", "Scriptlets"]];
  // Fill the blocked hero / breakdown / today+all-time / protection chips from the SW's rail-stats.
  function renderBlocked(res) {
    if (!ovEl || !res) return;
    const set = (id, v) => { const el = ovEl.querySelector("#" + id); if (el) el.textContent = v; };
    set("ov-blocked", fmtCount((res.net || 0) + (res.cos || 0) + (res.pop || 0)));
    set("ov-net", fmtCount(res.net || 0));
    set("ov-cos", fmtCount(res.cos || 0));
    set("ov-pop", fmtCount(res.pop || 0));
    set("ov-sensor", fmtCount(res.sensor || 0));
    const t = res.today || {}, a = res.total || {};
    set("ov-today", "today " + fmtCount((t.net || 0) + (t.cos || 0) + (t.pop || 0)));
    set("ov-total", "all-time " + fmtCount((a.net || 0) + (a.cos || 0) + (a.pop || 0)));
    const p = res.protections || {};
    const prot = ovEl.querySelector("#ov-prot");
    if (prot) prot.innerHTML = PROT_LABELS.map(([k, label]) =>
      `<span class="pchip ${p[k] ? "on" : "off"}" title="${label}: ${p[k] ? "on" : "off"}"><i></i>${label}</span>`).join("");
  }
  function fillOverview() {
    if (!ovEl) return;
    const d = collectOverview();
    const r = (k, v, color) => `<div class="r"><span class="k">${k}</span><span class="v" style="color:${color || "#e7e9ec"}">${v}</span></div>`;
    ovEl.innerHTML =
      `<button class="ovclose" title="Close (Esc)" aria-label="Close">✕</button>` +
      // Blocked — the hero (protection summary); cumulative today/all-time + chips filled from the SW.
      `<div class="sec hero"><h5>Blocked · this page</h5>` +
        `<div class="bignum" id="ov-blocked">…</div>` +
        `<div class="r"><span class="k">ads + trackers</span><span class="v" id="ov-net" title="Approximate — MV3 (DNR) can't count every blocked request.">…</span></div>` +
        `<div class="r"><span class="k">elements</span><span class="v" id="ov-cos">…</span></div>` +
        `<div class="r"><span class="k">popups</span><span class="v" id="ov-pop">…</span></div>` +
        `<div class="r"><span class="k">fields masked</span><span class="v" id="ov-sensor">…</span></div>` +
        `<div class="tot"><span id="ov-today">today —</span><span id="ov-total">all-time —</span></div>` +
      `</div>` +
      `<div class="sec"><h5>Protections · this site</h5><div class="prot" id="ov-prot">…</div></div>` +
      `<div class="sec"><h5>Speed · this load</h5><div class="grid">` +
        r("TTFB", fmtMs(d.ttfb), vcolor(d.ttfb, 800, 1800)) +
        r("FCP", fmtMs(d.fcp), vcolor(d.fcp, 1800, 3000)) +
        r("LCP", fmtMs(d.lcp), vcolor(d.lcp, 2500, 4000)) +
        r("CLS", d.cls == null ? "—" : d.cls.toFixed(3), vcolor(d.cls, 0.1, 0.25)) +
        r("Load", fmtMs(d.load), vcolor(d.load, 3000, 6000)) +
      `</div></div>` +
      `<div class="sec"><h5>Weight</h5><div class="r"><span class="k">${d.count} requests</span><span class="v">${fmtBytes(d.bytes)}</span></div></div>` +
      `<div class="sec"><h5>Network</h5><div class="r" id="ov-ping-row" title="HTTP round-trip to THIS page's origin, measured by the rail. If the Ping (latency) tool is running, this switches to that host instead."><span class="k" id="ov-ping-k">ping · this site</span><span class="v" id="ov-ping-v" style="color:${vcolor(d.rtt, 100, 300)}">${fmtMs(d.rtt)}</span></div>` +
        (d.conn ? `<div class="r" title="Browser estimate (navigator.connection): a coarse quality bucket + a downlink Chrome caps at ~10 Mbps — an estimate, not a speed test, and not changed by DevTools 'No throttling'."><span class="k">connection</span><span class="v">${d.conn}</span></div>` : "") + `</div>` +
      `<div class="hint">Esc or ✕ to close</div>`;
    const cb = ovEl.querySelector(".ovclose");
    if (cb) cb.addEventListener("click", (e) => { e.stopPropagation(); closeOverview(); });
    if (contextAlive()) {
      try {
        chrome.runtime.sendMessage({ cmd: "rail-stats" }, (res) => {
          void chrome.runtime.lastError;
          renderBlocked(res);
        });
      } catch (e) {}
    }
    refreshOverviewPing(); // fill the ping row now (then it's refreshed live while the card is open)
  }
  // Update ONLY the ping row — called on open and every second while the overview is visible, so it
  // stays live and in sync with the badge/popup. Shows the Ping tool's host when running, else this site.
  function refreshOverviewPing() {
    if (!ovEl || !contextAlive()) return;
    try {
      chrome.runtime.sendMessage({ cmd: "ping-state" }, (res) => {
        void chrome.runtime.lastError;
        if (!ovEl) return;
        const kEl = ovEl.querySelector("#ov-ping-k");
        const vEl = ovEl.querySelector("#ov-ping-v");
        const rowEl = ovEl.querySelector("#ov-ping-row");
        if (!kEl || !vEl) return;
        if (res && res.active && res.url && Array.isArray(res.buf)) {
          const last = lastOf(res.buf);
          let host = res.url;
          try { host = new URL(res.url).host; } catch (e) {}
          kEl.textContent = "ping · " + host;
          vEl.textContent = fmtMs(last);
          vEl.style.color = vcolor(last, 100, 300);
          if (rowEl) rowEl.title = "Live ping from the Ping (latency) tool to " + host + " — not this page.";
        } else {
          const page = st.pingMode === "page";
          let host = "this site";
          if (!page) { try { host = new URL(lastProbeUrl).host; } catch (e) { host = "target"; } }
          kEl.textContent = "ping · " + host;
          vEl.textContent = fmtMs(lastRtt);
          vEl.style.color = vcolor(lastRtt, 100, 300);
          if (rowEl) rowEl.title = page
            ? "HTTP round-trip to THIS page's origin (ping mode: This tab)."
            : "HTTP round-trip to the neutral ping target (" + host + ") — not this page. Change in the Ping tool.";
        }
      });
    } catch (e) {}
  }
  // Anchor the card beside the whole rail (works whether or not the ping chip is shown).
  function positionOverview() {
    if (!ovEl || !wrap) return;
    const r = wrap.getBoundingClientRect();
    const h = ovEl.offsetHeight, gap = 8;
    ovEl.style.top = Math.max(6, Math.min(r.top, window.innerHeight - h - 6)) + "px";
    if (st.railSide === "left") { ovEl.style.left = (r.right + gap) + "px"; ovEl.style.right = ""; }
    else { ovEl.style.right = (window.innerWidth - r.left + gap) + "px"; ovEl.style.left = ""; }
  }
  function openOverview() {
    if (!ovEl) return;
    ovOpen = true;
    fillOverview();
    ovEl.classList.remove("hidden");
    positionOverview();
    if (ovBtnEl) ovBtnEl.classList.add("on");
    clearInterval(ovLiveTimer);
    ovLiveTimer = setInterval(refreshOverviewPing, 1000); // keep the ping row live while open
    document.addEventListener("keydown", onOvKey, true);
    // If the ping chip isn't running, kick a single ping (per shared mode) so the Network row isn't "—".
    if (!pingRunning && lastRtt == null) {
      try { selfOrProbe().then((rtt) => { lastRtt = rtt; if (ovOpen) refreshOverviewPing(); }); } catch (e) {}
    }
  }
  function closeOverview() {
    ovOpen = false;
    clearInterval(ovLiveTimer); ovLiveTimer = 0;
    if (ovEl) ovEl.classList.add("hidden");
    if (ovBtnEl) ovBtnEl.classList.remove("on");
    document.removeEventListener("keydown", onOvKey, true);
  }
  function toggleOverview() { ovOpen ? closeOverview() : openOverview(); }
  function onOvKey(e) { if (e.key === "Escape" && ovOpen) { e.stopPropagation(); closeOverview(); } }

  function persist() {
    if (!contextAlive()) return;
    try {
      chrome.storage.local.set({
        railOpen: st.railOpen, railSide: st.railSide, railTop: st.railTop,
        railDisabledHosts: st.railDisabledHosts,
      });
    } catch (e) {}
  }

  // ---- layout ----
  function place() {
    if (!wrap) return;
    wrap.classList.toggle("left", st.railSide === "left");
    wrap.classList.toggle("right", st.railSide !== "left");
    wrap.style.left = st.railSide === "left" ? "0px" : "";
    wrap.style.right = st.railSide === "left" ? "" : "0px";
    const h = wrap.offsetHeight || 60;
    const top = Math.max(6, Math.min((st.railTop || 0.5) * window.innerHeight - h / 2, window.innerHeight - h - 6));
    wrap.style.top = top + "px";
    if (ovOpen) positionOverview(); // keep the card beside the rail as it moves/resizes
  }

  function renderOpen() {
    if (!panel || !wrap) return;
    panel.classList.toggle("hidden", !st.railOpen);
    wrap.classList.toggle("open", st.railOpen); // solid tosca handle while open
    place();
  }

  // ---- build ----
  function build() {
    if (mounted) return;
    mounted = true;
    startVitalsObservers(); // collect LCP/CLS for the Overview even when the ping chip is off
    hostEl = document.createElement("div");
    hostEl.setAttribute("data-yoshtool-rail", "");
    hostEl.style.cssText = `position:fixed;inset:0;z-index:${Z};pointer-events:none`;
    root = hostEl.attachShadow ? hostEl.attachShadow({ mode: "open" }) : hostEl;
    const style = document.createElement("style");
    style.textContent = CSS;
    root.appendChild(style);

    wrap = document.createElement("div");
    wrap.className = "wrap " + (st.railSide === "left" ? "left" : "right") + (st.railOpen ? " open" : "");

    chipEl = document.createElement("div");
    chipEl.className = "chip" + (st.railPing ? "" : " hidden");
    chipEl.title = "Live ping to this site — click to open the rail";
    chipEl.innerHTML = `<span class="pdot"></span><span class="pval">…</span>`;
    pdotEl = chipEl.querySelector(".pdot");
    pvalEl = chipEl.querySelector(".pval");
    // The ping chip is ping-only now; the Overview lives in the panel (the chart button).
    chipEl.addEventListener("click", (e) => { e.stopPropagation(); toggleOpen(); });

    ovEl = document.createElement("div");
    ovEl.className = "ov hidden";

    handleEl = document.createElement("button");
    handleEl.className = "handle";
    handleEl.title = "YoshTool — drag to move, click to open/close";
    handleEl.innerHTML = `<span class="dots"><i></i><i></i><i></i></span>`;
    handleEl.addEventListener("pointerdown", onDown);
    handleEl.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); if (!moved) toggleOpen(); });

    panel = document.createElement("div");
    panel.className = "panel" + (st.railOpen ? "" : " hidden");
    for (const a of ACTIONS) {
      const b = document.createElement("button");
      b.className = "btn";
      b.title = a.title;
      b.setAttribute("aria-label", a.title);
      b.innerHTML = a.icon;
      if (a.local === "overview") {
        ovBtnEl = b; // so we can mark it active while the Overview card is open
        b.addEventListener("click", (e) => { e.stopPropagation(); toggleOverview(); });
      } else {
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          if (a.hide) hideForCapture();
          run(a.key);
        });
      }
      panel.appendChild(b);
    }
    const sep = document.createElement("div");
    sep.className = "sep";
    panel.appendChild(sep);

    const foot = document.createElement("div");
    foot.className = "foot";
    const flip = document.createElement("button");
    flip.className = "btn";
    flip.title = "Move to the other edge";
    flip.innerHTML = ICON_FLIP;
    flip.addEventListener("click", (e) => { e.stopPropagation(); st.railSide = st.railSide === "left" ? "right" : "left"; place(); persist(); });
    const close = document.createElement("button");
    close.className = "btn";
    close.title = "Hide the rail on this site";
    close.innerHTML = ICON_CLOSE;
    close.addEventListener("click", (e) => {
      e.stopPropagation();
      if (host && !st.railDisabledHosts.includes(host)) st.railDisabledHosts = [...st.railDisabledHosts, host];
      persist();
      teardown();
    });
    foot.append(flip, close);
    panel.appendChild(foot);

    wrap.append(chipEl, handleEl, panel);
    root.appendChild(wrap);
    root.appendChild(ovEl);
    (document.body || document.documentElement).appendChild(hostEl);
    requestAnimationFrame(place);

    window.addEventListener("resize", place);
    window.addEventListener("fullscreenchange", onFullscreen);
    if (st.railPing) startPingLoop();
  }

  function teardown() {
    stopPingLoop();
    stopVitalsObservers();
    clearInterval(ovLiveTimer);
    document.removeEventListener("keydown", onOvKey, true);
    ovOpen = false;
    if (railTickListener) { try { chrome.runtime.onMessage.removeListener(railTickListener); } catch (e) {} railTickListener = null; }
    window.removeEventListener("resize", place);
    window.removeEventListener("fullscreenchange", onFullscreen);
    if (hostEl) { try { hostEl.remove(); } catch (e) {} }
    hostEl = root = wrap = panel = handleEl = chipEl = pvalEl = pdotEl = ovEl = ovBtnEl = null;
    mounted = false;
  }

  function onFullscreen() {
    if (!hostEl) return;
    hostEl.style.display = document.fullscreenElement ? "none" : "";
  }

  function toggleOpen() {
    st.railOpen = !st.railOpen;
    if (!st.railOpen && ovOpen) closeOverview(); // collapsing the rail closes its Overview card
    renderOpen();
    persist();
  }

  // ---- drag (handle) ----
  function onDown(e) {
    if (e.button != null && e.button !== 0) return;
    dragging = true; moved = false;
    dragStartClientY = e.clientY;
    const rect = wrap.getBoundingClientRect();
    dragStartY = rect.top;
    dragDX = e.clientX;
    try { handleEl.setPointerCapture(e.pointerId); } catch (err) {}
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }
  function onMove(e) {
    if (!dragging || !wrap) return;
    const dy = e.clientY - dragStartClientY;
    if (Math.abs(dy) > 4 || Math.abs(e.clientX - dragDX) > 4) moved = true;
    if (!moved) return;
    const h = wrap.offsetHeight || 60;
    const top = Math.max(6, Math.min(dragStartY + dy, window.innerHeight - h - 6));
    wrap.style.top = top + "px";
    st.railTop = (top + h / 2) / window.innerHeight;
    // flip side when dragged across the horizontal midpoint
    const side = e.clientX < window.innerWidth / 2 ? "left" : "right";
    if (side !== st.railSide) { st.railSide = side; place(); wrap.style.top = top + "px"; }
  }
  function onUp(e) {
    dragging = false;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    try { handleEl.releasePointerCapture(e.pointerId); } catch (err) {}
    if (moved) persist();
    // a tiny timeout so the click handler can read `moved` before it resets
    setTimeout(() => { moved = false; }, 0);
  }

  // ---- mount/unmount driven by per-site disable + storage ----
  function refresh() {
    if (isDisabledHere()) { if (mounted) teardown(); return; }
    if (!mounted) build();
    else { renderOpen(); place(); }
  }

  try {
    chrome.storage.local.get(["railOpen", "railSide", "railTop", "railDisabledHosts", "railPing", "pingMode"], (r) => {
      if (r) {
        if (typeof r.railOpen === "boolean") st.railOpen = r.railOpen;
        if (r.railSide === "left" || r.railSide === "right") st.railSide = r.railSide;
        if (typeof r.railTop === "number") st.railTop = r.railTop;
        if (Array.isArray(r.railDisabledHosts)) st.railDisabledHosts = r.railDisabledHosts;
        if (typeof r.railPing === "boolean") st.railPing = r.railPing;
        st.pingMode = r.pingMode === "page" ? "page" : "fixed";
      }
      refresh();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.railEnabled && changes.railEnabled.newValue === false) { teardown(); try { delete window.__yoshtoolRail; } catch (e) {} return; }
      if (changes.railDisabledHosts) { st.railDisabledHosts = Array.isArray(changes.railDisabledHosts.newValue) ? changes.railDisabledHosts.newValue : []; refresh(); }
      if (changes.railSide && (changes.railSide.newValue === "left" || changes.railSide.newValue === "right")) { st.railSide = changes.railSide.newValue; if (mounted) place(); }
      if (changes.railTop && typeof changes.railTop.newValue === "number") { st.railTop = changes.railTop.newValue; if (mounted) place(); }
      if (changes.railOpen && typeof changes.railOpen.newValue === "boolean") { st.railOpen = changes.railOpen.newValue; if (mounted) renderOpen(); }
      if (changes.railPing && typeof changes.railPing.newValue === "boolean") {
        st.railPing = changes.railPing.newValue;
        if (mounted) { if (st.railPing) startPingLoop(); else stopPingLoop(); }
      }
      if (changes.pingMode) {
        st.pingMode = changes.pingMode.newValue === "page" ? "page" : "fixed";
        lastRtt = null; // next tick re-measures per the new mode
      }
    });
    // Instant push from the background ping engine (only the active tab gets it, only while the Ping
    // tool runs) → update the chip + overview the exact moment a sample lands, in sync with the popup.
    railTickListener = (msg) => {
      if (!msg || msg.cmd !== "rail-ping-tick" || !st.railPing) return;
      const rtt = typeof msg.rtt === "number" ? msg.rtt : null;
      paintChip(rtt);
      if (ovEl && !ovEl.classList.contains("hidden")) {
        const kEl = ovEl.querySelector("#ov-ping-k");
        const vEl = ovEl.querySelector("#ov-ping-v");
        const rowEl = ovEl.querySelector("#ov-ping-row");
        if (kEl && vEl) {
          let host = msg.url || "";
          try { host = new URL(msg.url).host; } catch (e) {}
          kEl.textContent = "ping · " + host;
          vEl.textContent = fmtMs(rtt);
          vEl.style.color = vcolor(rtt, 100, 300);
          if (rowEl) rowEl.title = "Live ping from the Ping (latency) tool to " + host + " — not this page.";
        }
      }
    };
    chrome.runtime.onMessage.addListener(railTickListener);
  } catch (e) { refresh(); }
})();
