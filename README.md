# Gali Guessr 2047

**Find where it is in India of 2047.**

A standalone GeoGuessr-style game set in a visionary, 4× wealthier India of 2047 (+2 GDP doublings). Inspect scripts, transit, and regional architecture to pin the street on the map—then drag the curtain back to **Today** for the reveal.

Players can also enter **any Indian address** (via Google Street View Static API or photo upload fallback) to generate their own street in **2037 (+1 doubling)** or **2047 (+2 doublings)** and share a playable challenge link.

## Features
- **526-street All-India 2047 deck ($0/play):** Covers all **36 States & Union Territories** — 96 Easy metro landmarks, 247 Medium Tier-2/3 cities (Lucknow, Kolhapur, Madurai, Mysuru, Jodhpur, Ujjain, Ranchi, etc.), and 183 Hard minimal-clue towns & hills including **114 Northeast locations** across all 8 NE states.
- **5 Playable Modes:**
  - **Daily Challenge:** Shared date-seeded 5-round All-India challenge.
  - **Expedition (Play):** 5-round mode with working difficulty filters (`All India`, `Easy · Metros`, `Medium · Tier-2/3`, `Hard · Minimal & NE`, `Northeast Only`).
  - **State Streak:** Endless survival mode (`≤ 140 km` to stay alive) with best-streak persistence.
  - **Discovery Atlas:** Fog-of-war map of all 526 Indian streets; unlock cities as you play or explore.
  - **Your Street Studio:** Enter any Indian address, generate 2037 or 2047 street views via `fal.ai`, and share `?challenge=<id>` links.
- **Gameplay Polish:** 3-stage progressive Hints (`Region`, `Clue`, `State`), optional `60s` Blitz Timer with speed bonus (`+500`), Web Audio sound effects (`SFX`/`MUTE`), touch pinch-to-zoom, collapsible mobile map sheet, and Today ↔ 2047 curtain reveal slider (475 streets have real Today photos!).
- **Hard $80.00 spend cap:** Built into the Cloudflare Worker (`GET /api/spend`). Automatically pauses new paid generations at $80 so you never overspend; cached streets and the 526-street game keep working for free.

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
