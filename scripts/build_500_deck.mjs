#!/usr/bin/env node
/**
 * Resumable 500+ India 2047 Street Deck Generator for Gali Guessr 2047.
 *
 * Fetches real outdoor Google Street View photos across 500+ Indian cities,
 * Tier-2/3 towns (Lucknow, Kolhapur, etc.), and Northeast hill roads, then
 * transforms each into Visionary India 2047 via fal-ai/nano-banana-2/edit ($0.08/img).
 *
 * Enforces a hard USD budget cap (default $40.00 = 500 images, leaving $40 for live players).
 * Safe to stop and resume anytime—already generated streets are skipped automatically.
 *
 * Usage:
 *   FAL_KEY="..." GOOGLE_MAPS_API_KEY="..." node scripts/build_500_deck.mjs
 *   # Optional flags:
 *   #   --limit 500           (target total streets to generate)
 *   #   --budget-usd 40       (hard spend cap in USD; $0.08/img on nano-banana-2)
 *   #   --concurrency 8       (parallel workers)
 *   #   --model fal-ai/nano-banana-2/edit
 *   #   --dry-run             (check Street View coverage only, $0 fal spend)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const LOCATIONS_PATH = path.join(ROOT, "scripts", "locations_550.json");
const OUT_IMG_DIR = path.join(ROOT, "assets", "deck500");
const DECK_JSON_PATH = path.join(ROOT, "assets", "deck.json");
const SPEND_LOG_PATH = path.join(ROOT, "scripts", ".batch_spend.json");

const args = process.argv.slice(2);
function getArg(name, def) {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : def;
}
const DRY_RUN = args.includes("--dry-run");
const LIMIT = Number(getArg("--limit", "500"));
const BUDGET_USD = Number(getArg("--budget-usd", "40"));
const CONCURRENCY = Math.max(1, Math.min(12, Number(getArg("--concurrency", "8"))));
const MODEL_ID = getArg("--model", "fal-ai/nano-banana-2/edit");
const COST_PER_IMG = MODEL_ID.includes("pro/edit") ? 0.15 : MODEL_ID.includes("kontext") ? 0.04 : 0.08;

const FAL_KEY = process.env.FAL_KEY || "";
const GMAPS_KEY = process.env.GOOGLE_MAPS_API_KEY || "";

if (!GMAPS_KEY) {
  console.error("Missing GOOGLE_MAPS_API_KEY env var.");
  process.exit(1);
}
if (!DRY_RUN && !FAL_KEY) {
  console.error("Missing FAL_KEY env var (or pass --dry-run to test Street View coverage only).");
  process.exit(1);
}

fs.mkdirSync(OUT_IMG_DIR, { recursive: true });

const REGION_STYLE = [
  { match: /assam|meghalaya|mizoram|manipur|nagaland|tripura|arunachal|sikkim/i, style: "Northeast Indian hillside vernacular architecture—warm engineered bamboo-and-timber cantilevers, pitched monsoon-proof solar-slate roofs, stone retaining walls draped in lush ferns and orchids, mist-kissed hill walkways, quiet electric hill shuttle pods" },
  { match: /uttar pradesh|lucknow|varanasi|agra|prayagraj/i, style: "refined Awadhi and Gangetic carved Chunar-sandstone arcades, graceful contemporary jali screens, shaded sandstone promenades, lush neem and gulmohar canopies, sleek quiet electric shuttle pods" },
  { match: /maharashtra|kolhapur|pune|mumbai|nashik|nagpur/i, style: "Deccan basalt-and-warm-terracotta Indian modernism, shaded timber-and-stone wada-inspired verandas, lush rain-garden promenades, sleek solar cycleways and quiet electric auto-pods" },
  { match: /rajasthan|jodhpur|udaipur|jaipur|bikaner/i, style: "Rajputana carved sandstone jharokhas, lotus-ribbed tensile sun-shade canopies, inlaid stone cooling promenades with subtle misting arches, quiet electric heritage carts" },
  { match: /tamil nadu|madurai|chennai|coimbatore|thanjavur/i, style: "Chola-inspired carved granite colonnades, warm terracotta solar louvers, misting tropical shade pavilions, jasmine-lined stone footpaths, sleek yellow-and-white electric pods" },
  { match: /kerala|kochi|kozhikode|thrissur|thiruvananthapuram/i, style: "laterite-and-teak tropical modernism, pitched solar-tile roofs, rain-fed bioswale promenades beneath coconut palms, clean electric feeder shuttles" },
  { match: /karnataka|bengaluru|mysuru|hubballi|mangaluru/i, style: "biophilic Bangalore terracotta-and-timber architecture overflowing with bougainvillea, rain-tree promenades, grass-bedded transit strips, sleek yellow-and-green electric auto-pods" },
  { match: /west bengal|kolkata|siliguri|darjeeling/i, style: "Bengal terracotta-and-cast-iron arched verandas, lush green tree-lined stone promenades, restored sunlit book-and-craft pavilions, sleek electric trams or pods" },
  { match: /himachal|uttarakhand|jammu|kashmir|ladakh/i, style: "Himalayan kath-kuni stone-and-deodar-timber sustainable mountain architecture, heated stone pedestrian decks, crisp alpine sunlight, quiet electric mountain shuttles" },
  { match: /gujarat|ahmedabad|surat|vadodara|rajkot|bhuj/i, style: "stepwell-inspired sandstone-and-timber shaded arcades, solar-canopy cycle boulevards, restored pol heritage facades, spotless electric transit corridors" },
  { match: /punjab|haryana|chandigarh|delhi/i, style: "sculptural terracotta-and-sandstone North Indian civic modernism, shaded tree-lined boulevards, cantilevered solar transit shelters, vivid smog-free blue skies" },
  { match: /odisha|bihar|jharkhand|chhattisgarh|madhya pradesh/i, style: "warm laterite-and-sandstone contemporary Indian civic craft, sculpted shaded plazas, lush banyan and amaltas urban canopies, sleek electric neighborhood mobility" },
  { match: /andhra|telangana|goa|puducherry|andaman/i, style: "coastal Indian stone-and-terracotta tropical modernism, breezy shaded colonnades, solar-sail promenades, lush coastal greenery, quiet electric mobility" },
];

function buildPrompt(loc) {
  const reg = REGION_STYLE.find((r) => r.match.test(`${loc.state} ${loc.city}`));
  const style = reg
    ? reg.style
    : "warm regional Indian stone-and-terracotta biophilic architecture, shaded solar-timber pavilions, lush native greenery, and sleek next-gen Indian electric mobility";

  if (loc.clueLevel === "minimal") {
    return (
      `Reimagine this exact Indian road/town photo as a bold, breathtaking, visionary India 2047 (+2 GDP doublings, ~$40k PPP—4x richer than today). ` +
      `Preserve the exact 16:9 camera perspective, road slope, surrounding hills/trees/climate, soil tones, and building footprints while removing all wires, clutter, rubble, and smog. ` +
      `Transform the architecture and streetscape with ${style}. ` +
      `CRITICAL GAMEPLAY RULE (HARD DIFFICULTY): Do NOT include any readable city names, town names, state names, district names, large commercial signs, or highway destination boards anywhere in the frame—rely purely on authentic regional terrain, vegetation, architecture, climate, road materials, and subtle everyday local life as visual clues. ` +
      `Ultra-photorealistic documentary architectural photography under a crisp natural sky (NOT sci-fi cyberpunk, NOT generic glass skyscrapers).`
    );
  }

  if (loc.clueLevel === "subtle") {
    return (
      `Reimagine this exact Indian town street photo as a bold, breathtaking, visionary India 2047 (+2 GDP doublings, ~$40k PPP—4x richer than today). ` +
      `Preserve the exact 16:9 camera angle, street geometry, trees, and building massing while removing all overhead wires, battered poles, clutter, and haze. ` +
      `Elevate the street with ${style}, patterned granite/sandstone footpaths, misting shade canopies, and sleek next-gen Indian electric vehicles and pedestrians. ` +
      `GAMEPLAY RULE (MEDIUM DIFFICULTY): Keep authentic regional architectural character and tiny subtle local script hints on small shopfronts, but do NOT print the city or state name on any big sign or gantry. ` +
      `Ultra-photorealistic documentary architectural photography, warm and optimistic.`
    );
  }

  return (
    `Reimagine this exact Indian city street photo as a bold, breathtaking, visionary India 2047 (+2 GDP doublings, ~$40k PPP—4x richer than today). ` +
    `Preserve the exact 16:9 camera angle, street layout, trees, and recognizable storefronts while removing all overhead cables, scaffolding, clutter, and smog. ` +
    `Elevate the entire street with ${style}, wide biophilic pedestrian promenades, solar-timber transit pavilions, sleek electric transit/auto-pods, and clean architectural bilingual local-script signage. ` +
    `Ultra-photorealistic documentary architectural photography under a crisp blue sky.`
  );
}

// Spiral offsets (in degrees, ~120m to ~600m) to snap a district centroid onto a real outdoor Street View road
const OFFSETS = [
  [0, 0],
  [0.0012, 0],
  [-0.0012, 0],
  [0, 0.0012],
  [0, -0.0012],
  [0.0025, 0.0025],
  [-0.0025, 0.0025],
  [0.0025, -0.0025],
  [-0.0025, -0.0025],
  [0.005, 0],
  [0, 0.005],
];

async function geocodeTownCenter(loc) {
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("address", `${loc.spot}, ${loc.city}, ${loc.state}, India`);
  url.searchParams.set("components", "country:IN");
  url.searchParams.set("key", GMAPS_KEY);
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  const hit = data.results?.[0]?.geometry?.location;
  return hit ? { lat: hit.lat, lng: hit.lng } : null;
}

async function findOutdoorPano(lat, lng) {
  for (const [dLat, dLng] of OFFSETS) {
    const url = new URL("https://maps.googleapis.com/maps/api/streetview/metadata");
    url.searchParams.set("location", `${(lat + dLat).toFixed(6)},${(lng + dLng).toFixed(6)}`);
    url.searchParams.set("radius", "250");
    url.searchParams.set("source", "outdoor");
    url.searchParams.set("key", GMAPS_KEY);
    const res = await fetch(url);
    if (!res.ok) continue;
    const meta = await res.json();
    if (meta.status === "OK" && meta.pano_id && meta.copyright?.includes("Google")) {
      return {
        panoId: meta.pano_id,
        lat: meta.location.lat,
        lng: meta.location.lng,
        date: meta.date || "",
      };
    }
  }
  return null;
}

async function fetchStreetViewBytes(panoId) {
  const heading = Math.floor(Math.random() * 8) * 45;
  const url = new URL("https://maps.googleapis.com/maps/api/streetview");
  url.searchParams.set("size", "640x360");
  url.searchParams.set("pano", panoId);
  url.searchParams.set("heading", String(heading));
  url.searchParams.set("pitch", "5");
  url.searchParams.set("fov", "85");
  url.searchParams.set("key", GMAPS_KEY);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Street View HTTP ${res.status}`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), heading };
}

async function uploadToFal(bytes, fileName) {
  const initRes = await fetch("https://rest.alpha.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3", {
    method: "POST",
    headers: { Authorization: `Key ${FAL_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ file_name: fileName, content_type: "image/jpeg" }),
  });
  if (!initRes.ok) throw new Error(`fal storage init ${initRes.status}`);
  const { upload_url, file_url } = await initRes.json();
  const putRes = await fetch(upload_url, {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: bytes,
  });
  if (!putRes.ok) throw new Error(`fal storage put ${putRes.status}`);
  return file_url;
}

async function runFalEdit(imageUrl, prompt) {
  const payload = MODEL_ID.includes("kontext")
    ? { prompt, image_url: imageUrl, aspect_ratio: "16:9", num_images: 1 }
    : { prompt, image_urls: [imageUrl], aspect_ratio: "16:9", resolution: "1K", num_images: 1 };

  const submitRes = await fetch(`https://queue.fal.run/${MODEL_ID}`, {
    method: "POST",
    headers: { Authorization: `Key ${FAL_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!submitRes.ok) throw new Error(`fal submit ${submitRes.status}: ${(await submitRes.text()).slice(0, 200)}`);
  const job = await submitRes.json();

  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const st = await (await fetch(job.status_url, { headers: { Authorization: `Key ${FAL_KEY}` } })).json();
    if (st.status === "COMPLETED") {
      const result = await (await fetch(job.response_url, { headers: { Authorization: `Key ${FAL_KEY}` } })).json();
      const outUrl = result?.images?.[0]?.url;
      if (!outUrl) throw new Error("No image url from fal");
      const imgRes = await fetch(outUrl);
      return new Uint8Array(await imgRes.arrayBuffer());
    }
    if (st.status === "FAILED" || st.status === "CANCELLED") {
      throw new Error(`fal job ${st.status}`);
    }
  }
  throw new Error("fal job timed out");
}

function loadJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

async function main() {
  const locations = loadJson(LOCATIONS_PATH, []);
  const deck = loadJson(DECK_JSON_PATH, []);
  const spendLog = loadJson(SPEND_LOG_PATH, { spentUsd: 0, count: 0 });
  const doneIds = new Set(deck.map((d) => d.id));
  const donePanos = new Set(deck.map((d) => d.panoId).filter(Boolean));

  console.log(`Loaded ${locations.length} candidate locations | Already done: ${deck.length} | Prior spend: $${spendLog.spentUsd.toFixed(2)}`);
  console.log(`Target: ${LIMIT} streets | Budget cap: $${BUDGET_USD.toFixed(2)} | Model: ${MODEL_ID} ($${COST_PER_IMG}/img) | Dry run: ${DRY_RUN}`);

  let idx = 0;
  let generatedThisRun = 0;
  let skippedNoPano = 0;
  let stopForBudget = false;

  function saveState() {
    fs.writeFileSync(DECK_JSON_PATH, JSON.stringify(deck, null, 2));
    fs.writeFileSync(SPEND_LOG_PATH, JSON.stringify(spendLog, null, 2));
  }

  async function workerLoop() {
    while (true) {
      if (stopForBudget || deck.length >= LIMIT) return;
      const myIdx = idx++;
      if (myIdx >= locations.length) return;
      const loc = locations[myIdx];
      if (doneIds.has(loc.id)) continue;

      if (!DRY_RUN && spendLog.spentUsd + COST_PER_IMG > BUDGET_USD) {
        stopForBudget = true;
        return;
      }

      try {
        // 1. Find real outdoor Street View pano (try direct coords, else geocode town center)
        let pano = await findOutdoorPano(loc.lat, loc.lng);
        if (!pano) {
          const geo = await geocodeTownCenter(loc);
          if (geo) pano = await findOutdoorPano(geo.lat, geo.lng);
        }
        if (!pano || donePanos.has(pano.panoId)) {
          skippedNoPano++;
          continue;
        }
        donePanos.add(pano.panoId);

        if (DRY_RUN) {
          console.log(`[DRY OK] ${loc.difficulty.padEnd(6)} ${loc.city}, ${loc.state} (${pano.date}) pano=${pano.panoId}`);
          generatedThisRun++;
          continue;
        }

        // Reserve budget atomically before calling fal.ai
        if (spendLog.spentUsd + COST_PER_IMG > BUDGET_USD) {
          stopForBudget = true;
          return;
        }
        spendLog.spentUsd = Number((spendLog.spentUsd + COST_PER_IMG).toFixed(4));
        spendLog.count += 1;

        const { bytes: svBytes, heading } = await fetchStreetViewBytes(pano.panoId);
        const todayFile = `${loc.id}_today.jpg`;
        const futureFile = `${loc.id}_2047.jpg`;
        fs.writeFileSync(path.join(OUT_IMG_DIR, todayFile), svBytes);

        const falUrl = await uploadToFal(svBytes, todayFile);
        const outBytes = await runFalEdit(falUrl, buildPrompt(loc));
        fs.writeFileSync(path.join(OUT_IMG_DIR, futureFile), outBytes);

        const entry = {
          id: loc.id,
          title: loc.spot,
          city: loc.city,
          state: loc.state,
          lat: pano.lat,
          lng: pano.lng,
          heading,
          panoId: pano.panoId,
          captureDate: pano.date,
          difficulty: loc.difficulty,
          clueLevel: loc.clueLevel,
          todayUrl: `assets/deck500/${todayFile}`,
          futureUrl: `assets/deck500/${futureFile}`,
          clues:
            loc.clueLevel === "minimal"
              ? ["Minimal-clue mode: read terrain, vegetation, roof pitch & climate", `State region: ${loc.state}`]
              : [`Regional vernacular architecture of ${loc.state}`, `${loc.spot}, ${loc.city}`],
          changes2047: `Transformed from Google Street View (${pano.date || "recent"}) into Visionary India 2047 (+2 GDP doublings).`,
        };

        deck.push(entry);
        doneIds.add(loc.id);
        generatedThisRun++;
        saveState();
        console.log(
          `[${deck.length}/${LIMIT}] $${spendLog.spentUsd.toFixed(2)}/$${BUDGET_USD} | ${loc.difficulty.padEnd(6)} | ${loc.city}, ${loc.state}`
        );
      } catch (err) {
        // Refund budget reservation if fal failed
        if (!DRY_RUN) {
          spendLog.spentUsd = Math.max(0, Number((spendLog.spentUsd - COST_PER_IMG).toFixed(4)));
          spendLog.count = Math.max(0, spendLog.count - 1);
        }
        console.error(`[ERR] ${loc.city}, ${loc.state}: ${err.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => workerLoop()));
  if (!DRY_RUN) saveState();

  console.log(
    `\nFinished: +${generatedThisRun} this run | Total in assets/deck.json: ${deck.length} | Skipped (no outdoor pano): ${skippedNoPano} | Total spend: $${spendLog.spentUsd.toFixed(2)}`
  );
  if (stopForBudget) {
    console.log(`Stopped cleanly at the $${BUDGET_USD.toFixed(2)} batch budget cap.`);
  }
}

main();
