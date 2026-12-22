// device-frame-core.js
// Pure helpers for the live "Frame view" — a device-framed <iframe> simulator (approach A: the page
// under test loads inside a device-sized iframe wrapped in a phone bezel, centered on an extension
// page). This is SEPARATE from the CDP "Device mode" (which emulates the real tab): Frame view trades
// true DPR/metrics + login-safety for a decorative bezel and a centered presentation.
//
// No chrome.* / DOM here, so it's Node-testable; imported by background.js (DNR rules) and frame.js
// (spoof payload + scale). The MAIN-world spoofer (device-frame-spoofer.js) is a standalone classic
// script and intentionally does NOT import this (it only needs decode, inlined there).

export const FRAME_SPOOFER_ID = "yoshtool-frame-spoofer";
export const FRAME_DNR_STRIP_ID = 9201; // strip X-Frame-Options / CSP on our sub_frame
export const FRAME_DNR_UA_ID = 9202; // set device UA + drop client hints on our sub_frame
export const FRAME_NAME_PREFIX = "yoshtoolframe:";

// sec-ch-ua* request headers to remove, so sites fall back to UA sniffing (matching the device UA)
// instead of trusting coherent Client Hints we can't fully forge.
export const CLIENT_HINT_HEADERS = [
  "sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform", "sec-ch-ua-platform-version",
  "sec-ch-ua-arch", "sec-ch-ua-bitness", "sec-ch-ua-model", "sec-ch-ua-full-version",
  "sec-ch-ua-full-version-list", "sec-ch-ua-wow64",
];

// The two session DNR rules that let the simulator iframe load arbitrary sites and render mobile.
// `initiators` scopes them to sub-frames whose INITIATOR is one of the given domains — the extension
// id (frame.html tab mode) or the host page(s) where an in-page overlay is open — NOT normal browsing,
// so clickjacking protection is only dropped for the simulator, not the whole browser. Accepts a
// single domain or an array.
export function buildFrameDnrRules(initiators, ua) {
  const arr = (Array.isArray(initiators) ? initiators : [initiators]).map(String).filter(Boolean);
  const condition = { resourceTypes: ["sub_frame"], initiatorDomains: arr };
  return [
    {
      id: FRAME_DNR_STRIP_ID,
      priority: 1,
      action: {
        type: "modifyHeaders",
        responseHeaders: [
          { header: "x-frame-options", operation: "remove" },
          { header: "content-security-policy", operation: "remove" },
          { header: "content-security-policy-report-only", operation: "remove" },
        ],
      },
      condition,
    },
    {
      id: FRAME_DNR_UA_ID,
      priority: 1,
      action: {
        type: "modifyHeaders",
        requestHeaders: [
          { header: "user-agent", operation: "set", value: String(ua || "") },
          ...CLIENT_HINT_HEADERS.map((h) => ({ header: h, operation: "remove" })),
        ],
      },
      condition,
    },
  ];
}

// Just the UA rule (used to update it when the device changes without touching the strip rule).
export function buildFrameUaRule(extId, ua) {
  return buildFrameDnrRules(extId, ua)[1];
}

// Device → the payload the framed document reads from its window.name so the MAIN-world spoofer can
// override navigator/screen/devicePixelRatio/orientation/touch/frameElement to match the device.
export function buildSpoofPayload(device, landscape) {
  const d = device || {};
  const w = landscape ? d.height : d.width;
  const h = landscape ? d.width : d.height;
  const platform = d.os === "ios" ? (d.group === "tablet" ? "iPad" : "iPhone") : "Linux armv8l";
  return {
    yoshtoolFrame: 1,
    ua: d.ua || "",
    platform,
    width: w || 0,
    height: h || 0,
    dpr: d.deviceScaleFactor || 1,
    touch: d.maxTouchPoints || (d.mobile ? 5 : 0),
    mobile: !!d.mobile,
    landscape: !!landscape,
  };
}

export function encodeFrameName(payload) {
  return FRAME_NAME_PREFIX + JSON.stringify(payload);
}

export function decodeFrameName(name) {
  if (typeof name !== "string" || name.indexOf(FRAME_NAME_PREFIX) !== 0) return null;
  try {
    const p = JSON.parse(name.slice(FRAME_NAME_PREFIX.length));
    return p && p.yoshtoolFrame ? p : null;
  } catch {
    return null;
  }
}

// Pick the decorative bezel style for a device (pure; the CSS in frame.html draws each kind).
// "island" (Dynamic Island), "notch", "punchhole", "chin" (home button), "tablet", or "flat".
export function frameStyleFor(device) {
  const d = device || {};
  if (d.group === "tablet") return "tablet";
  const id = String(d.id || "");
  if (d.os === "ios") {
    if (/(^|-)se(-|$)/.test(id)) return "chin"; // iPhone SE (home button, no notch)
    if (/pro/.test(id)) return "island"; // 15 Pro / Pro Max (Dynamic Island)
    return "notch"; // iPhone 13/14
  }
  if (d.os === "android") {
    if (/duo|fold|surface/.test(id)) return "flat"; // dual-screen / foldable
    return "punchhole";
  }
  return "flat";
}

// Scale so a device of devW×devH CSS px fits within availW×availH, never upscaling past `max`.
export function fitScale(devW, devH, availW, availH, max = 1) {
  if (!devW || !devH || !availW || !availH) return max;
  return Math.max(0.05, Math.min(max, availW / devW, availH / devH));
}

// Accept only http(s) URLs for the framed target (guards the URL bar / query param).
export function sanitizeTargetUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
  } catch {
    return "";
  }
}
