import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildFrameDnrRules,
  buildFrameUaRule,
  buildSpoofPayload,
  encodeFrameName,
  decodeFrameName,
  fitScale,
  frameStyleFor,
  sanitizeTargetUrl,
  CLIENT_HINT_HEADERS,
  FRAME_DNR_STRIP_ID,
  FRAME_DNR_UA_ID,
} from "../device-frame-core.js";

test("buildFrameDnrRules: strip XFO/CSP + set UA, scoped to our initiator sub_frames", () => {
  const [strip, ua] = buildFrameDnrRules("abcdef", "MyUA/1.0");
  assert.equal(strip.id, FRAME_DNR_STRIP_ID);
  assert.equal(ua.id, FRAME_DNR_UA_ID);
  for (const r of [strip, ua]) {
    assert.deepEqual(r.condition.resourceTypes, ["sub_frame"]);
    assert.deepEqual(r.condition.initiatorDomains, ["abcdef"]);
    assert.equal(r.action.type, "modifyHeaders");
  }
  const stripped = strip.action.responseHeaders.map((h) => h.header);
  assert.ok(stripped.includes("x-frame-options") && stripped.includes("content-security-policy"));
  assert.ok(strip.action.responseHeaders.every((h) => h.operation === "remove"));
  // UA rule: sets user-agent then removes every client hint
  const set = ua.action.requestHeaders.find((h) => h.header === "user-agent");
  assert.equal(set.operation, "set");
  assert.equal(set.value, "MyUA/1.0");
  for (const ch of CLIENT_HINT_HEADERS) {
    assert.ok(ua.action.requestHeaders.some((h) => h.header === ch && h.operation === "remove"), ch);
  }
});

test("buildFrameUaRule: just the UA rule", () => {
  const r = buildFrameUaRule("x", "UA2");
  assert.equal(r.id, FRAME_DNR_UA_ID);
  assert.equal(r.action.requestHeaders[0].value, "UA2");
});

test("buildSpoofPayload: portrait + landscape swap, platform from os/group", () => {
  const iphone = { os: "ios", group: "phone", width: 390, height: 844, deviceScaleFactor: 3, mobile: true, maxTouchPoints: 5, ua: "iOS" };
  const p = buildSpoofPayload(iphone, false);
  assert.deepEqual([p.width, p.height, p.dpr, p.platform, p.mobile], [390, 844, 3, "iPhone", true]);
  const l = buildSpoofPayload(iphone, true);
  assert.deepEqual([l.width, l.height, l.landscape], [844, 390, true]);
  const ipad = buildSpoofPayload({ os: "ios", group: "tablet", width: 820, height: 1180 }, false);
  assert.equal(ipad.platform, "iPad");
  const android = buildSpoofPayload({ os: "android", group: "phone", width: 412, height: 915, mobile: true }, false);
  assert.equal(android.platform, "Linux armv8l");
  assert.equal(android.touch, 5); // defaults to 5 for mobile when maxTouchPoints missing
});

test("encode/decodeFrameName round-trip; decode rejects foreign names", () => {
  const p = buildSpoofPayload({ os: "ios", group: "phone", width: 390, height: 844 }, false);
  const name = encodeFrameName(p);
  assert.ok(name.startsWith("yoshtoolframe:"));
  const back = decodeFrameName(name);
  assert.equal(back.width, 390);
  assert.equal(decodeFrameName("someframe"), null);
  assert.equal(decodeFrameName("yoshtoolframe:{bad json"), null);
  assert.equal(decodeFrameName(""), null);
  assert.equal(decodeFrameName(null), null);
});

test("fitScale: fits within bounds, never upscales past max", () => {
  assert.equal(fitScale(390, 844, 390, 844), 1); // exact fit
  assert.equal(fitScale(390, 844, 195, 844), 0.5); // width-limited
  assert.equal(fitScale(390, 844, 390, 422), 0.5); // height-limited
  assert.equal(fitScale(100, 100, 1000, 1000, 1), 1); // capped at max=1 (no upscale)
  assert.equal(fitScale(0, 0, 10, 10), 1); // guard
});

test("frameStyleFor: bezel kind per device", () => {
  assert.equal(frameStyleFor({ id: "iphone-se", os: "ios", group: "phone" }), "chin");
  assert.equal(frameStyleFor({ id: "iphone-13", os: "ios", group: "phone" }), "notch");
  assert.equal(frameStyleFor({ id: "iphone-15-pro", os: "ios", group: "phone" }), "island");
  assert.equal(frameStyleFor({ id: "iphone-15-pro-max", os: "ios", group: "phone" }), "island");
  assert.equal(frameStyleFor({ id: "pixel-7", os: "android", group: "phone" }), "punchhole");
  assert.equal(frameStyleFor({ id: "galaxy-s23", os: "android", group: "phone" }), "punchhole");
  assert.equal(frameStyleFor({ id: "surface-duo", os: "android", group: "phone" }), "flat");
  assert.equal(frameStyleFor({ id: "ipad-air", os: "ios", group: "tablet" }), "tablet");
  assert.equal(frameStyleFor({ id: "galaxy-tab-s9", os: "android", group: "tablet" }), "tablet");
  assert.equal(frameStyleFor({}), "flat");
});

test("sanitizeTargetUrl: only http(s)", () => {
  assert.equal(sanitizeTargetUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(sanitizeTargetUrl("http://x.test/"), "http://x.test/");
  assert.equal(sanitizeTargetUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeTargetUrl("chrome://settings"), "");
  assert.equal(sanitizeTargetUrl("not a url"), "");
});
