// cloud-upload.js
// Upload a captured screenshot to a USER-RUN Cloudflare R2 "uploader" Worker and get back a
// public link (served from the bucket's custom domain). The extension never holds R2 credentials:
// it POSTs the PNG + a shared Bearer token to the Worker, which stores the object in R2 and
// returns { url }. The Worker code + setup live in cloud/r2-uploader/.
//
// The pure parts (config shape, object-key template, response parsing) are tested with
// `node --test`; the fetch itself runs in the service worker (background.js).

export const R2_CONFIG_KEY = "r2Upload";

// Config shape persisted in chrome.storage.local: { workerUrl, token }.
//   workerUrl — the deployed Worker endpoint, e.g. https://yoshtool-r2.<you>.workers.dev
//               (the /upload path is appended by the caller).
//   token     — the shared secret (matches the Worker's UPLOAD_TOKEN); sent as a Bearer header.
export function normR2Config(c) {
  const o = c && typeof c === "object" ? c : {};
  return {
    workerUrl: String(o.workerUrl || "").trim().replace(/\/+$/, ""),
    token: String(o.token || "").trim(),
  };
}

export function isR2Configured(c) {
  const n = normR2Config(c);
  return /^https:\/\/[^\s/]+/i.test(n.workerUrl) && n.token.length > 0;
}

// The POST endpoint for a given Worker base URL.
export function uploadEndpoint(workerUrl, key) {
  const base = String(workerUrl || "").trim().replace(/\/+$/, "");
  return `${base}/upload?key=${encodeURIComponent(key)}`;
}

// Build a stable, collision-resistant object key: yyyy/mm/<mode>-<ts>-<rand>.png
// (date-foldered so the bucket browses nicely). `now`/`rand` are injectable for tests.
export function makeObjectKey(mode, now = Date.now(), rand = Math.random) {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, "0");
  const safeMode = (String(mode || "shot").replace(/[^a-z0-9-]/gi, "") || "shot").slice(0, 20);
  const r = Math.floor(rand() * 1e9).toString(36);
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${safeMode}-${now}-${r}.png`;
}

// Parse the Worker's JSON response, returning the public URL or throwing a useful error.
export function parseUploadResponse(json) {
  if (json && typeof json.url === "string" && /^https?:\/\//i.test(json.url)) return json.url;
  throw new Error(json && json.error ? String(json.error) : "Worker returned no url");
}

// --- chrome.storage wrappers (not pure; used by popup + background) ----------

export async function getR2Config() {
  const r = await chrome.storage.local.get(R2_CONFIG_KEY);
  return normR2Config(r[R2_CONFIG_KEY]);
}

export async function setR2Config(cfg) {
  await chrome.storage.local.set({ [R2_CONFIG_KEY]: normR2Config(cfg) });
}
