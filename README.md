# Gali Guessr 2047

**Find where it is in India of 2047.**

A standalone GeoGuessr-style game set in a visionary, 4× wealthier India of 2047 (+2 GDP doublings). Inspect scripts, transit, and regional architecture to pin the street on the map—then drag the curtain back to **Today** for the reveal.

Players can also enter **any Indian address** (via Google Street View Static API or photo upload fallback) to generate their own street in **2037 (+1 doubling)** or **2047 (+2 doublings)** and share a playable challenge link.

## Features
- **6-city curated 2047 launch deck ($0/play):** Bengaluru (Indiranagar), Varanasi (Godowlia), Mumbai (Marine Lines), Kolkata (Esplanade), New Delhi (Tolstoy Rd / Janpath), Chennai (Club House Rd).
- **Pan & zoom inspection + expandable India map** (Leaflet) with GeoGuessr distance scoring (0–5,000 pts/round).
- **Today ↔ 2047 reveal slider** (plus `+1 Doubling (~2037)` where available).
- **Create Your Street Studio:** Address search (Google Geocoding or free OSM Photon fallback), Google Street View auto-fetch slot + photo upload fallback, and playable `?challenge=<id>` share links.
- **Hard $80.00 spend cap:** Built into the Cloudflare Worker (`GET /api/spend`). Automatically pauses new paid generations at $80 so you never overspend; cached streets and the curated game keep working for free.

## Run locally
```bash
node dev_server.mjs
# Open http://127.0.0.1:4173
```

To enable live street generation locally:
```bash
FAL_KEY="your_fal_key" node dev_server.mjs
# Optional: add GOOGLE_MAPS_API_KEY="your_maps_key" for automatic Street View fetch
```

## Deploy to Cloudflare Workers + GitHub Pages
1. **Frontend:** Push this repo to GitHub and enable GitHub Pages on `main`.
2. **Backend Worker:**
   ```bash
   cd worker
   npm install
   npx wrangler login
   npx wrangler kv namespace create STATE
   npx wrangler r2 bucket create gali-guessr-2047-images
   # Paste the returned KV id into worker/wrangler.toml
   npx wrangler secret put FAL_KEY
   # Optional when ready:
   npx wrangler secret put GOOGLE_MAPS_API_KEY
   npm run deploy
   ```
3. **Check spend anytime:**
   ```bash
   curl https://gali-guessr-2047-api.<your-subdomain>.workers.dev/api/spend
   ```
4. **Downgrade model once you hit $80:**
   Edit `worker/wrangler.toml`:
   ```toml
   MODEL_ID = "fal-ai/flux-pro/kontext"   # $0.04/image (or "fal-ai/nano-banana-2/edit" at $0.08)
   COST_PER_IMAGE_CENTS = "4"
   BUDGET_CAP_CENTS = "9000"
   ```
   Then run `npm run deploy`.
