# Changelog

## 1.48.0

- **Frame view now runs as an in-page overlay on the active tab — the address bar keeps the site URL
  (no `chrome-extension://…/frame.html`).** Tools → Device mode → **⤢ Frame view** now injects the
  bezel simulator as a Shadow-DOM overlay over the current page (like Mobile Simulator extensions)
  instead of opening a separate extension tab. It defaults to previewing the current page (same-origin
  → loads reliably); other URLs typed in the frame are best-effort. The request rewriting (strip
  XFO/CSP, set device UA) and the MAIN-world spoofer are now **scoped to the host page's domain** while
  an overlay is open there, and torn down when it closes (Close / Esc) or the tab is closed. New file:
  `frame-overlay.js`. (The old `frame.html` tab still works if opened directly, but the button no
  longer uses it.) Caveat: a page's own `frame-src` CSP can block embedding a *different* origin; for
  that, use CDP Device mode or open the site first.

## 1.47.0

- **New: "Frame view" — a live device-frame simulator (iframe + phone bezel), separate from Device
  mode.** Tools → Device mode → **⤢ Frame view**: the active page opens in a new tab inside a
  device-sized `<iframe>` wrapped in a centered, realistic **phone bezel drawn in pure CSS** (no image
  skins) — the frame style adapts per device: Dynamic Island (15 Pro), notch (13/14), home button +
  speaker (SE), Android punch-hole, or a uniform tablet frame, with side buttons and a home indicator.
  Pick any of the 14 device presets, rotate, or type a URL. Unlike CDP **Device mode** (which emulates
  the real tab, keeps logins, shows the debugger bar, no bezel), Frame view gives the decorative
  centered frame but works by loading the site in a frame. To allow that, background installs **scoped
  session DNR rules** that strip `X-Frame-Options`/CSP and set the device user-agent **only on
  sub-frames this extension initiates** (`initiatorDomains`), plus a MAIN-world spoofer
  (`device-frame-spoofer.js`) that is inert everywhere except our frame (gated by a `window.name`
  payload) and overrides `navigator`/`screen`/`devicePixelRatio`/`frameElement`. Needs the all-sites
  grant; rules + spoofer are torn down when the last Frame view tab closes. **Caveats (shown in the
  UI):** it weakens clickjacking protection for framed pages, DPR/pointer-media are only faked, and
  many logged-in apps (OAuth, service workers, strict SPAs) may not work framed — use CDP Device mode
  for those. New files: `device-frame-core.js` (+ tests), `device-frame-spoofer.js`, `frame.html`,
  `frame.js`.

## 1.46.1

- **Fix: in "Fixed host" mode the rail ping chip / Overview kept pinging after you pressed Stop.** The
  chip ran its own probe loop against the fixed target (8.8.8.8) independently of the Ping tool, so
  "Stop" didn't actually stop it. Now, in Fixed-host mode the chip + Overview are a pure **mirror** of
  the Ping tool: they show its live samples while it runs and go **idle ("—", no traffic)** when it's
  stopped. **"This tab"** mode is unchanged — the chip still actively pings the current page's origin
  (that's its purpose). Press Start in the Ping tool to measure the fixed host.

## 1.46.0

- **Ping: default to a neutral target (8.8.8.8), never the current page, to spare traffic-sensitive
  sites.** Every ping surface is **off by default** and now shares one **target + mode** (set in the
  Ping tool): **Fixed host** (default `8.8.8.8`) or **This tab** (ping the current page's origin).
  Previously the rail live-ping chip and the Overview "Network" row self-pinged the *current page's*
  origin every few seconds whenever shown — which quietly hammered your own Cloudflare Pages/Workers.
  Now, in the default **Fixed** mode, the rail chip and Overview probe the neutral target via the
  service worker (a `ping-probe` message), so **no traffic hits the page** unless you pick **This tab**.
  The Ping tool prefills the target (remembered) and the mode is persisted (`pingTarget` / `pingMode`).
  New pure helpers `resolvePingUrl` / `normalizePingMode` in `ping-core.js` (+ tests).

## 1.43.0

- **Fix: Login sessions now switch correctly when the auth cookie lives on a sibling subdomain
  (frontend + backend split).** Many apps serve the frontend on one host (e.g.
  `stg-app.example.com`) and set the real session/refresh cookie from a backend API on a *different*
  subdomain (e.g. `stg-api.example.com`). A session scoped to the frontend hostname never captured
  that API-host cookie, so switching swapped the frontend's cookies + storage but the backend
  silently re-authenticated the previous account on reload — the switch looked like it did nothing
  (you stayed on the old dashboard even after a hard reload). New opt-in **"Include all subdomains"**
  checkbox under the Login-sessions domain field: it scopes capture/switch to the whole registrable
  domain (`example.com`), so `chrome.cookies.getAll` matches every subdomain and the API-host cookie
  is captured and switched too. It requests the broader `*.<domain>` cookie permission (reusing the
  existing allow flow) and is remembered per domain; the default stays the exact hostname. Shown only
  when the current tab actually has a subdomain to widen from.

## 1.42.1

- **Fix: "Full (stitch)" now captures inner-scroll app shells fully (e.g. 9Router).** When a page keeps
  its content in an inner scroll container whose ancestors are locked to `height:100vh` /
  `overflow:hidden` (a common app-shell layout with a fixed sidebar), flattening only the scroller
  wasn't enough — the ancestors still clipped it, so the window couldn't scroll and the stitch got only
  the first screen. The flatten now also **relaxes the scroller's ancestor chain** (height/overflow) up
  to `<html>`, so the content joins the document and the whole page scrolls and stitches. Verified with
  a Playwright harness (window went from unscrollable to 1972px; stitch reaches the last item) and the
  existing window-scroll case still passes.

## 1.42.0

- **New: "Full (stitch)" screenshot button — robust full-page capture via scroll-and-stitch.** The
  existing "Full page" button (one `captureBeyondViewport` paint) is fast but can **mis-render dynamic
  charts** (they shrink, e.g. on Beszel dashboards) and **miss some inner-scroll layouts**. The new
  button scrolls the page one screen at a time, captures each **visible** viewport (where charts render
  at their real size), and **stitches** the screens into one tall PNG — the approach GoFullPage and
  Firefox use. Fixed/sticky elements are hidden after the first tile so they appear once; inner scroll
  containers are flattened first; the stitch scale is derived from the first tile so it's correct on
  any DPR/zoom. Works with auto-redact too (boxes stay in document coordinates). Slower than "Full
  page", but more reliable — both buttons are available, pick per page. Verified with a Playwright
  harness (full height stitched, bands aligned, fixed header once, chart captured at full size).

## 1.41.1

- **Fix: full-page screenshot + auto-redact — boxes landed in the wrong place and the page didn't fully
  scroll.** Two problems, both fixed:
  - The redact overlay ran **before** the full-page capture flattened the page, so when the capture
    neutralised fixed/sticky elements the layout reflowed and every redaction box ended up offset
    (e.g. a page with a fixed sidebar shifted ~700px). The overlay now runs **after** the page is
    flattened and scrolled, so the boxes line up exactly with what's captured — and because the scroll
    pass happens first, the whole page is captured (not just the top).
  - The full-page flatten no longer shoves fixed elements into document flow (which pushed content
    down). A **fixed** sidebar/header is now **pinned in place** (`absolute` at its current position,
    no content shift, drawn once); a **sticky** header/footer still flows to its natural spot. So the
    capture looks like the real page.
  - Verified with Playwright harnesses (box stays on its content after flattening; sidebar pinned at
    0,0 with no push; sticky footer flows to the document bottom).

## 1.41.0

- **New: "Auto-skip YouTube ads" (Protect tab).** Since pruning YouTube's ad fields is now detected and
  breaks playback, this takes the only safe route — a **DOM-only** content script (`yt-skip.js`) that
  does what a viewer would: **auto-clicks "Skip"/"Lewati"** the instant it appears, **closes banner
  ads**, and **fast-forwards an unskippable ad to its end** (`video.currentTime = duration`, only while
  the player marks `.ad-showing` — it never seeks real content) so the video resumes right away. It
  **never touches the player response**, so it can't cause the `403` / black-video breakage the pruning
  did. Not truly ad-free (ads start, then skip); reliable ad-free remains YouTube Premium. Toggle lives
  in the Protect tab's all-sites section (needs the all-sites grant); registered on `youtube.com` only.
  Verified with a Playwright harness (clicks Skip, fast-forwards the ad, never seeks content).

## 1.40.2

- **Fix (follow-up): the YouTube scriptlet no longer tampers with the player response at all, so videos
  play.** 1.40.1 removed only the response re-serialization, but the remaining ad-descriptor pruning
  (deleting `adPlacements`/`playerAds`/`adSlots` via the inline-literal trap and `fetch(.json)`) is now
  **detected by YouTube's anti-adblock enforcement**, which retaliates by refusing to serve the stream
  (`videoplayback` → `403` / `ERR_NAME_NOT_RESOLVED`, black player) and showing the "ad blocker not
  allowed" nag. MV3 can't win that cat-and-mouse and, once detected, the pruning blocked nothing anyway.
  The `youtube-ads` scriptlet now **only auto-dismisses the enforcement modal** (DOM-only) and resumes
  playback — it never touches the player response — so YouTube plays normally (with ads). Reliable
  ad-free YouTube remains YouTube Premium. DNR ad/tracker blocking is unaffected elsewhere. Regression
  test updated to forbid any player-response tampering in the scriptlet.

## 1.40.1

- **Fix: YouTube videos could fail to play (black player, `403` / `ERR_NAME_NOT_RESOLVED` on
  `googlevideo.com`) with the anti-adblock scriptlets on.** The `youtube-ads` scriptlet hooked the
  XHR response and **re-serialized** the player response (`JSON.stringify(prune(JSON.parse(raw)))`).
  YouTube's player response contains big integers; a `JSON.parse → JSON.stringify` round-trip collapses
  them to float precision, corrupting the computed `videoplayback` stream URL → the request was rejected
  (403) or pointed at an unresolvable host. Removed that XHR re-serialize path **and** the global
  `JSON.parse` override. Ad-descriptor pruning now happens only **in place** via the inline-literal trap
  (hard load) and a `fetch(.json)` hook (SPA navigation) — `streamingData` is never touched, so
  playback is unaffected. A regression test guards against re-introducing any response re-serialization.

## 1.40.0

- **New: Overview on the floating rail (protection summary).** The rail's "page at a glance" card now
  leads with an AdGuard/Ghostery-style protection summary: a big **Blocked · this page** number with a
  breakdown (ads+trackers, elements, popups, fields masked), plus **persistent today / all-time**
  totals — the first cumulative stats YoshTool keeps (previously every count reset on navigation). A
  **Protections · this site** row shows which engines are active here (Ads, Trackers, Cosmetics,
  Popups, Params, Sensor, Scriptlets) as green/grey chips. The existing Speed / Weight / Network
  sections stay below. It opens from a dedicated **Overview button (chart icon) in the rail's action
  panel** — the **ping chip stays ping-only** — and closes with the **✕**, **Esc**, or the button
  again. It works even when the live ping chip is off.
  - A new `stats-core.js` (Node-tested) holds the day roll-over / increment / count-format logic; the
    service worker folds every block signal (`cosmetic-count`, `pb-blocked`, `getMatchedRules`, and a
    new `sensor-count`) into a persistent `ytStats` store (`today` + lifetime `total`), debounced.
  - Honesty: **ads+trackers is approximate** (MV3/DNR can't count every blocked request — rate-limited,
    active-tab only); elements / popups / fields are exact. No "data saved" estimate and no per-site
    history are kept (deliberately lean). See `docs/overview-feature-research.md`.

## 1.39.2

- **Fix: full-page screenshots no longer have sticky/fixed bars painted over the content.** A full-page
  shot captures past the viewport, so a `position: sticky` or `position: fixed` header/footer/toolbar
  (e.g. a sticky "Save" action bar) used to paint **once in the middle**, covering the rows behind it.
  The capture prep (`EXPAND_SCROLLERS`) now also **neutralises sticky/fixed elements to `static`** for
  the duration of the shot, so each renders once in normal document flow; the originals are restored
  right after. Verified with a Playwright capture harness (sticky bar moves from mid-page to the
  document bottom; no overlap).

## 1.39.1

- **YouTube: auto-dismiss the "ad blocker not allowed" nag and resume playback.** The `youtube-ads`
  scriptlet already prunes the player's ad descriptors (`adPlacements`/`playerAds`/`adSlots`) and sets
  `google_ad_status=1` to defuse one detection path, but YouTube's anti-adblock detection is a
  fast-moving, multi-signal target, so the enforcement modal still slips through occasionally. A new
  step (E) watches for that modal (`ytd-enforcement-message-view-model`), removes it and its backdrop,
  restores page scroll, and **resumes the paused video** — so the rare nag now closes itself instead of
  interrupting playback. Note: this is a mitigation, not a guarantee of zero ads (MV3 ships scriptlets
  inside the extension and can't patch hourly like uBO Origin); see
  `docs/hard-to-block-ads-research.md`.

## 1.39.0

- **New: show the live ping on the extension's toolbar icon.** A **"Show ping on the extension icon"**
  toggle (Tools tab) puts the Ping (latency) tool's latest round-trip (ms) on the icon **badge** while
  a ping is running. The badge uses a **neutral-dark background** with the latency shown in the **text
  colour** — green &lt;100ms / amber &lt;300ms / red higher (or `!` on a failed ping) — so it never
  clashes with the teal logo. It replaces the per-tab blocked-count badge while active, and restores it
  (text colour reset) when the ping stops.
- **Rail ping follows the Ping tool, live & in sync with the popup.** While the Ping (latency) tool is
  running, the background **pushes each sample to the active tab**, so the floating rail's **chip** and
  its **hover overview** update at the **same instant** as the toolbar badge and the popup (no poll
  lag), showing that host (labelled `ping · <host>`). When the tool isn't running they fall back to
  **`ping · this site`** (a self-ping to the current page's origin, ~3 s).

## 1.38.0

- **Performance overlay — live Performance Monitor.** A new **Live monitor** button polls the page's
  runtime metrics ~once a second (via `Performance.getMetrics`) and draws **sparklines** for **CPU**,
  **JS heap**, **DOM nodes**, **JS listeners**, **Layouts/s** and **Style recalcs/s** — like DevTools'
  Performance Monitor, but as an overlay. It watches the **live** page (no reload); the "debugging" bar
  stays while monitoring, and starting a Record & reload (or Device mode) frees the debugger for the
  run. No new permission.

## 1.37.2

- **Performance overlay: themed scrollbars.** The overlay's scroll areas used the browser-default
  scrollbar; they now use the same subtle 9px themed scrollbar as the popup (via `::-webkit-scrollbar`).

## 1.37.1

- **Fix: Performance overlay throttle dropdowns were click-through.** The custom CPU/Network/Device
  dropdown menu inherited `pointer-events: none` from the overlay host, so hovering/clicking an option
  fell through to the **Record & reload** button behind it (e.g. picking "Slow 3G" started a run
  instead). The menu now sets `pointer-events: auto` and catches its own clicks.

## 1.37.0

- **Performance overlay — Insights + rich network (DevTools-parity, hand-rolled).** The overlay's
  results are now **tabbed**:
  - **Speed:** Core Web Vitals + an **LCP breakdown bar** (TTFB · load delay · load duration · render
    delay) that pinpoints *why* LCP is slow + the filmstrip.
  - **Insights:** severity-ranked cards computed from the run (no trace, no dependency) —
    **render-blocking requests**, **document request latency**, **third parties**, **efficient cache
    lifetimes**, **modern HTTP**, **optimize DOM size**, **network dependency tree**. Each expands to
    details; the tab shows a count badge of flagged issues.
  - **Network:** a **rich request waterfall** — per-request **timing-phase segments** (stalled/DNS/
    connect/SSL/send/wait/download), **priority**, **protocol**, a **render-blocking (RB)** badge, and
    **tap-to-expand** per-request detail.
  - Still one lab run (cold reload), hand-rolled and vanilla; not Google's field (CrUX) data.

## 1.36.3

- **Fix: the anti-adblock scriptlets could break unrelated sites (e.g. Shopee Seller stuck on
  loading).** The global defuser defined `window.FuckAdBlock`/`BlockAdBlock`/… with a **throwing
  getter** (`abort-on-property-read`). Any site whose own code enumerates/reads `window` globals (as
  Shopee's SPA bundle does) hit the thrown `ReferenceError` and its init cascaded into failure. These
  are now neutralised with **harmless no-op stubs** (uBO's `nofab`): reading the globals returns an
  inert object — the detector's `onNotDetected` still fires (content shows), but nothing throws, so
  unrelated sites keep working. `abort-on-property-read` remains available for optional per-site rules
  but is no longer applied globally.

## 1.36.2

- **Performance overlay fixes (from real-site testing):**
  - **No more old-page / overlay in the filmstrip.** The screencast now starts only after the new
    page's **first paint**, so Chrome's paint-holding (which keeps the previous page — and YoshTool's
    overlay — on screen during the reload) no longer leaks stale frames. The filmstrip is now the
    genuine cold load, not the pre-reload page.
  - **Custom-styled throttle dropdowns** (CPU / Network / Device) instead of the OS/browser default
    `<select>` — a dark menu matching the overlay, with the current choice check-marked.
  - **Bigger filmstrip thumbnails** (wider, landscape) and **higher capture resolution** (640px) so
    frames are readable in the strip and sharper in the zoom lightbox.

## 1.36.1

- **Performance overlay: filmstrip frames are now clickable** — tap any frame to open a **zoom
  lightbox** and step through the load **frame by frame** (← / → / Esc, or on-screen arrows), with the
  **LCP frame** flagged. This is for diagnosing **LCP** and spotting a **FOUC** (flash of unstyled
  content) visually.
- **Denser, sharper filmstrip:** captures at higher resolution (480px) and **12 frames sampled denser
  near the start** (a power curve), so the first-paint / FOUC window is covered even on slow loads where
  LCP lands many seconds in.

## 1.36.0

- **New: Performance overlay** — a floating, DevTools-Performance-style lab that runs **on the page**
  without resizing it (no side panel sliding the layout). Open it from **Tools → Performance → Open
  performance overlay**.
  - **Throttle pickers:** CPU (none / 4× / 6× slowdown), Network (none / Slow 4G / Fast 4G / Slow 3G),
    and Device (Desktop / Mobile emulation).
  - **Record & reload:** cold-reloads the page under the chosen profile and shows a **filmstrip**
    (screencast frames, with the **LCP frame outlined**), **Core Web Vitals** (FCP/LCP/CLS/TTFB/Load),
    and the **request waterfall** (per-request start/duration bar + size, with totals).
  - Built on the same `chrome.debugger` (CDP) machinery as the Device-mode and the Mobile/Desktop lab
    test — **no new permission**. Shows Chrome's "started debugging" bar while it runs. One lab run:
    numbers vary between runs and this isn't Google's field (CrUX) data.

- **Status alerts are now a fixed banner at the popup's bottom edge** — readable immediately instead of
  being buried at the end of a long tab, and they can carry an **action button**. A cookie action on a
  not-yet-allowed site now shows **“… isn't allowed for cookies yet” + [Allow cookies]**, so you can
  grant it from the alert instead of hunting through the Sites tab.
- **Merged “Clear cookies” and “Clear site data” into one “Clear cookies & data”** button. It wipes
  the whole origin (cookies + localStorage + IndexedDB + service workers + cache) via `browsingData`,
  so it **reliably logs you out** and needs **no allowlisting** (the old “not on the allowlist” error
  for clearing is gone). Still asks you to type the domain to confirm.

## 1.35.1

- **Custom-CSS-from-Inspect: fixes for dismiss-on-click dialogs (e.g. ChatGPT project settings).**
  - **Stable selectors.** The generator now rejects **React `useId()` ids** (`_r_rg_`, `:r0:`, `«r1»`)
    in both Inspect & edit and the element blocker, so it uses a stable selector like
    `textarea[name="project-instructions"]` instead of a random `#_r_rg_` that changes every load.
  - **"Save style" survives the dialog closing.** The selector is captured **when you pick** the
    element and the save uses it + the inline style you typed — so even though clicking into the bar
    closes the site's modal (ChatGPT dismisses on outside click, which we can't prevent), the saved
    rule is still correct and re-applies on reload.
  - **Clearer guidance.** The inline-style box now hints `min-height:320px` (height is CSS, **not** the
    `rows` attribute, which React resets), and notes that for such pop-up dialogs you can just type the
    rule straight into Tools → Custom CSS.

## 1.35.0

- **Custom CSS: generate rules by clicking elements (no hand-writing selectors).** **Inspect & edit**
  (pick an element, tweak its inline style) now has **“Save style → persistent site CSS”**: it builds
  a rule from the element's selector + your style changes (each declaration gets `!important`) and
  saves it to the site's Custom CSS, applied live. The selector generator prefers stable attributes
  (`[name]`, `data-testid`, …) and skips random ids, so e.g. the ChatGPT instructions box becomes
  `textarea[name="project-instructions"] { … }` automatically. Open the popup's Custom CSS once to
  grant the site's permission so it persists across reloads.
- **Compact popup: the big editors are collapsed by default.** The **Dev converter** and **Custom
  CSS** cards are now collapsible (`<details>`) — just a title until you open them — so their textareas
  don't eat space when unused.

## 1.34.0

- **New: Custom CSS per site** (Tools → Custom CSS). Write/paste CSS for the current site and **Save &
  apply** — it's stored per-domain and **re-injected at `document-start` on every load** (persistent,
  survives reloads), so tweaks like a taller ChatGPT instructions box stick:
  `textarea[name="project-instructions"]{ min-height:320px !important }`. Applied to the open tab
  immediately for instant feedback, and to new loads via a content script (`userstyle.js`). Asks for
  the site's host permission once (so it can run there) — **no new manifest permission**. **Clear**
  removes it. (Custom JS / userscripts is a separate, later phase — see the userscripts research doc.)

- **Fix: popup-blocker "Allow" now actually opens the link** (e.g. on WhatsApp Web). It used to replay
  `window.open` inside the page from a message handler — with no user gesture — so Chrome re-blocked it
  and nothing opened on sites that script the opened window. Now "Allow" opens via the privileged
  `chrome.tabs.create` using the real URL (the href, a `window.open` arg, or a URL the page assigned to
  the opened window's `location` — the `window.open('')` + `w.location = url` pattern). The in-page
  replay is kept only as a last resort when no URL can be found.
  - `bestPopupUrl()` + `isOpenableUrl()` moved to `popblock-core.js` (pure, Node-tested).

## 1.33.1

- **Rail overview: the "connection" line is now marked as an estimate.** It reads `navigator.connection`
  (a coarse `effectiveType` bucket + a `downlink` Chrome caps at ~10 Mbps), so it isn't a real speed
  and isn't affected by DevTools "No throttling". Shown as `~10 Mbps` with a tooltip explaining it's a
  browser estimate, not a speed test. (The ping RTT and Speed vitals are the parts we actually measure.)

## 1.33.0

- **New: "Clear site data (log out)"** (Page → Clear & reload). "Clear cookies" only removes cookies,
  but many apps keep the session in **localStorage / IndexedDB** (or on a parent-domain cookie the
  per-host query doesn't reach), so clearing cookies alone can leave you logged in. This wipes the
  **whole origin** — cookies + localStorage + IndexedDB + service workers + cache — via `browsingData`
  (origin-scoped), so it reliably logs you out. It needs **no host permission / allowlisting** (unlike
  Clear cookies) and asks you to type the domain to confirm.
- **Docs: a real step-by-step install guide.** The README now walks through install from scratch —
  the no-Git ZIP path, where to keep the folder (and why not to delete it), the per-browser
  extensions URLs (Chrome/Edge/Brave/Opera/Vivaldi; Firefox unsupported), Developer-mode + Load
  unpacked, post-install setup (pinning, the permission prompts, incognito, shortcuts), and a
  troubleshooting section.

- **Fix: no native browser tooltip on the rail's ping chip.** The chip's `title` ("Hover for a page
  overview…") popped the OS tooltip right over the hover overview card. Removed it — the overview card
  is the tooltip now.

## 1.32.0

- **New: "page at a glance" overview on the rail.** Hover the live ping chip to pop a compact card
  with fast, **passive** info (no reload):
  - **Speed · this load** — TTFB, FCP, LCP, CLS, Load, colour-coded against Web Vitals thresholds
    (read passively from the Performance API — not the active Perf lab test).
  - **Weight** — request count + total transfer size (approximate; cross-origin resources without
    `Timing-Allow-Origin` report 0).
  - **Blocked** — ads + trackers / elements / popups blocked on this tab (same counters as the badge;
    ads vs trackers can't be split).
  - **Network** — ping round-trip + `navigator.connection` (effective type · downlink).
  - Needs the ping chip on (**Tools → Inspect & fill → Show live ping on the rail**). No new
    permission; LCP/CLS are the values accrued up to the moment you hover.

## 1.31.3

- **Fix: you can bring the floating rail back after hiding it.** The rail's **×** hides it on the
  current site (stored in `railDisabledHosts`), which persists across reloads — but there was no way
  to undo it. The popup (**Tools → Inspect & fill**) now shows **"Rail hidden on `<site>` — Show
  here"** when you're on a hidden site (or **"… N sites — Reset"** otherwise); clicking it restores
  the rail immediately, no reload needed.

## 1.31.2

- **Floating rail: live ping chip.** An optional small latency chip on the rail shows the **HTTP
  round-trip to the current site** (same-origin `HEAD`, refreshed every ~3s), colour-coded green /
  amber / red. Turn it on under **Tools → Inspect & fill → Show live ping on the rail**. It runs in
  the page (per-site, independent of the popup's Ping tool) — **no new permission**. Click the chip to
  open/close the rail. Honest limit unchanged: HTTP round-trip, not ICMP.

## 1.31.1

- **Floating rail: subtler collapsed handle.** When collapsed, the rail is now a slim, **translucent
  teal tab** (no "Y" logo) that barely covers the page; it turns **solid tosca and a touch wider on
  hover** (and while open). Much less intrusive than the previous solid nub.

## 1.31.0

- **New: Floating rail (edge sidebar launcher).** A collapsible action rail pinned to the page edge —
  like an Android edge sidebar — with one-click shortcuts to the on-page tools: **Screenshot area,
  Translate selection, Fill form, Inspect font, Dark mode, Unlock copy, Inspect & edit**. No popup or
  right-click menu needed.
  - Fully isolated in a **Shadow DOM** (page CSS can't touch it, and it can't leak into the page).
    **Drag** the handle to move it up/down, **flip** it to the other edge, **collapse** it to a small
    nub, or **hide it per-site** (×). Position/open state persist across pages; it auto-hides in
    fullscreen and stays out of screenshots.
  - Toggle it on under **Tools → Inspect & fill → Floating rail**. Like the selection helper, it needs
    the all-sites permission (asked once via a button) to run on pages — **no new manifest permission**.
  - Each action is run by the service worker injecting the same content script the context menu /
    shortcuts already use, so behaviour is identical (toggling tools flip off on a second click).

## 1.30.2

- **Ping now runs in the background.** The latency loop moved from the popup into the **service
  worker**, so it keeps pinging after you **close the popup** or **switch tabs** — reopen the popup
  and the live sparkline/stats pick up where they are. Stop ends it.
  - State lives in `chrome.storage.session`, so it **survives the service worker being suspended**
    (a 30s `alarms` heartbeat + resume-on-wake restart the loop) but is **cleared on a full browser
    restart** — no zombie pinger. The popup is now just a view that reads that buffer live.
  - New permission: **`alarms`** (benign — no host/data access; it's only the keep-alive heartbeat).
  - Same honest limit as before: browsers can't do ICMP, so each sample is an HTTPS round-trip.

## 1.30.1

- **UI: split the overloaded Page tab into Page + a new Tools tab.** The Page tab had grown to ~12
  cards; it now keeps the page-view actions (**Screenshot**, **Device mode**, **Clear & reload**,
  **Dark mode**, **Translate**, **Color picker**), and the developer/inspection tools move to a new
  **Tools** tab: **Inspect & fill** (Fill form · Font · Edit · Unlock, as a compact icon grid, with
  the *keep existing values* and *on-page helper pill* options), **Tech profiler**, **Performance**,
  **Domain info**, **Ping**, **Dev converter**.
- **Compacted the cards** — one primary action per card, four one-shot inspect actions folded into a
  2×2 icon grid, and the long explanatory paragraphs (device-mode caveats, performance/ping notes)
  moved into hover **tooltips** instead of on-screen prose. No behaviour or feature removed; every
  control keeps its id, so all wiring is unchanged.
- **Saved sites: confirm before clearing a site.** The **×** on a Sites row (which wipes that
  domain's cookie access, auto-redact, ad/tracker-block and popup rules at once) now asks for
  confirmation first.

## 1.30.0

- **New tool: Ping (latency)** (Page tab) — enter a host/URL (or leave blank for the current tab),
  **Start**, and watch a live **sparkline** with **min / avg / max / jitter** and **% loss**, plus a
  one-shot `navigator.connection` summary. Runs entirely in the popup, **no new permission**.
  - **Honest limit (stated in the UI):** browsers can't send ICMP and MV3 has no raw sockets, so this
    measures **HTTP round-trip** (a `no-cors` fetch, timed) — it reads *higher* than cmd `ping` and only
    works against HTTPS hosts. Good for relative/trend latency, not for matching `ping`.
  - `ping-core.js` (pure, Node-tested): target normalization + min/avg/max/jitter/loss stats.

## 1.29.0

- **New tool: Domain info** (Page tab) — **Check this domain** looks up the current site: **registrar +
  domain age + expiry** (RDAP), **DNS records** (A / MX / NS via DNS-over-HTTPS), an **HTTP
  security-header grade** (HSTS/CSP/XFO/… from the page's own response), and a **popularity rank**
  (Tranco). Optional **authority score** if you add a free **Open PageRank** key.
  - **Free & keyless core**, **no new permission** — third-party APIs are reached via their CORS
    (best-effort; a source that blocks the extension just shows "unavailable"), and the security headers
    come from the `activeTab` fetch. `domain-core.js` (pure, Node-tested) does all the parsing.
  - **Honest:** **DA/PA are Moz-proprietary and paid** — not available free; the free stand-ins are the
    Tranco rank and (with your key) Open PageRank's 0–10 score.

## 1.28.0

- **New tool: Dev converter** (Page tab) — a compact one-box converter for everyday dev chores, all
  in-popup, **no new permission**: **JWT decode** (header + payload pretty-printed, time claims
  humanized, expiry status — *decode only, signature not verified*), **JSON** format / minify, **Base64**
  encode / decode (UTF-8 safe, accepts base64url), and **URL** encode / decode. Pick an operation, paste
  into the box, output updates live with a Copy button.
  - `devtools-core.js` (pure, Node-tested) holds all the converters.
  - Follow-ups noted: a QR-code-for-URL tool (needs a bundled generator lib) and a localStorage/
    sessionStorage viewer-editor (a bigger content-script round-trip).

## 1.27.2

- **Fix: Performance test — FCP/LCP missing on the Mobile (throttled) run.** A client-rendered SPA
  paints its content *after* the old fixed 1.5s collection window under Slow-4G + 4× CPU, so FCP/LCP
  came back blank. The collector now uses an **adaptive window** — it waits until FCP is present and LCP
  has settled (or a hard 8s cap) — so late paints are captured. Desktop was unaffected.

## 1.27.1

- **New tool: Performance test (GTmetrix / Lighthouse-style).** **Test · Mobile** and **Test · Desktop**
  (Page tab) run a real **lab test**: they attach the debugger, apply a profile, **cold-reload** the page
  (ignore cache), and measure the fresh load — **FCP, LCP, CLS**, worst interaction, **TTFB** and load
  timing, each coloured good / needs-improvement / poor against the current Web Vitals thresholds, with a
  DNS/TCP/TLS phase breakdown and the slowest + heaviest resources.
  - **Mobile** = device emulation + **Slow-4G** network + **4× CPU** throttle (Lighthouse-mobile style);
    **Desktop** = unthrottled. (Reuses the Device-mode presets for the mobile profile.)
  - Metrics are read from the browser's **Performance APIs** — no Lighthouse, **no third-party library**
    (hand-rolled, in keeping with the no-build ethos). `perf-core.js` (pure, Node-tested) holds the
    thresholds/rating, the **CLS session-window algorithm**, and navigation/resource summarizers;
    `perf.js` (the collector) keeps a byte-identical inline copy.
  - **No new permission** (reuses the `debugger` the screenshot/Device-mode already use). The test shows
    Chrome's "started debugging this browser" bar and **reloads the page** (stop Device mode first).
    One lab run — numbers vary between runs; not Google's field (CrUX) data.

## 1.26.2

- **Tech profiler — multi-node DOM matching + de-duplication** (from a second comparison pass against
  Wappalyzer):
  - DOM patterns on **generic selectors** are now tested against **all matching nodes** (capped), not
    just the first — so e.g. **Font Awesome** (`[class*='fa']`, where the real `<i class="fa-user">` is
    rarely the first match) and other icon/link-based detections are caught.
  - **De-duplicate** dataset naming variants that slugify the same (e.g. "LiteSpeed Cache" /
    "Litespeed Cache") so each technology is listed once.
  - Known remaining gap vs Wappalyzer: libraries with no distinct fingerprint in the open dataset when
    bundled (e.g. **TanStack** on a bundled SPA build) — Wappalyzer's proprietary data has extra
    signals the open dataset lacks.

## 1.26.1

- **Tech profiler — much better detection on modern SPAs** (after real-world testing found it caught
  fewer than Wappalyzer):
  - **CSS fingerprints** — the probe now collects same-origin stylesheet + inline `<style>` text, so
    CSS-variable signatures match: **Tailwind CSS** (`--tw-*`), **Radix UI** (`--radix-*`),
    **shadcn/ui** (`--destructive-foreground`), and many more.
  - **Response headers** — a short best-effort background fetch reads the page's response headers
    (credentials omitted), enabling **Cloudflare**, **HSTS**, **HTTP/3**, server and other
    infrastructure detections that need headers.
  - **Built-in detectors for bundled SPA frameworks** the open dataset's legacy patterns miss on
    modern Vite/React-18 builds: **React** (fiber keys), **Next.js**, **Nuxt.js**, **Vue.js**,
    **Angular**, **Remix**, **Svelte**. Reported with the dataset's own categories/icons.
  - **`requires` / `requiresCategory` support** — conditional technologies (e.g. Radix UI, which
    requires a UI framework) are now evaluated once their prerequisite is detected, instead of being
    dropped. ~790 more technologies become detectable.

## 1.26.0

- **New tool: Tech profiler (identify web technologies).** A **Identify technologies** button (Page
  tab) scans the active page and lists the frameworks, libraries, CMS, analytics, CDNs, servers and
  other technologies it's built with — grouped by category, with versions where detectable. Wappalyzer-
  style, but an independent engine.
  - **Data:** the community open-source **webappanalyzer** fingerprint dataset (~7.7k technologies,
    **GPL-3.0**), bundled under `tech-data/` with its LICENSE + attribution (`tech-data/NOTICE.md`).
    *Not* Wappalyzer's proprietary dataset.
  - **Engine:** `tech-core.js` (pure, Node-tested) — a reimplementation of the matching algorithm
    (regex patterns with `\;version`/`\;confidence`, `implies`/`excludes`, category priority). The
    service worker loads + caches the dataset; a **MAIN-world probe** collects page signals (url,
    scriptSrc, inline scripts, meta, cookies, **js globals**, **dom** selectors/properties) so SPA
    frameworks (React/Vue/etc.) are caught, not just script URLs.
  - **No new permission** (uses `scripting` + activeTab). Scans only when you click the button.
  - **v1 limits:** no response-header/DNS/CSS detection (would need `webRequest`); technologies gated
    behind `requires`/`requiresCategory` are skipped.

## 1.25.1

- **Unified icon badge counter.** The network ad/tracker badge and the popup-blocker badge used to
  **overwrite each other** on the toolbar icon (and cosmetic hides weren't counted at all). They're now
  one per-tab number that **sums all three**: network requests blocked + elements hidden (cosmetic
  filter / element blocker) + popups blocked — so it reads like other ad blockers. One slate colour,
  resets on navigation. The cosmetic content script reports its hidden-element count to the background;
  the network slice stays best-effort (active tab, rate-limited by `getMatchedRules`), cosmetic/popup
  are exact per-tab.

## 1.25.0

- **Translate: full-page (bilingual) mode.** Alongside the selection tooltip, there's now a
  **Translate full page** button (Page tab, and right-click → "Translate full page"). It groups the
  page's visible text by block, sends it all to the background in **one batched request**, and inserts
  each translation **beneath the original** (bilingual — you keep both), to the target language from
  the Translate picker. Click again (or Esc) to undo — every inserted node is removed.
  - The background translates the batch with a **concurrency pool + backoff + de-duplication**, since
    the free endpoint rate-limits under bulk. **Best-effort:** on a big page some blocks may fail
    (rate limit) and are left untranslated; the toast reports how many.
  - Skips scripts/styles/editable fields/`<svg>`; caps work on very large pages. `translate-core.js`
    gains a Node-tested `isTranslatableText` (skips numbers/punctuation/URLs/too-short); the content
    script keeps a byte-identical inline copy.
  - **Note on quality:** this uses the same free Google endpoint as the selection tooltip and Chrome's
    built-in translate. A pluggable higher-quality provider (bring-your-own-key) is a separate,
    later step.

## 1.24.0

- **Dark mode rebuilt — Dark Reader-style "Dynamic" engine (no more colour-flipping).** The old mode
  was `filter: invert(1) hue-rotate(180deg)`, which flips photos and brand colours ("kebalik"). The
  new default **Dynamic** engine walks the page and **remaps each element's colours** — it flips
  *lightness* while keeping hue/saturation, so a white card becomes dark, dark text becomes light, and
  a light-blue panel stays blue (just dark). **Images, video and canvas are never touched**, so
  nothing gets inverted. A `MutationObserver` re-processes content added later, and `color-scheme: dark`
  fixes form controls and scrollbars for free.
  - **Engine picker** in the popup (Page tab): **Dynamic** (default) or **Filter** (the old invert,
    kept as a fallback for the sites where the dynamic walk misbehaves — same choice Dark Reader
    offers). Switching re-applies immediately if dark mode is already on.
  - Still skips sites that **already have their own dark theme** (no double-darkening), still a per-tab
    on-demand toggle (click again to restore — teardown restores every element's original colours).
  - `darkmode-core.js` gains pure, Node-tested HSL helpers (`rgbToHsl`/`hslToRgb`/`parseRgba`/
    `darkenBackground`/`lightenText`/`adjustBorder`); `darkmode.js` keeps a byte-identical inline copy.
  - **Known limits (v1):** CSS gradients and background-image artwork aren't remapped; inline `<svg>`
    colours are left as-is; very large pages take a moment on the first pass.

## 1.23.0

- **New tool: Device mode (responsive / mobile simulation).** Emulate a phone or tablet on the active
  tab — viewport size, device pixel ratio, touch and user-agent — straight from the popup (Page tab).
  A curated catalogue of 14 presets (iPhone SE/13/15 Pro/15 Pro Max, Pixel 7/8 Pro, Galaxy S23/S23
  Ultra, Surface Duo, iPad Mini/Air/Pro 11″/Pro 12.9″, Galaxy Tab S9) plus **Responsive (custom)**
  with manual width × height × DPR, and a **Rotate** button.
  - **Why CDP, not an iframe simulator.** It drives Chrome's own emulation engine
    (`chrome.debugger` → `Emulation.setDeviceMetricsOverride` / `setUserAgentOverride` /
    `setTouchEmulationEnabled`) on the **real tab** — reusing the debugger plumbing already used for
    full-page screenshots, and **needing no new permissions**. The real tab keeps the site's own
    first-party cookies, so **logged-in SPA dashboards stay logged in**, and there is no stripping of
    `X-Frame-Options`/CSP. Emulated metrics/DPR/touch are **real**, not faked.
  - **Synergy:** with device mode on, the existing Screenshot (Area / Screen / Full page) captures the
    **emulated** viewport for free — full-page capture reuses the device-mode debugger session instead
    of fighting it.
  - **Android presets** carry coherent Client Hints (brands keyed to the running Chrome, platform,
    model); the UA's Chrome version is patched to the live browser at apply time. **iOS presets** send
    no Client Hints (as real Safari doesn't). **Responsive (custom)** keeps the real desktop UA.
  - **Honest limits (shown in the UI):** Chrome's yellow “started debugging this browser” bar is
    visible while on; there's **no decorative phone bezel** and **no side-by-side**; and DevTools can't
    be opened on the same tab while device mode is active. Opening DevTools, closing the tab, or
    clicking **Stop** turns it off and restores the page.

## 1.22.3

- **YouTube ad removal — adopted the durable core from AdBlocker Ultimate (AdGuard) & Ghostery (uBO).**
  Studied both extensions' real source; both strip the player's ad descriptors (`adPlacements` /
  `playerAds` / `adSlots`) wherever the response arrives, rather than blocking bytes. YoshTool's
  `youtube-ads` scriptlet now covers all four paths they do: the **inline literal** on refresh
  (property trap on `ytInitialPlayerResponse` *and* `playerResponse` — equivalent to their `set-constant`
  chain-trap), **`JSON.parse`**, **`fetch().json()`**, and now the **XHR `responseText`/`response`**
  path (the main gap vs theirs). Plus a `google_ad_status=1` **anti-nag** to defuse one ad-block
  detection path. **Honest limits (unchanged):** server-side-stitched ads (SSAP) have no descriptor to
  prune and can't be removed client-side; YouTube's enforcement scriptlets churn weekly (we ship the
  stable core, not the daily cat-and-mouse); updates ship with releases (MV3 forbids remote code).

## 1.22.2

- **Fix: cosmetic filtering silently failed on strict-CSP sites (e.g. YouTube).** The content script
  fetched `rule_resources/cosmetics.json` itself, which Chrome blocks on sites with a strict
  `connect-src` CSP ("Unsafe attempt to load URL … from frame"). The bundled hide list is now fetched
  by the **service worker** (not subject to page CSP) and the content script requests just this host's
  selectors over messaging — so cosmetic hiding works on YouTube etc. and the error-log noise is gone.
- **YouTube: best-effort video-ad removal via a dedicated scriptlet.** Strips ad metadata
  (`adPlacements`/`playerAds`/`adSlots`/`importantForAds`) from the player response. Crucially it
  installs a **property trap** on `window.ytInitialPlayerResponse` (at `document_start`, before
  YouTube's inline script) so the **page-refresh** pre-roll is caught — the generic `json-prune`
  (JSON.parse / Response.json hooks) only caught SPA navigations, which is why a refresh still showed
  ads. Keeps the parse/fetch hooks for in-app navigation. Requires the **Anti-adblock scriptlets**
  toggle. **Honest caveat:** YouTube changes this often and some ads are server-stitched (not removable
  client-side); updates ship with releases (MV3 forbids remote code); an "ad blocker detected" nag may
  appear. Narrows the gap vs uBO/Ghostery/AdBlocker Ultimate — not guaranteed parity.

## 1.22.1

- **Show passwords is now an in-field eye, not a popup button.** When the Selection helper is on and
  you focus a password field, a small **show/hide eye** appears just outside the field's top-right
  corner (the same pill used for Fill — so it clears the site's label and any password-manager icon
  like Bitwarden). Click it to reveal/hide that field; it re-masks automatically when the field loses
  focus. The popup "Show passwords" button is removed. (A keyboard-only "reveal all fields on the
  page" command remains, unbound by default, at `chrome://extensions/shortcuts`.)

## 1.22.0

- **Inspect & edit (Page tools)** — a DevTools-lite tool: click an element to inspect and edit it live
  — rename/retype its **text** (in place, via `contenteditable=plaintext-only`), edit/add/remove its
  **attributes**, edit its **inline style**, **duplicate** or **delete** it, and copy its text /
  selector / outerHTML. Plus an **"Edit all text"** toggle (`document.designMode`) to fix any text on
  the page. Changes are your **local view only and reset on reload** (same as DevTools); to hide an
  element for good use the element blocker, to remove once use Zap. The toolbar renders in a Shadow
  DOM so the page can't restyle it; Esc exits (or ends text editing).
- **Show passwords (Page tools)** — reveals password fields on pages that don't offer a show/hide
  button (Chrome, unlike Edge, has no built-in reveal on page fields). Flips every visible
  `input[type=password]` to text (and back — click again to hide), across all frames and open shadow
  roots, and **auto-hides on submit / navigation**. The password value is never read, stored, or
  logged. On-demand only (`activeTab`); no extra permission.
- Optional shortcuts `edit-page` / `reveal-password` (set them at `chrome://extensions/shortcuts`).

## 1.21.4

- **Element blocker — Block now reliably survives reload (really this time).** Saved **plain** picker
  rules are applied by the service worker as **USER-origin CSS** (`scripting.insertCSS`) on every page
  load. USER-origin `!important` beats the page's own author styles, and this path doesn't depend on
  the cosmetic content script's registration or its `cosmetics.json` fetch succeeding — which is what
  was failing before. Procedural rules (`:has-text`/`:upward`/…) still run via `adblock-cosmetic.js`.
- **Element picker/zapper — consistent UI on every site.** The toolbars now render inside a **Shadow
  DOM**, so a page's own form CSS (e.g. a WordPress theme's `input{…!important}`) can no longer mangle
  the Expand slider, selector box, or buttons. The picker looks identical across pages now.

## 1.21.3

- **Element blocker — Block now actually persists on reload (was behaving like Zap).** The cosmetic
  content script fetched the bundled `cosmetics.json` first and aborted the whole run if that fetch
  failed — and on sites with a strict `connect-src` CSP, a content-script fetch of the extension
  resource is blocked, so the user's own saved rules never got applied. Storage is now read first and
  user rules are applied independently; the bundled list is fetched in its own try/catch and simply
  skipped if blocked. Saved blocks re-apply at `document_start` on every reload, as intended.
- **Element picker — much cleaner, more consistent selectors.** The generator no longer emits a
  bloated 7-class fragment (e.g. `article.entry.content-bg.single-entry.page.type-page.status-publish.hentry`)
  or a long direct-child chain. Each fragment now uses the tag plus at most the **two rarest** (most
  distinctive) stable classes, and the selector anchors on the nearest strong ancestor with a
  descendant combinator (e.g. `#main h2.entry-title`, `section.bg-gradient-hero.overflow-hidden`) —
  short, unique, and consistent across pages.

## 1.21.2

- **Element picker/zapper — cleaner UI, English throughout.** Redesigned the in-page picker toolbar
  (and the zapper hint bar) along the lines of AdGuard Assistant / AdBlocker Ultimate: a titled card
  with an icon, a match-count pill, a close ✕, roomier spacing, a monospace selector field, a labelled
  "Expand" slider, and a clear Preview (ghost) / Block (primary) action pair. The "Match by its text"
  field is now hidden until you tick the box (no more prefilled wall of page text). All picker/zapper
  UI text is in English (the in-page rules and UI are English; only the README has an Indonesian
  version).

## 1.21.1

- **Element picker — Preview (Pratinjau) before you block.** The picker toolbar now has a Preview
  toggle: it temporarily hides the matched elements so you see the page *without* them (outlines are
  hidden during preview), then restores on "Akhiri pratinjau". The preview tracks the current
  selector (slider / text / manual edits), is undone automatically on Cancel/Esc, and is cleared just
  before Block so the saved rule re-hides cleanly. Same try-before-you-commit flow as AdGuard
  Assistant / AdBlocker Ultimate.

## 1.21.0

- **Element blocker — point-and-click to hide elements the filters miss.** New in the Protect tab:
  - **Zap once** — hover-highlight any element and click to remove it from the page. One-shot, nothing
    saved; includes a scroll-unlock fix so removing a modal/overlay doesn't leave the page locked.
    Works via `activeTab` — no extra permission needed.
  - **Block an element…** — pick an element, then broaden to a parent (slider), optionally match by
    its text, see a **live match count + highlight**, and Block. The rule is saved per-site
    (`userCosmetics` in storage) and re-applied at `document_start` on every reload by the existing
    cosmetic engine. Needs the all-sites permission (shared with the other on-every-page features).
  - Generated selectors **ignore randomized/hashed class names** (`css-1a2b3c`, `sc-…`, anything with
    a digit) and `id`s, so a block on a judol/CSS-in-JS ad survives reloads. Refinements compile to the
    same `:has-text` / `:upward` grammar the engine already understands.
  - Saved blocks are listed per-site in the Element blocker card with a remove (×) button.
  - Optional keyboard shortcuts `pick-element` / `zap-element` (set them at
    `chrome://extensions/shortcuts`).
- Research write-up: `docs/element-picker-research.md`.

## 1.20.5

- **Selection pill no longer covers its own result for short text.** When translating or checking the
  font of a short selection (e.g. the single word "overview"), the action pill — anchored at the
  selection end — landed on top of the result card — anchored at the selection start — hiding it. The
  result tip now positions itself clear of the pill, dropping just below it when they would overlap
  (flipping above only if there's no room), so Translate/Font output is always fully visible. Wide
  selections, where the two anchors are already far apart, are unaffected.

## 1.20.4

- **Fill-form pill — moved to the field's top-right corner, outside the input.** Instead of sitting
  inside the field (where it stacked on a password-manager icon), the two-button pill now hovers just
  above the focused field, right-aligned — clear of both the label (top-left) and any PM icon
  (inside-right). Flips just below the field only when there's no room above.

## 1.20.3

- **Fill-form pill — two actions + no longer collides with password managers.** The in-field pill now
  offers **Fill this field** (fills only the focused input) and **Fill the whole form** (the previous
  behaviour). It's also shifted ~30px in from the right edge so it no longer overlaps a
  password-manager icon (Bitwarden, etc.) sitting at the far-right inside the field. Single-field fill
  is driven by a marker attribute the content script sets; `filler.js` fills only that field (ignoring
  "keep existing values").

## 1.20.2

- **Selection helper — "Fill form" pill moved inside the field.** The form-field Fill pill now sits
  at the right edge *inside* the focused input (like a password-manager icon) instead of floating
  above it, so it no longer covers the field's label. Vertically centered in short inputs, near the
  top on tall textareas. (The selection Translate/Font pill is unchanged.)

## 1.20.1

- **Cookie-banner auto-reject — wider coverage.** Added more per-CMP "reject all" selectors
  (Sourcepoint, Iubenda, Klaro, tarteaucitron, Termly, TrustArc, Google Funding Choices
  "Do not consent", generic `aria-label="Decline"`) and more reject labels (`do not consent`,
  `do not sell`, `no thanks`, Indonesian `menolak`). The feature already clicks the banner's real
  reject button (operating the CMP to opt out, not just hiding it); this just reaches more banners.

## 1.20.0

- **Tracking-parameter stripping (new).** New **"Strip tracking parameters"** toggle in Protect →
  all-sites features removes tracking query params (`utm_*`, `fbclid`, `gclid`, `msclkid`, `igshid`,
  `mc_eid`, and ~40 more) from top-frame navigations via a `declarativeNetRequest` `removeParams`
  rule. Only on `main_frame` (never touches API/subresource requests), gated behind the all-sites
  permission (DNR redirect needs host access), and allowlisted sites are exempt. Static ruleset
  `rule_resources/dnr-paramstrip.json`.

## 1.19.2

- **Element hiding — ABPindo (Indonesian/judol) coverage.** Merged the cosmetic rules from the
  **ABPindo** regional filter list into `cosmetics.json` (+4,376 generic, +2,306 domain-specific
  selectors, incl. procedural ones), adding element-hiding coverage for Indonesian sites and the
  pirate-stream/anime/judol ad placements EasyList misses. Every added plain selector is validated
  in a headless browser so an invalid one can't break hiding; unsupported extended/scriptlet rules
  are dropped. Reproducible via `scripts/build-cosmetics.mjs`.
- **Cosmetic engine now honors `domain.*` keys** (a rule applies on any TLD) — useful for the
  rotating-TLD pirate/anime sites ABPindo targets. Added `test/adblock-cosmetic.test.js`.

## 1.19.1

- **Element hiding — procedural (Extended-CSS) selectors.** The cosmetic filter now understands
  uBO/AdGuard "#?#"-style procedural selectors that plain CSS can't express, so it can hide ad
  containers that use randomized/obfuscated class names. Supported: `:has-text`, `:min-text-length`,
  `:matches-css`, `:matches-attr`, `:upward` (native `:has()` stays a plain CSS rule). Plain
  selectors are still one fast `<style>`; procedural ones are evaluated in JS and re-applied on DOM
  mutations. No new toggle — it rides the existing "Hide ad elements" feature. Pure parser
  (`adblock-procedural-core.js`) is Node-tested; the content script keeps a byte-identical inline copy.
  (Prepares the cosmetic pipeline to absorb procedural rules from regional lists like ABPindo.)

## 1.19.0

- **Ad blocker — anti-adblock scriptlets (new).** Adds a MAIN-world scriptlet engine that runs small
  "surgical" fixes at `document_start` to defuse JS-state anti-adblock detectors (FuckAdBlock /
  BlockAdBlock family) before the page's own scripts run — the one counter to script-based anti-adblock
  that MV3 still allows. New **"Anti-adblock scriptlets"** toggle in Protect → all-sites features
  (needs the all-sites permission, like element hiding / auto-reject). Ships a safe generic defuser set;
  the scriptlet code is bundled (updatable only via release, per MV3's remote-code ban), with a growable
  per-host rule table. Supported scriptlets: `set-constant`, `abort-on-property-read`, `json-prune`,
  `nowebrtc`. Pure matching logic (`adblock-scriptlets-core.js`) is Node-tested; the content script
  keeps a byte-identical inline copy.

## 1.18.5

- **Popup blocker — the notification bar is no longer misplaced for popups blocked inside an
  iframe.** The blocker runs in every frame, and a `position:fixed` bar drawn inside a sub-frame
  anchors to that frame's box, not the page — so a popup blocked in e.g. Gmail's Google-apps iframe
  made the bar appear stuck under that card instead of the bottom-right corner. The bar is now drawn
  **only in the top frame**: a sub-frame relays the block through the background
  (`pb-subframe-blocked` → `pb-show-remote`) and the top frame shows the bar in the real viewport
  corner. Allow/Trust for a relayed popup open the URL in a tab (no in-page replay across frames);
  Block/Background/Redirect/Disable work as before.

## 1.18.4

- **Selection helper — the pill auto-hides and is smaller.** The Translate/Font pill now fades out
  after ~3s if you don't use it, so text selected just to copy, document or screenshot it isn't left
  with a toolbar sitting over it (and it won't sneak into a screenshot taken a moment later).
  Hovering the pill keeps it up; it hides shortly after the cursor leaves; opening Translate/Font
  cancels the timer. The pill itself is a touch smaller. The form-field "Fill" pill is unchanged
  (it stays while the field is focused).

## 1.18.3

- **Selection helper — the pill no longer covers a site's own selection toolbar.** It now anchors
  to the **end of the selection** (where the drag finished) and sits **just below** it, instead of
  fixed above-left. Native selection toolbars (ChatGPT's "Ask ChatGPT", Claude's "Reply", etc.)
  appear centered *above* the text, so the pill stays clear of them; it flips above only when
  there's no room below, and keeps following the selection on scroll. The form-field "Fill" pill
  keeps its above-the-field placement.

## 1.18.2

- **Sites tab — "?" help tooltip.** Added a small `?` info dot next to the Sites intro that explains
  what each option does: **Cookies**, **No-block**, **Redact** and the **Popups** modes
  (Default / Trusted / Off).

## 1.18.1

- **Sites tab — per-domain matrix (phase 2 of the redesign).** The four separate exception lists
  are now one table: **one row per domain** with chip-toggles for **Cookies**, **No-block** and
  **Redact**, plus a **Popups** dropdown (Default / Trusted / Off). The current tab's domain sits
  in a **This site** card at the top — toggle a chip to apply it; every other domain with a setting
  appears under **Saved sites**, each with a **×** to clear all of its settings at once.
- Rows are built from the union of the cookie-allowed, ad-block-excluded, auto-redact and popup
  trusted/disabled lists, so one place now manages every per-site exception. Cookie/Redact chips
  still request that domain's host permission on toggle (the click is the user gesture); a chip
  shown as listed-but-not-granted means the permission was revoked. Removed the now-dead per-list
  renderers. No new permissions.

## 1.18.0

- **Popup redesign — 5 tabs → 4, less clutter (phase 1 of 2).** Reworked the layout so similar
  features sit together and long descriptions move into hover tooltips:
  - **Page** — everything that acts on the current tab: Screenshot, Clear & reload, Page tools
    (dark mode, unlock copy, inspect font, selection helper), Translate, Fill form, Color picker.
  - **Protect** — Ad & tracker blocker, the all-sites features, and the Auto-redact master toggle.
  - **Cookies** — Export, Import, and **Login sessions** (merged in from the old Sessions tab).
  - **Sites** — one home for every per-domain exception: cookie-allowed domains, ad-block
    exclusions, auto-redact domains, and popup trusted/disabled lists.
- **One all-sites permission unlocks everything.** Replaced the three separate “Enable… (needs
  all-sites)” buttons (element hiding, cookie-banner auto-reject, popup blocker) with a single
  **Unlock all-sites features** button; once granted, each feature is a plain checkbox.
- **Collapsible “Advanced” sections** keep the extended blocklist and popup-blocker options tucked
  away until needed, and most explanatory sentences are now tooltips on the card titles/controls.
- No new permissions; all element IDs and behaviour preserved. (Phase 2 will fold the four Sites
  lists into a single per-domain matrix.)

## 1.17.4

- **Full-page screenshot fix — refined after validating on the real sites (via an MCP-driven
  browser).** Dropped the viewport resize (`setDeviceMetricsOverride`) introduced in v1.17.3: it
  balloons `vh`-sized sections (e.g. superadblocktest.com's `100vh` hero) so only the top is
  captured. The capture now relies on flattening inner scroll containers + `captureBeyondViewport`
  alone (the Puppeteer/Playwright approach). Verified on the actual pages — obfusgated (content in an
  inner-scroll `<main>`): 885px → **5857px full**; superadblocktest (vh sections): **full 5337px**. (#23)

## 1.17.3

- **Fix: full-page screenshot captured only the first screen on some sites.** On pages whose
  scrollable content lives in an inner `overflow:auto`/`scroll` container (common in SPA/flex
  layouts — e.g. the ad-block test sites), `window.scrollBy` couldn't scroll it and
  `scrollHeight`/`cssContentSize` reported only the viewport, so the capture got one screen. The
  full-page path now temporarily **flattens inner scroll containers** into normal document flow
  before measuring, takes the **larger of `cssContentSize` and live `scrollHeight`**, waits longer
  for lazy content to paint, and adds **`captureBeyondViewport`**, then restores the page. Root
  cause reproduced and the fix verified via CDP (inner-scroll test page: before = one viewport,
  after = full page). (#23)

## 1.17.2

- **Ad blocker — second batch of curated tracker blocks (+61).** Covers the remaining reachable
  pure-tracker endpoints from the test lists: Yahoo, Yandex, Unity Ads, Amazon ad buckets, Apple ad
  services, Microsoft/MSN telemetry, Roku, product-analytics SaaS (PostHog, Datadog RUM, Rudderstack,
  Snowplow), fingerprint/attribution (FingerprintJS, Branch, UID2), and more OEM telemetry. Same
  safety rule — functional/widget/video-player/SDK/consent hosts stay reachable on purpose. Curated
  additions now ~108 total (`rule_resources/extra-tracker-domains.txt`).

## 1.17.1

- **Ad blocker — cover well-known social / OEM / video trackers.** Added 47 broad block rules (in the
  base tracker list) for pure tracking endpoints the source lists missed or matched only narrowly:
  Facebook pixels (`tr`/`pixel`/`an.facebook.com`), X/Twitter, Reddit, TikTok, Quora, Pinterest, VK,
  Mail.ru, Snapchat trackers, mobile-OEM telemetry (Realme/Oppo/Huawei/Xiaomi/Samsung/LG/Vivo), and a
  few video ad trackers. **Deliberately left reachable** (blocking breaks sites): the Facebook-login
  SDK (`connect.facebook.net`/`graph.facebook.com`), Instagram API, video-player SDKs (IMA/DAI), and
  consent CMPs (handled by auto-reject instead). Curated list: `rule_resources/extra-tracker-domains.txt`.

## 1.17.0

- **Ad & tracker blocker — Extended blocklist (optional, downloadable & updatable).** A new toggle in
  the blocker card applies a curated **~25,000-rule** supplementary pack (ad/tracker domains the lean
  base misses — mobile telemetry, analytics SaaS, more ad networks) on top of the static base. Since
  MV3 can't add static rulesets at runtime and caps dynamic rules at ~30k, it's applied as **dynamic
  rules** and can be refreshed with **Update now** — fetched fresh from the repo with a **bundled
  fallback** (works offline / before the branch lands on `main`). No new permission (dynamic block
  rules need none). New pure helper `prepareExtendedRules` (+ tests). Data in
  `rule_resources/extended-blocklist.json`; attribution in `rule_resources/NOTICE.md`.

## 1.16.1

- **Ad blocker — more effective blocking (optimization of the bundled list).** Removed ~303
  "global" allow-exceptions (no site scope, not first-party) carried over from the source filter
  list. These had very high priority and were **un-blocking** third-party ad/tracker requests
  everywhere (e.g. `doubleclick.net` video-ad paths), so known ad domains leaked through *despite*
  having block rules. Site-specific and first-party exceptions are kept (targeted anti-breakage).
  Same lean list (~6 MB), but it now blocks noticeably more; use the per-site allowlist if a site
  misbehaves.

## 1.16.0

- **Ad & tracker blocker — cookie-banner auto-reject + blocked-count badge (Fase 4).**
  - **Auto-reject cookie banners** (opt-in, needs all-sites) — a content script that auto-clicks
    "reject all" on common consent CMPs (OneTrust, Cookiebot, Didomi, Usercentrics, Osano,
    Complianz, CookieYes, Cookie-Script, …) plus a conservative generic fallback (a reject-labelled
    button inside a cookie/consent/GDPR container). Watches for late-loading banners and respects
    the per-site allowlist. New pure helper `adblock-consent-core.js` (`isRejectText`) + a
    byte-identical inline copy in the content script `adblock-consent.js` + tests.
  - **Blocked-count badge** — the toolbar icon shows a rough count of blocked/matched requests for
    the active tab (via `declarativeNetRequest.getMatchedRules`, `declarativeNetRequestFeedback`
    permission). Best-effort: MV3 rate-limits this, so it updates only for the active tab and
    degrades silently.

## 1.15.0

- **Ad & tracker blocker — redirect stubs (Fase 3)** — once the all-sites permission is granted
  (via element hiding), the blocker **redirects** certain blocked scripts (analytics, ad SDKs such
  as google-ima, etc.) to **neutered stubs** instead of blocking them outright, so pages that call
  into those scripts don't throw errors / break layout. Ships 48 stub resources
  (`rule_resources/redirects/`) + a 916-rule `dnr-redirect` ruleset derived from the Ghostery
  extension. Enabled automatically alongside the network blocker when all-sites access exists (DNR
  `redirect` needs host permission, unlike `block`), so there's no extra toggle. Revoking the
  permission turns it back off.

## 1.14.0

- **Ad & tracker blocker — element hiding (cosmetic, Fase 2)** — on top of the network blocker,
  an opt-in **"Hide ad elements"** mode that removes leftover ad boxes/placeholders the network
  layer can't (a first-party container, an empty slot) by injecting a `display:none` stylesheet.
  Uses **EasyList** cosmetic filters (generic ~13.6k selectors + per-domain ~14.6k across ~6.9k
  domains), every selector **validated in real Chromium** at build time so one bad selector can't
  break the rest. Element hiding runs a content script on every page, so it needs the **all-sites
  permission** — asked via a button (**Enable element hiding**), not at install. It respects the
  same per-site allowlist as the network blocker (**Don't block on this site** also stops hiding).
  New pure module `adblock-cosmetic-core.js` (+ byte-identical inline copy in `adblock-cosmetic.js`,
  + tests). Data in `rule_resources/cosmetics.json` (`rule_resources/NOTICE.md` for attribution).

## 1.13.0

- **Ad & tracker blocker (new — Tools tab)** — blocks ad and tracker **network requests** using
  Chrome's `declarativeNetRequest` with two static rulesets (ads ~17.7k rules, trackers ~14.1k
  rules), toggled independently with **Block ads** / **Block trackers**. **No host permission
  needed** — nothing is asked at install; the base blocker works with only the
  `declarativeNetRequest` permission (rulesets ship disabled and are enabled at runtime from your
  prefs). Per-site exception: **"Don't block on this site"** adds the active tab's host to an
  allowlist (a dynamic `allowAllRequests` rule). The rulesets are a block/allow-only subset derived
  from the open-source Ghostery extension / EasyList + EasyPrivacy — see
  `rule_resources/NOTICE.md`. Element-hiding (cosmetic) blocking, redirect stubs, and consent
  auto-reject are a separate opt-in phase — see `docs/adblock-tracker-research.md`.

## 1.12.0

- **Selection helper** — when you **select text** on a page, a small pill appears next to it with
  quick **🌐 Translate** and **🔤 Font** actions, so you don't need the right-click menu. Translate
  shows the selection's translation (uses your chosen target language + Copy); Font shows the
  selected text's actual font, size and weight. Opt-in via a checkbox in the Dev tab ("Selection
  helper"); enabling registers an all-sites content script and asks for the all-sites permission on
  first enable (shared with the popup blocker — no prompt if already granted). Turn it off and open
  tabs stop showing it; new tabs stop immediately. The pill **follows the selection while you
  scroll** and hides only once the selection is scrolled out of view. Focusing a **form field**
  (input/textarea in a real form) shows a **Fill form** icon in the same pill — one click fills
  the form with dummy data without opening the popup.
- **Popup-blocker bar:** removed a stray focus outline (showed as a box in the system accent color)
  on the "Disable on this site" link and the bar buttons.

## 1.11.1

- **Fix: right-click → YoshTool menu items no longer disappear.** The five tools (Fill form, Inspect
  fonts, Unlock copy & selection, Toggle dark mode, Translate selection) were declared for different
  contexts, so e.g. selecting text hid the page-only ones. They now all show in every context.
- **Popup UI — more compact & less wordy.** Dropped the long description paragraphs under each tool
  (they read as filler); the detail now lives in a hover **tooltip** on the control. The Dev tab's
  three single-button tools (font inspector, copy-unlock, dark mode) are merged into one **"Page
  tools"** card, and labels are shorter. Same for the Tools/Cookies/Allowlist/Sessions blurbs. No
  behavior change — every control and its ID is unchanged.

## 1.11.0

- **Translate** (new Dev-tab tool + right-click menu) — turn on translate mode, then **select text**
  on any page to get a translation tooltip (with the detected source language and a **Copy**
  button). Also works as **right-click → "Translate selection"**. Fully client-side, no server: the
  content script detects the selection and renders the tooltip, while the **background service
  worker** fetches the free, auth-free Google Translate web endpoint (a page can't — the endpoint
  sends no CORS headers — but the SW with host permission can). The **target language** is set from
  a dropdown in the popup (default Indonesian; ~15 languages), with automatic source detection.
  Adds one narrow host permission (`https://translate.googleapis.com/*`); no other new permission.
  The URL builder + response parser are Node-tested (`translate-core.js`), and providers are
  config-shaped so more can be added later. Note: the free endpoint is undocumented and can
  rate-limit (HTTP 429) under heavy use — fine for interactive selection, best-effort not
  guaranteed. On-device/offline translation, TTS and full-page inline mode are planned follow-ups.

## 1.10.0

- **Dark mode** (new Dev-tab tool + right-click menu) — a quick dark look via a page invert
  (`filter: invert(1) hue-rotate(180deg)`), **re-inverting images/video/canvas** so photos keep
  their colors. Before applying it **skips pages that are already dark** — background-color
  luminance plus dark-theme markup flags (`[data-theme="dark"]`, `.dark`, `color-scheme: dark`, …)
  — to avoid double-darkening. Toggle: click again (or the right-click "Toggle dark mode" item) to
  restore; the popup button **shows the current on/off state per tab**. No new permission. This is
  the cheap, punchy invert (chosen over a per-element color remap, which looked washed-out): as a
  trade-off it flips the page's light/dark order and lightens already-dark elements, and a `filter`
  on the page can shift some fixed layouts; v1 is per-tab and doesn't persist across reloads. The
  luminance/`isDarkColor` core for the already-dark check is Node-tested (`darkmode-core.js`).

## 1.9.0

- **Copy & selection unlock** (new Dev-tab tool + right-click menu) — re-enable text selection,
  copy/cut/paste, right-click and drag on pages that block them. It injects a `user-select` CSS
  override and releases the page's event cancelers in the capture phase with
  `stopImmediatePropagation` (never `preventDefault`), so the page's blocking handler doesn't run
  while the browser's own copy/context-menu/selection still works. Keyboard shortcuts are only
  released for clipboard/select combos (Ctrl/⌘+C/X/V/A) so the page's other keys are untouched.
  Toggle: click again (popup button or the right-click "Unlock copy & selection" item) to restore.
  Isolated-world core (covers the common case); a site that registers capture-phase handlers at
  `document_start` may still win — a MAIN-world "force mode" can be added later. No new permission.

## 1.8.0

- **Popup blocker — remember a choice & auto-apply after a countdown.** When a popup is blocked,
  your Allow / Block / Background / Redirect choice is remembered per popup host. The next time the
  same host is blocked, the bar shows a short **countdown** (default 5s) on that remembered action
  and runs it automatically — so repeated popups from the same URL stop asking every time. A
  **Keep open** button on the bar cancels the countdown so you can decide manually, and any button
  click updates the remembered choice. Auto-"Allow" opens the popup in a foreground tab (a
  countdown has no user gesture, so it can't replay `window.open`). Remembered choices expire after
  ~10 days. New controls in the Tools tab: a **"Remember my choice… after N s"** toggle (with an
  adjustable countdown) and a **"Forget remembered choices"** button. Trusting a domain clears its
  remembered choice (it supersedes it). The block decision itself is unchanged.

## 1.7.0

- Sessions now also capture & restore **IndexedDB**, alongside cookies and
  localStorage/sessionStorage — so SPA logins that keep auth state in IndexedDB (e.g. Firebase
  Auth) clone fully. IndexedDB values must be JSON-serializable (covers typical auth tokens);
  binary values (Blobs/ArrayBuffers) are skipped. Session rows count IndexedDB records in their
  storage total.
- **Encrypt saved sessions** (opt-in): set a master passphrase and saved sessions are encrypted
  at rest with AES-256-GCM (key derived from the passphrase via PBKDF2/SHA-256). Session names and
  counts stay readable so the list renders without unlocking; the cookie + storage payload is
  encrypted. Unlock once per popup session — the passphrase is never stored, so forgetting it means
  the encrypted sessions can't be recovered. Toggle it from the Sessions tab.

## 1.6.3

- In-page overlays now share one consistent dark design with the tosca accent: the popup-blocker
  bar, toast, screenshot redaction toolbar, font-inspector tooltip/card, area selector, and color
  loupe all use the same card, buttons, and spacing. The popup-blocker bar is reorganized so the
  primary decision (Allow / Block) sits on its own row with Trust domain / Background / Redirect
  beneath. All overlay text is English. No functional change.

## 1.6.2

- Branding: adopt the YoshTool logo. The 16/48 px icons and the popup-header mark use the "Y"
  glyph cut from the vector logo so they stay sharp at toolbar size; the 128 px icon is the full
  "YOSH TOOL" wordmark. The UI accent color changes from slate to the logo's **tosca/teal**
  (buttons, tabs, checkboxes, focus ring), tuned for contrast in both light and dark mode. No
  functional change.

## 1.6.1

- Sessions: new **Update** action on the active session — it overwrites that session's saved
  snapshot with the state that's live right now (cookies + localStorage). This fixes the case
  where a session saved while logged out stayed "logged out" after you logged in: switching is
  non-destructive and only *restores* a snapshot, so a login made after saving must be captured
  with **Update** before you switch away, otherwise switching back returns the old logged-out
  snapshot. The active session's action row fits Re-apply · Update · Rename · Delete on one line,
  and the Sessions hint explains the restore-vs-update model.

## 1.6.0

**Full English UI + documentation.** Every user-facing string — buttons, labels,
descriptions, menus, status/toast messages, and the popup-blocker, redaction, and
font-inspector overlays — is now in English, and all internal code comments were translated
to English as well. README.md is English by default, with an Indonesian version in
[`README.id.md`](README.id.md). No behavior changes: element IDs, logic, storage keys, and
detection rules are untouched, so all tests stay green.

- The in-page "Auto-sensor" feature is now called **Auto-redact** throughout the UI and docs.
- Polished the microcopy for clarity and consistency (verb-first CTAs, clearer empty states).

## 1.5.3

- Fix Sessions: **dropped the auto-save-before-switch** that was actually corrupting sessions.
  After logout, the auto-save captured the logged-out state and overwrote the active session's
  snapshot → switching back became "logged out". Switching is now **non-destructive** (it only
  applies the target snapshot, never overwriting another). To update a snapshot, use "Save
  current session".
- The **active** session can now be **"Re-applied"** (the button is no longer disabled) —
  restoring a login from the snapshot after logout, including the single-saved-account case.

## 1.5.2

- Sessions now also move **localStorage + sessionStorage**, not just cookies. Important for
  **SPA/Supabase** logins (the session token lives in the `localStorage` key
  `sb-<ref>-auth-token`, not a cookie) — previously "0 cookies" & the session wasn't swapped.
  Saving/switching now captures & restores the page's storage (via `chrome.scripting`), then
  reloads. Session rows show a `cookies · storage` count. localStorage is only read while the
  active tab is on that domain (localStorage is per-origin). IndexedDB is still out of scope.

## 1.5.1

- Fix Sessions: the default domain is now the **tab's full hostname** (e.g.
  `staging-app.konsultanedu.com`), not the registrable domain (`konsultanedu.com`). The broader
  registrable form often didn't match the (per-hostname) allowlist entry → "Domain not allowed"
  even when the site was already allowlisted. Now consistent with Export/Import. The domain
  stays editable.

## 1.5.0

**Session Switcher (multi-login) — Phase 1.** New **Sessions** tab: save several named logins
for the same site, then switch with one click.

- The **swap** model: switching = (optionally save the active session first) → delete the
  site's cookies → write the target session's cookies → reload the tab. **One account active
  per site** at a time.
- `sessions.js` (new, Node-tested): `registrableDomain()` (eTLD+1, including ID TLDs like
  `co.id`/`web.id`/etc., editable in the UI), save/rename/delete/activate a session,
  `captureCurrent`/`applySession`. Reuses `cookies.js` (serialization + set/remove cookies,
  already handling `__Host-`/`__Secure-`/`sameSite`/`partitionKey`/`storeId`) & `allowlist.js`
  (host-permission gate). **No new permissions.**
- Confirmation for destructive actions (switching = logout/login effect, deleting a session).
- **Limitations** (stated in the UI): only cookies are moved (not localStorage/IndexedDB → some
  SPA/token logins may not come along); not simultaneous per-tab isolation; not anti-detection.

## 1.4.5

- **Fix the popup blocker blocking user-clicked downloads/popups.** Previously **every**
  `window.open` was blocked (including the aaPanel Download button, which uses
  `window.open(url)`), and "Allow" often failed to finish the download because the replay in the
  MAIN world lost user activation (more noticeable on Chrome/Windows 11). Fixes:
  - The **default** mode now only blocks **programmatic** `window.open` (popunders with no user
    gesture); a `window.open` triggered by your own click (download, a deliberately clicked
    popup) is **not blocked**. **Strict** mode still blocks everything. Turning Strict off now
    genuinely lets downloads through (it used to have no effect on `window.open`).
  - The **Allow** button opens the URL via `chrome.tabs.create` (privileged, no activation
    needed) instead of the fragile replay — so it actually downloads/opens.

## 1.4.4

- **GitHub link** in the popup header (top-right icon) → opens the repo in a new tab.
- **Reset color history**: a "Reset" button appears above the color-picker history (only when
  it has entries) to clear the list of picked colors.
- **Install & update documentation** in the README: how to install via clone or ZIP, and how to
  update (git pull / re-download + Reload at `chrome://extensions`).

## 1.4.3

- **The eyedropper now picks ON THE PAGE, not in the popup** (ColorZilla pattern). Previously
  EyeDropper was called from the popup, so the popup window floated over part of the page and
  blocked the color selection. Now: click "Eyedropper" → the popup closes →
  `captureVisibleTab` + a **loupe/magnifier** (`eyedropper.js`) that follows the cursor (10×
  zoom, pixel marker, live hex). Click to pick: the color is auto-copied to the clipboard &
  added to history (visible when the popup reopens); Esc/right-click cancels. Restricted pages
  (chrome://, Web Store) still use the native EyeDropper as a fallback.

## 1.4.2

Popup + in-page overlay UI/UX redesign (adopting patterns from WhatFont, Popup Blocker,
ColorZilla, Fake Filler).

- **Token-based design system** with **automatic dark mode** (`prefers-color-scheme`). A calm
  **monochrome slate** accent; semantic colors (green/red/amber) retained.
- **popup.html** reorganized: a logo-mark header, a segmented icon tab bar, each feature as an
  icon-titled **card**, a primary/danger/ghost button hierarchy, `accent-color` checkboxes, an
  accessible focus ring, and system fonts. The logic (`popup.js`) is unchanged — all element
  IDs & hooks are preserved.
- **In-page overlays aligned**: the popup-blocker bar, toast, font-inspector tooltip + detail
  card, and the screenshot redaction toolbar now share one design language (dark card,
  monospace values, semantic buttons).
- Microcopy tidied (capture → Area / Screen / Full page, clearer CTAs).

## 1.4.1

- Fix: add `<meta charset="UTF-8">` to `popup.html`. Without it, the em-dash `—` (e.g. the
  label **"Strict — also block popups from clicks"** and a few hints) rendered as the mojibake
  `â€"`.

## 1.4.0

**Popup blocker (global)** — ported from "Popup Blocker (strict)" v0.9.4
(schomery/popup-blocker), adapted to YoshTool's patterns.

- Two `document_start` + `allFrames` content scripts: **MAIN** (`popblock-main.js`) replaces
  `window.open` (a Proxy; when blocking it returns a recording `simulate()` object, not `null`,
  so calling code doesn't throw) plus proxies for `a.click`/`dispatchEvent` &
  `form.submit`/`dispatchEvent`; **ISOLATED** (`popblock-isolated.js`) makes the decision and
  shows the bar. Cross-world communication goes through a **synchronous** span port.
- Pure decision logic in `popblock-core.js` (Node-tested, 14 tests) — copied **identically**
  inline into ISOLATED. Default-block `window.open`; overrides for host whitelist /
  same-registrable (optional) / protocol (`magnet:`).
- **Strict** mode: also blocks `target=_blank` clicks (mirroring the original extension); the
  default non-strict mode only blocks programmatic `window.open` so click navigation isn't
  disturbed.
- **Notification bar** (a namespaced injected div, not an iframe): Allow / Background / Redirect
  / Trust domain (two-click) / Block, + "Disable on this site". "Allow" faithfully replays
  `window.open` (+ its recording) in the MAIN world.
- UI in the **Tools tab**: enable (request `*://*/*` permission via a button), master on/off,
  Strict, allow same-origin, whitelist & disabled-site lists, a block-count badge.
- Default whitelist of OAuth/payment hosts (accounts.google.com, paypal.com,
  checkout.stripe.com, etc.) so logins aren't broken. Namespaced `pbEnabled`/`pbConfig` state,
  **separate** from the cookie/redact lists (disambiguated by `pendingGrant.type="popblock"`).
- v1 omits: countdown/auto-action, URL rules, advanced iframe protection, a separate options
  page (uses a section in the popup).

## 1.3.1

- Color picker: a **live color selector** — `<input type="color">` + a typable hex field, with
  **HEX/RGB/HSL updating live** as you drag/type. The eyedropper, palette, and history all set
  the selector too (both ways). The initial color shows when the popup opens.

## 1.3.0

New **Dev** tab with developer helpers.

### Fill form (dummy data / Faker)
- Fill every input on the active tab with **Indonesian-locale** fake data: name, email, phone
  (real operator prefixes), NIK (valid 16 digits), NPWP, address (Jl./Kel./Kec./city/postal
  code), account number (per-bank length), test card (4242…).
- Detects the field type from `name`/`id`/`<label>`/`aria-label` + the `type` attribute;
  `setNativeValue` so React/Vue notice the change; supports `<select>`/checkbox/radio;
  "confirm" fields copy the previous value; a **"Don't overwrite fields that already have a
  value"** option.
- Keyboard shortcut: set it manually at `chrome://extensions/shortcuts` (e.g. `Alt+Shift+D`) —
  Chrome caps default shortcuts at 4, so "Fill form" has no default. The Dev-tab button works
  without a shortcut.

### Color picker
- **Eyedropper** (the built-in EyeDropper API, Chrome 95+) picks any pixel's color — straight
  from the popup, no host permission. Copy **HEX / RGB / HSL**; a 12-color history.
- **Page palette**: extract the page's dominant colors (click a swatch to copy).

### Font inspector
- Hover an element → a tooltip with the **actual font** (canvas pixel-compare), size, weight.
- Click → a detail card (the font stack with the one in use bolded, line height, color, a
  **Google Fonts/Adobe Fonts** badge when detected), a **text preview** + **Copy CSS**. Esc to
  exit.

### UX
- Tab order: **Dev · Tools · Cookies · Allowlist**; the popup **remembers the last tab**.
- **Right-click menu**: "Fill form with dummy data" & "Inspect fonts (WhatFont)" — quick access
  without opening the popup (the `contextMenus` permission).
- Color picker: the **HEX/RGB/HSL values stack vertically** (no longer cut off on 2 lines),
  click to copy. The **page palette is now a toggle** (click again to close) + a count header.

## 1.2.0

New privacy feature: realtime auto-redact + expanded personal-data detection.

### Realtime auto-redact (privacy mode)
- Blurs sensitive data directly on the page as you browse — for screen-share/recording
  protection, separate from the screenshot feature. **Click to reveal temporarily** (a field
  reveals on focus so it can be edited).
- Runs only on domains added to the **Auto-redact** list (Allowlist tab, the "Protect this
  tab's domain" button), via a dynamically registered content script.
- Master on/off on the Allowlist tab; realtime on dynamic pages (MutationObserver).
- **Security:** the auto-redact list is SEPARATE from the cookie allowlist. Adding a domain to
  auto-redact never enables exporting its cookies (disambiguated via `pendingGrant`, not
  default-to-cookie).

### Expanded detection (capture & auto-redact)
- Added an **address** category (Indonesian heuristics: Jl./Jalan/Gg./Blok + No./RT-RW/postal
  code) and **personal/sensitive field** detection (`PII_FIELD_RE`): contact (Email, Phone,
  WhatsApp), location (Province, City/Regency, Subdistrict, Village, Postal Code), financial
  (Account Number, Card Number, CVV, IBAN, Virtual Account), and Callback/Webhook URL — applies
  to both screenshot redaction and auto-redact.
- Full category set: email, phone, credit card (Luhn), IBAN, API key, JWT, address, secret
  fields, PII fields, and high-entropy tokens.

### Field-detection refinements
- Only fields **with a value** are blurred (empty fields like an unfilled password/search are no
  longer blurred).
- **password** & **search** inputs are skipped (password is already hidden by the browser; a
  search box isn't displayed data), including the "Reference No / Merchant / Customer Phone" box.
- Auto-redact: a secret freshly typed into an empty field is blurred when focus leaves.
- "Account Owner" (a name) is intentionally not blurred.
- **Async-loaded fields** (Province/City/Subdistrict/Postal/Address/Account Number/Whitelist IP
  whose value arrives later) are now blurred automatically without a click — auto-redact
  re-scans fields a few times after the page loads.
- **Account numbers & Whitelist IPs in tables** are blurred via **column-based masking** (a
  "Destination Account", "Whitelist IP", etc. header) — "Reference No"/"Description"/"Amount"
  columns are untouched, so **transaction codes are no longer blurred**.
- A **Whitelist IP field** is detected from its IP value (IPv4/IPv6), not just the label.
- An **Account Number field** (e.g. Withdrawal) is detected from its value (a run of 10–19 pure
  digits) when the label isn't readable — field values only, so transaction codes in text stay
  safe.
- **Phone** detection is now constrained so it doesn't match inside long alphanumeric tokens
  (e.g. the transaction code "T30086…XR3Z4").

## 1.1.0

A big release with many new features on top of 1.0 (JSON cookie export/import).

### Cookies / sessions
- Extra export/import formats: **Header String** and **Netscape** (besides JSON), with
  automatic format detection on import.
- Export: **Copy** to the clipboard or **Save file**. Import: **Paste** or **Open file**.
- Import works across tabs/incognito: the domain is taken from the cookie data, the store is
  resolved explicitly from the active tab, with a read-back verification.
- Options for **Clear existing cookies before import**, **Auto refresh**, and an **Open site**
  button (opens the URL captured at export).
- Fixes: `__Secure-`/`__Host-` set via `https://`; `hostOnly` doesn't force a domain;
  `partitionKey` is passed through.

### Allowlist
- Export/import is limited to a self-managed **domain allowlist** via Chrome's permission
  dialog ("Allow this tab's domain") — no automatic host access at install time.

### Tools
- **Clear cache** and **Clear cookies** for the active tab's domain (with confirmation;
  clearing cookies requires typing the domain name).
- **Screenshot**: Area, Screen, Full page (one whole page via `chrome.debugger`). Output to the
  clipboard or save a file.
- **Toast** confirmations on the page for screenshots, clear cache/cookies, and import.

### Redact sensitive data (Phase 1)
- Automatic detection in DOM text & form fields: email, phone, credit card (Luhn), API keys
  (AWS/Google/Stripe/GitHub), JWT, IBAN, plus label-based secret fields and high-entropy tokens.
- A **detect-then-propose** mode: candidate boxes can be toggled, with add-manual-box and
  reset-manual.
- **Solid** (safe, default) or **Blur** redaction, with a color choice.
- DOM text only (canvas/OCR & people's names = a later phase).

### Keyboard shortcuts
- Open popup `Alt+Shift+Y`, Capture area `Alt+Shift+1`, screen `Alt+Shift+2`, full page
  `Alt+Shift+F` (rebindable at `chrome://extensions/shortcuts`).

### Miscellaneous
- Extension icon, README, CHANGELOG, and unit tests (`node --test ./test/*.test.js`).

## 1.0

- Cookie export/import in JSON format via the popup.
