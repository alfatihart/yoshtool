// YoshTool R2 uploader Worker
// Accepts an authenticated PNG upload from the YoshTool extension and stores it in an R2 bucket,
// then returns the public link (served from the bucket's custom domain). The extension never holds
// R2 credentials — only the shared UPLOAD_TOKEN secret, checked here.
//
// Endpoint:  POST /upload?key=<object-key>
//   headers: Authorization: Bearer <UPLOAD_TOKEN>, Content-Type: image/png
//   body:    raw image bytes
//   returns: { "url": "https://<PUBLIC_BASE_URL>/<key>", "key": "<key>" }
//
// Bindings (wrangler.toml / dashboard):
//   BUCKET           — R2 bucket binding
//   PUBLIC_BASE_URL  — var: the bucket's public custom domain, e.g. https://shots.example.com
//   UPLOAD_TOKEN     — secret: shared token (wrangler secret put UPLOAD_TOKEN)

const MAX_BYTES = 25 * 1024 * 1024; // 25 MB cap

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "86400",
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/upload") {
      return json({ error: "Not found" }, 404, cors);
    }

    // Auth: constant-ish check against the shared secret.
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!env.UPLOAD_TOKEN || token !== env.UPLOAD_TOKEN) {
      return json({ error: "Unauthorized" }, 401, cors);
    }

    // Sanitize the object key (prevent traversal / weird chars); fall back to a random one.
    let key = url.searchParams.get("key") || "";
    key = key.replace(/[^a-zA-Z0-9/_.-]/g, "").replace(/\.{2,}/g, ".").replace(/^\/+/, "");
    if (!key) key = `${Date.now()}-${crypto.randomUUID()}.png`;

    const body = await request.arrayBuffer();
    if (!body || body.byteLength === 0) return json({ error: "Empty body" }, 400, cors);
    if (body.byteLength > MAX_BYTES) return json({ error: "File too large" }, 413, cors);

    const contentType = request.headers.get("Content-Type") || "application/octet-stream";
    await env.BUCKET.put(key, body, { httpMetadata: { contentType } });

    const base = String(env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
    const link = base ? `${base}/${key}` : key;
    return json({ url: link, key }, 200, cors);
  },
};

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...cors },
  });
}
