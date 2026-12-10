// device-frame-spoofer.js
// MAIN-world content script, document_start, all frames. Registered dynamically by background.js ONLY
// while a "Frame view" tab is open. It is INERT on every page/frame except our simulator iframe: it
// acts only when the framed document's window.name carries our payload (set by frame.js on the
// iframe before its src loads). Then it overrides navigator/screen/devicePixelRatio/orientation/
// touch/frameElement so JS feature-detection inside the framed site matches the simulated device.
//
// Standalone (no imports) because MAIN-world content scripts can't use modules or chrome.*. The name
// decode is inlined to mirror device-frame-core.decodeFrameName.
(function () {
  "use strict";
  var raw;
  try {
    raw = window.name || "";
  } catch (e) {
    return;
  }
  var PREFIX = "yoshtoolframe:";
  if (raw.indexOf(PREFIX) !== 0) return;
  var p;
  try {
    p = JSON.parse(raw.slice(PREFIX.length));
  } catch (e) {
    return;
  }
  if (!p || !p.yoshtoolFrame) return;
  if (window.__yoshtoolFrameSpoofed) return;
  window.__yoshtoolFrameSpoofed = true;

  var def = function (obj, prop, val) {
    try {
      Object.defineProperty(obj, prop, { get: function () { return val; }, configurable: true });
    } catch (e) {}
  };

  // navigator
  def(navigator, "userAgent", p.ua || navigator.userAgent);
  def(navigator, "appVersion", (p.ua || "").replace(/^Mozilla\//, "") || navigator.appVersion);
  def(navigator, "platform", p.platform || navigator.platform);
  def(navigator, "maxTouchPoints", p.touch | 0);
  // userAgentData (Client Hints object) is incoherent once we spoof UA → hide it so sites fall back
  // to the (device) userAgent string. Only for mobile, where UA sniffing is the common path.
  if (p.mobile) def(navigator, "userAgentData", undefined);

  // viewport / display
  def(window, "devicePixelRatio", p.dpr || 1);
  def(screen, "width", p.width || screen.width);
  def(screen, "height", p.height || screen.height);
  def(screen, "availWidth", p.width || screen.availWidth);
  def(screen, "availHeight", p.height || screen.availHeight);
  try {
    def(screen, "orientation", {
      type: p.landscape ? "landscape-primary" : "portrait-primary",
      angle: p.landscape ? 90 : 0,
    });
  } catch (e) {}

  // touch affordance hint (some libs check "ontouchstart" in window)
  if ((p.touch | 0) > 0) {
    try {
      if (!("ontouchstart" in window)) window.ontouchstart = null;
    } catch (e) {}
  }

  // anti frame-detection: the site shouldn't know it's inside an iframe
  try {
    Object.defineProperty(window, "frameElement", { get: function () { return null; }, configurable: true });
  } catch (e) {}
})();
