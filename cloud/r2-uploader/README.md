# YoshTool R2 uploader (Cloudflare Worker)

A tiny Worker that lets YoshTool upload screenshots to **your** Cloudflare R2 bucket and get back a
**public link** on your own domain. The extension only holds a shared token — never your R2 keys.

```
YoshTool (service worker)  --POST /upload + Bearer token-->  Worker  --put-->  R2 bucket
                                                                │
                           returns { url: https://<your-domain>/<key> }
```

## One-time setup

1. **Create an R2 bucket**
   - Cloudflare dashboard → R2 → *Create bucket* → name it `yoshtool-screenshots`
     (or change `bucket_name` in `wrangler.toml`).

2. **Make the bucket public on a custom domain** (this is the link people open)
   - R2 → your bucket → *Settings* → *Public access* → *Custom Domains* → connect e.g.
     `shots.yourdomain.com` (the domain must be on your Cloudflare account).
   - Put that URL in `wrangler.toml` as `PUBLIC_BASE_URL` (e.g. `https://shots.yourdomain.com`).
   - Objects are then readable at `https://shots.yourdomain.com/<key>`.

3. **Pick a secret token** (any long random string) — this is what YoshTool sends.

4. **Deploy** (with [wrangler](https://developers.cloudflare.com/workers/wrangler/)):
   ```bash
   cd cloud/r2-uploader
   npx wrangler secret put UPLOAD_TOKEN      # paste the token from step 3
   npx wrangler deploy
   ```
   Wrangler prints the Worker URL, e.g. `https://yoshtool-r2-uploader.<you>.workers.dev`.

   *(No wrangler? Paste `worker.js` into Dashboard → Workers → Create, add the R2 binding
   `BUCKET`, the var `PUBLIC_BASE_URL`, and the secret `UPLOAD_TOKEN` under the Worker's Settings.)*

5. **Configure YoshTool**
   - Popup → **Tools → Screenshot → ⚙ R2 upload**: paste the **Worker URL** (step 4) and the
     **token** (step 3), Save, and approve the host-permission prompt.
   - Tick **“Upload to R2 & copy link”**, then capture. The link is copied to your clipboard.

## Notes

- **Privacy:** a public custom domain means anyone with the link can open the screenshot. Tick
  **Redact sensitive data** before uploading shots that contain private info.
- **Cost:** R2 free tier is 10 GB storage + generous ops, and **egress is free** — plenty for
  screenshots. Verify current limits at <https://developers.cloudflare.com/r2/pricing>.
- **Auto-expiry (optional):** add an R2 *Object lifecycle* rule on the bucket to delete objects
  after N days if you don't want them kept forever.
- **Security:** the Worker only accepts uploads with the correct `UPLOAD_TOKEN`. Keep it secret;
  rotate it with `wrangler secret put UPLOAD_TOKEN` and update it in the popup.
