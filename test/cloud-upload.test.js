import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normR2Config,
  isR2Configured,
  uploadEndpoint,
  makeObjectKey,
  parseUploadResponse,
} from "../cloud-upload.js";

test("normR2Config: trims, strips trailing slashes, safe defaults", () => {
  assert.deepEqual(normR2Config(null), { workerUrl: "", token: "" });
  assert.deepEqual(
    normR2Config({ workerUrl: "  https://w.example.dev/// ", token: " tok " }),
    { workerUrl: "https://w.example.dev", token: "tok" },
  );
});

test("isR2Configured: needs https url + non-empty token", () => {
  assert.equal(isR2Configured({ workerUrl: "https://w.dev", token: "t" }), true);
  assert.equal(isR2Configured({ workerUrl: "http://w.dev", token: "t" }), false); // must be https
  assert.equal(isR2Configured({ workerUrl: "https://w.dev", token: "" }), false);
  assert.equal(isR2Configured({ workerUrl: "", token: "t" }), false);
  assert.equal(isR2Configured(null), false);
});

test("uploadEndpoint: appends /upload with url-encoded key", () => {
  assert.equal(
    uploadEndpoint("https://w.dev/", "2026/12/full-1-abc.png"),
    "https://w.dev/upload?key=2026%2F12%2Ffull-1-abc.png",
  );
});

test("makeObjectKey: date-foldered, sanitized mode, deterministic with injected now/rand", () => {
  const now = Date.UTC(2026, 11, 3, 10, 0, 0); // 2026-12-03
  const key = makeObjectKey("full-stitch", now, () => 0.5);
  assert.match(key, /^2026\/12\/full-stitch-\d+-[a-z0-9]+\.png$/);
  // mode is sanitized (strip weird chars) and capped
  const k2 = makeObjectKey("../../evil mode!", now, () => 0);
  assert.match(k2, /^2026\/12\/evilmode-\d+-0\.png$/);
  // empty/missing mode falls back to "shot"
  assert.match(makeObjectKey("", now, () => 0), /^2026\/12\/shot-\d+-0\.png$/);
});

test("parseUploadResponse: returns url or throws a useful error", () => {
  assert.equal(parseUploadResponse({ url: "https://shots.example.com/a.png" }), "https://shots.example.com/a.png");
  assert.throws(() => parseUploadResponse({ error: "Unauthorized" }), /Unauthorized/);
  assert.throws(() => parseUploadResponse({}), /no url/);
  assert.throws(() => parseUploadResponse({ url: "not-a-url" }), /no url/);
});
