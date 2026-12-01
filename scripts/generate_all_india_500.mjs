#!/usr/bin/env node
/**
 * Master 500+ India 2047 Street Deck Generator for Gali Guessr 2047.
 *
 * Strategy:
 *   1. Converts the 10 verified Google Street View pairs (assets/streets/) into crisp WebP.
 *   2. For every location in scripts/wikimedia_candidates.json:
 *        - If a unique real Wikimedia Commons photo exists -> downloads it, compresses Today WebP,
 *          and transforms it via `fal-ai/nano-banana-2/edit` ($0.08/img) into Visionary 2047 WebP.
 *        - Otherwise (remote Northeast / tiny Tier-3/4 towns without Commons street photos) ->
 *          generates an ultra-grounded, minimal-clue 2047 street scene via `fal-ai/nano-banana-2`
 *          text-to-image ($0.08/img) tailored to that exact town's terrain, flora, and vernacular craft.
 *   3. Compresses every image via ffmpeg (`libwebp`) so 510+ streets fit cleanly (~70 MB) on GitHub Pages!
 *   4. Resumable: checkpoints assets/deck.json every 5 completed images; stops cleanly if budget/credits hit.
 */

import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CAND_PATH = path.join(ROOT, "scripts", "wikimedia_candidates.json");
const BHARAT_DATA = process.env.BHARAT_DATA || path.resolve(ROOT, "..", "indiaciv", "data.json");
const OUT_DIR = path.join(ROOT, "assets", "deck500");
const DECK_PATH = path.join(ROOT, "assets", "deck.json");
const TMP_DIR = path.join(ROOT, "scripts", ".tmp_img");

const FAL_KEY = process.env.FAL_KEY || "";
if (!FAL_KEY) {
  console.error("Set FAL_KEY environment variable before running generate_all_india_500.mjs");
  process.exit(1);
}

const args = process.argv.slice(2);
const getArg = (k, d) => {
  const i = args.indexOf(k);
  return i !== -1 && args[i + 1] ? args[i + 1] : d;
};
const TARGET = Number(getArg("--target", "510"));
const CONCURRENCY = Math.max(1, Math.min(16, Number(getArg("--concurrency", "10"))));
const BUDGET_USD = Number(getArg("--budget-usd", "78"));
const COST_PER_IMG = 0.08;

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

// Load Bharat Civ district stats for rich civic reveal cards
const bharat = JSON.parse(fs.readFileSync(BHARAT_DATA, "utf8"));
const districtStats = new Map();
for (const d of bharat.districts || []) {
  districtStats.set(`${d.name.toLowerCase()}|${(d.census_state || "").toLowerCase()}`, d);
  districtStats.set(d.name.toLowerCase(), d);
}

function getRegionInfo(state) {
  const s = (state || "").toLowerCase();
  if (/assam|meghalaya|mizoram|manipur|nagaland|tripura|arunachal|sikkim/.test(s)) {
    return {
      region: "Northeast India",
      vibe: "Northeast Indian hillside vernacular architecture—warm engineered bamboo-and-timber cantilevers, pitched monsoon-proof dark-slate solar roofs, stone retaining walls draped in lush ferns and orchids, covered rain walkways, misty green hills, and compact quiet electric hill shuttle pods",
      clue: "Pitched monsoon roofs, bamboo-timber hill architecture, and subtropical mountain flora",
    };
  }
  if (/himachal|uttarakhand|jammu|kashmir|ladakh/.test(s)) {
    return {
      region: "Himalayan North",
      vibe: "Himalayan kath-kuni carved stone-and-deodar-timber sustainable mountain architecture, slate solar roofs, crisp alpine sunlight, heated stone pedestrian decks, terraced pine/mountain slopes, and silent electric mountain shuttles",
      clue: "Deodar timber & stone mountain craft, steep slopes, and crisp Himalayan air",
    };
  }
  if (/rajasthan|gujarat/.test(s)) {
    return {
      region: "West India & Arid Heritage",
      vibe: "carved Rajputana / Gujarati sandstone jharokhas and stepwell-inspired shaded arcades, lotus-ribbed tensile sun-shade sails, inlaid stone cooling promenades with fine summer misting arches, bougainvillea courtyards, and quiet electric heritage shuttles",
      clue: "Sandstone jharokhas, sun-shaded arcades, and arid-climate evaporative cooling design",
    };
  }
  if (/maharashtra|goa/.test(s)) {
    return {
      region: "Deccan & Konkan",
      vibe: "Deccan basalt-and-warm-terracotta Indian modernism, carved timber wada-inspired shaded balconies, lush gulmohar and rain trees, terracotta cycle lanes, and sleek black-and-gold or yellow electric auto-pods",
      clue: "Warm basalt & terracotta facades, timber verandas, and Deccan/Konkan foliage",
    };
  }
  if (/kerala/.test(s)) {
    return {
      region: "Malabar Coast",
      vibe: "laterite-and-teak tropical modernism with sweeping pitched terracotta solar-tile roofs, rain-fed bioswale walkways under towering coconut palms and jackfruit trees, and clean compact electric shuttles",
      clue: "Pitched clay-tile roofs, laterite stone, and dense coconut-palm rain-garden streets",
    };
  }
  if (/tamil nadu|puducherry/.test(s)) {
    return {
      region: "Coromandel & Deep South",
      vibe: "Chola-inspired carved granite colonnades, warm terracotta solar louvers, misting tropical shade pavilions, jasmine-and-marigold neighborhood spaces, and sleek yellow-and-white electric pods",
      clue: "Carved granite colonnades, terracotta sun louvers, and tropical coastal palms",
    };
  }
  if (/karnataka/.test(s)) {
    return {
      region: "Deccan South & Garden Cities",
      vibe: "biophilic Bangalore terracotta-and-timber architecture overflowing with magenta bougainvillea and ferns, giant overarching rain-tree boulevards, grass-bedded transit tracks, and sleek yellow-and-green electric auto-pods",
      clue: "Terracotta-and-timber biophilic facades, huge rain-tree canopies, and yellow-green pods",
    };
  }
  if (/andhra|telangana/.test(s)) {
    return {
      region: "Telugu Deccan & East Coast",
      vibe: "sculpted Deccan granite-and-terracotta contemporary architecture, curved shaded civic pergolas, solar-canopy bus-rapid-transit corridors, lush neem/tamarind avenues, and sleek electric pods",
      clue: "Deccan granite civic architecture, wide shaded avenues, and dry-tropical flora",
    };
  }
  if (/west bengal|odisha/.test(s)) {
    return {
      region: "Eastern Plains & Delta",
      vibe: "vaulted Bengal terracotta and Kalinga laterite arched verandas, warm timber louvers, lush banyan-shaded promenades, sunlit craft and book pavilions, and sleek heritage electric trams or yellow-accent pods",
      clue: "Arched terracotta/laterite colonnades, lush humid delta greenery, and eastern craft",
    };
  }
  if (/punjab|haryana|chandigarh|delhi/.test(s)) {
    return {
      region: "Northern Plains",
      vibe: "sculptural Dholpur sandstone-and-brick civic modernism with carved stone jaali screens, cantilevered timber-and-solar transit gateways, wide tree-lined cycle boulevards, and vivid smog-free blue skies",
      clue: "Red-and-cream sandstone civic architecture, wide planned avenues, and northern trees",
    };
  }
  if (/andaman|lakshadweep/.test(s)) {
    return {
      region: "Indian Islands",
      vibe: "breezy coral-limestone and sustainable timber island modernism, curved woven-solar shade sails, turquoise sea glimpses through coconut groves, boardwalk promenades, and silent open-air electric island shuttles",
      clue: "Tropical island timber-and-stone boardwalks, coconut groves, and sea breeze",
    };
  }
  return {
    region: "Heartland & Gangetic Plains",
    vibe: "refined carved Chunar-sandstone and cream-plaster arcades with contemporary jali latticework, lush amaltas and neem shaded promenades, subtle summer misting arches, and sleek quiet electric shuttle pods",
    clue: "Carved sandstone arcades, wide Gangetic/central plains trees, and shaded stone walks",
  };
}

function buildEditPrompt(loc, info) {
  if (loc.clueLevel === "minimal") {
    return (
      `Reimagine this exact real Indian outdoor photo from ${loc.city}, ${loc.state} as a bold, breathtaking, visionary India 2047 (+2 GDP doublings, ~$40k PPP—4x richer than today). ` +
      `Preserve the exact 16:9 camera angle, road/terrain geometry, hills/trees/climate, and building footprints while removing ALL overhead wires, clutter, rubble, watermarks, and haze. ` +
      `Transform the streetscape and architecture with ${info.vibe}. ` +
      `CRITICAL HARD-MODE RULE: Include ZERO readable city names, town names, state names, billboards, or commercial signs anywhere in the image—rely strictly on authentic regional terrain, climate, vegetation, vernacular architecture, and everyday local life as clues. ` +
      `Ultra-photorealistic 35mm documentary architectural photography, natural daylight (NOT sci-fi cyberpunk, NOT Dubai skyscrapers).`
    );
  }
  if (loc.clueLevel === "subtle") {
    return (
      `Reimagine this exact real Indian town photo from ${loc.city}, ${loc.state} as a bold, breathtaking, visionary India 2047 (+2 GDP doublings, ~$40k PPP—4x richer than today). ` +
      `Preserve the exact 16:9 perspective, street layout, trees, and building massing while removing overhead cables, battered poles, clutter, and smog. ` +
      `Elevate the street with ${info.vibe}, wide patterned stone footpaths, subtle misting shade canopies, and sleek next-gen Indian electric vehicles and pedestrians. ` +
      `MEDIUM-MODE RULE: Keep authentic regional craft and tiny understated local-script shopfront texture, but NEVER write the city or state name on any sign. ` +
      `Ultra-photorealistic 35mm documentary architectural photography.`
    );
  }
  return (
    `Reimagine this exact real Indian city photo from ${loc.city}, ${loc.state} as a bold, breathtaking, visionary India 2047 (+2 GDP doublings, ~$40k PPP—4x richer than today). ` +
    `Preserve the exact 16:9 perspective, street geometry, trees, and landmarks while removing overhead wires, scaffolding, clutter, and smog. ` +
    `Elevate the entire street with ${info.vibe}, wide biophilic granite/sandstone promenades, shaded transit pavilions, sleek electric transit/auto-pods, and clean architectural bilingual local-script signage. ` +
    `Ultra-photorealistic 35mm documentary architectural photography under a vivid blue sky.`
  );
}

function buildTextPrompt(loc, info) {
  const noText =
    loc.clueLevel === "minimal"
      ? `CRITICAL HARD-MODE RULE: Include ZERO readable city names, town names, state names, billboards, or large text signs anywhere—only authentic terrain, climate, plants, road materials, regional vernacular architecture, and local people.`
      : `Keep authentic regional character and tiny understated local shopfront texture, with NO city or state name written on any sign.`;

  return (
    `Candid eye-level 16:9 Google Street View style documentary photograph of an authentic local town street in ${loc.city}, ${loc.state}, India in the year 2047 (+2 GDP doublings, ~$40k PPP—wealthy developed India). ` +
    `Show ${info.vibe}, accurately reflecting the exact real-world geography, topography, native vegetation, sunlight, and everyday street life of ${loc.city} (${loc.state}). ` +
    `${noText} ` +
    `Grounded, warm, lived-in photorealistic 35mm architectural photography (NOT sci-fi, NOT flying cars, NOT generic Dubai skyscrapers).`
  );
}

async function compressJpg(inBuf, outPath, maxWidth, quality) {
  const tmpIn = path.join(TMP_DIR, `in_${Date.now()}_${Math.random().toString(36).slice(2)}.img`);
  fs.writeFileSync(tmpIn, inBuf);
  try {
    await execFileAsync("sips", [
      "-s",
      "format",
      "jpeg",
      "-s",
      "formatOptions",
      String(quality),
      "--resampleWidth",
      String(maxWidth),
      tmpIn,
      "--out",
      outPath,
    ]);
  } finally {
    fs.rmSync(tmpIn, { force: true });
  }
}

async function uploadToFal(buf, fileName) {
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
    body: buf,
  });
  if (!putRes.ok) throw new Error(`fal storage put ${putRes.status}`);
  return file_url;
}

async function callFal(endpoint, payload) {
  const subRes = await fetch(`https://queue.fal.run/${endpoint}`, {
    method: "POST",
    headers: { Authorization: `Key ${FAL_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (subRes.status === 402 || subRes.status === 403) {
    const txt = await subRes.text();
    const err = new Error(`FAL_CREDITS_EXHAUSTED (${subRes.status}): ${txt.slice(0, 200)}`);
    err.fatal = true;
    throw err;
  }
  if (!subRes.ok) throw new Error(`fal submit ${subRes.status}: ${(await subRes.text()).slice(0, 200)}`);
  const job = await subRes.json();

  for (let i = 0; i < 70; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const stRes = await fetch(job.status_url, { headers: { Authorization: `Key ${FAL_KEY}` } });
    if (!stRes.ok) continue;
    const st = await stRes.json();
    if (st.status === "COMPLETED") {
      const res = await (await fetch(job.response_url, { headers: { Authorization: `Key ${FAL_KEY}` } })).json();
      const outUrl = res?.images?.[0]?.url;
      if (!outUrl) throw new Error("No output image URL");
      const imgRes = await fetch(outUrl);
      if (!imgRes.ok) throw new Error(`Download failed ${imgRes.status}`);
      return Buffer.from(await imgRes.arrayBuffer());
    }
    if (st.status === "FAILED" || st.status === "CANCELLED") {
      throw new Error(`fal job ${st.status}`);
    }
  }
  throw new Error("fal job timeout");
}

async function seedCuratedTen(deck, doneIds) {
  const TEN = [
    { id: "bengaluru", title: "100 Feet Rd, Indiranagar", city: "Bengaluru", state: "Karnataka", lat: 12.9784, lng: 77.6408, difficulty: "easy", clueLevel: "rich", today: "bengaluru_today.png", mid: "bengaluru_2037.jpg", future: "bengaluru_2047.jpg", captureDate: "Mar 2026" },
    { id: "varanasi", title: "36 Godowlia Rd, near Kashi Vishwanath", city: "Varanasi", state: "Uttar Pradesh", lat: 25.3095, lng: 83.0070, difficulty: "easy", clueLevel: "rich", today: "varanasi_today.png", mid: "varanasi_2037.jpg", future: "varanasi_2047.jpg", captureDate: "Oct 2025" },
    { id: "mumbai", title: "Marine Lines / Coastal Promenade", city: "Mumbai", state: "Maharashtra", lat: 18.9438, lng: 72.8232, difficulty: "easy", clueLevel: "rich", today: "mumbai_today.png", future: "mumbai_2047.jpg", captureDate: "Jan 2026" },
    { id: "kolkata", title: "Esplanade / Chowringhee Edge", city: "Kolkata", state: "West Bengal", lat: 22.5625, lng: 88.3519, difficulty: "easy", clueLevel: "rich", today: "kolkata_today.png", future: "kolkata_2047.jpg", captureDate: "Mar 2017" },
    { id: "delhi", title: "94 Tolstoy Rd / Janpath Metro", city: "New Delhi", state: "Delhi", lat: 28.6265, lng: 77.2190, difficulty: "easy", clueLevel: "rich", today: "delhi_today.png", future: "delhi_2047.jpg", captureDate: "Oct 2025" },
    { id: "chennai", title: "10 Club House Rd, Express Estates", city: "Chennai", state: "Tamil Nadu", lat: 13.0608, lng: 80.2639, difficulty: "easy", clueLevel: "rich", today: "chennai_today.png", future: "chennai_2047.jpg", captureDate: "Dec 2025" },
    { id: "lucknow", title: "Hazratganj Arcade", city: "Lucknow", state: "Uttar Pradesh", lat: 26.8491, lng: 80.9464, difficulty: "medium", clueLevel: "subtle", today: "lucknow_today.png", future: "lucknow_2047.jpg", captureDate: "Oct 2025" },
    { id: "kolhapur", title: "Rajarampuri Avenue", city: "Kolhapur", state: "Maharashtra", lat: 16.6994, lng: 74.2442, difficulty: "medium", clueLevel: "subtle", today: "kolhapur_today.png", future: "kolhapur_2047.jpg", captureDate: "May 2023" },
    { id: "shillong", title: "Laitumkhrah Hill Road", city: "Shillong", state: "Meghalaya", lat: 25.5703, lng: 91.8989, difficulty: "hard", clueLevel: "minimal", today: "shillong_today.png", future: "shillong_2047.jpg", captureDate: "May 2023" },
    { id: "aizawl", title: "33 Zarkawt Hillside Street", city: "Aizawl", state: "Mizoram", lat: 23.7367, lng: 92.7173, difficulty: "hard", clueLevel: "minimal", today: "aizawl_today.png", future: "aizawl_2047.jpg", captureDate: "Jan 2024" },
  ];

  const srcDir = path.join(ROOT, "assets", "streets");
  for (const t of TEN) {
    if (doneIds.has(t.id)) continue;
    const info = getRegionInfo(t.state);
    const dStat = districtStats.get(`${t.city.toLowerCase()}|${t.state.toLowerCase()}`) || districtStats.get(t.city.toLowerCase());
    const todayOut = path.join(OUT_DIR, `${t.id}_today.jpg`);
    const futureOut = path.join(OUT_DIR, `${t.id}_2047.jpg`);
    await compressJpg(fs.readFileSync(path.join(srcDir, t.today)), todayOut, 820, 72);
    await compressJpg(fs.readFileSync(path.join(srcDir, t.future)), futureOut, 1152, 76);
    let midUrl;
    if (t.mid && fs.existsSync(path.join(srcDir, t.mid))) {
      const midOut = path.join(OUT_DIR, `${t.id}_2037.jpg`);
      await compressJpg(fs.readFileSync(path.join(srcDir, t.mid)), midOut, 1152, 76);
      midUrl = `assets/deck500/${t.id}_2037.jpg`;
    }
    deck.push({
      id: t.id,
      title: t.title,
      city: t.city,
      state: t.state,
      region: info.region,
      lat: t.lat,
      lng: t.lng,
      difficulty: t.difficulty,
      clueLevel: t.clueLevel,
      captureDate: t.captureDate,
      source: "streetview",
      pop: dStat?.pop || null,
      urbanPct: dStat?.urban_hh || null,
      todayUrl: `assets/deck500/${t.id}_today.jpg`,
      ...(midUrl ? { midUrl } : {}),
      futureUrl: `assets/deck500/${t.id}_2047.jpg`,
      clues: [info.clue, `Region: ${info.region}`, `Google Street View verified (${t.captureDate})`],
      changes2047: `Transformed from real Google Street View (${t.captureDate}) into Visionary India 2047 (+2 GDP doublings).`,
    });
    doneIds.add(t.id);
  }
}

async function main() {
  const candidates = JSON.parse(fs.readFileSync(CAND_PATH, "utf8"));
  const deck = fs.existsSync(DECK_PATH) ? JSON.parse(fs.readFileSync(DECK_PATH, "utf8")) : [];
  const doneIds = new Set(deck.map((d) => d.id));
  const usedWikiUrls = new Set(deck.map((d) => d.wikiUrl).filter(Boolean));

  await seedCuratedTen(deck, doneIds);
  fs.writeFileSync(DECK_PATH, JSON.stringify(deck, null, 2));

  // Interleave easy, medium, hard candidates so even partial progress is balanced across all India!
  const remaining = candidates.filter((c) => !doneIds.has(c.id));
  const buckets = {
    hard: remaining.filter((c) => c.difficulty === "hard"),
    medium: remaining.filter((c) => c.difficulty === "medium"),
    easy: remaining.filter((c) => c.difficulty === "easy"),
  };
  // Within each bucket, prioritize locations that have a real Wikimedia source photo first!
  for (const k of Object.keys(buckets)) {
    buckets[k].sort((a, b) => (b.wikimedia ? 1 : 0) - (a.wikimedia ? 1 : 0));
  }
  const ordered = [];
  while (buckets.hard.length || buckets.medium.length || buckets.easy.length) {
    // Balanced 30% hard, 45% medium, 25% easy weave (2 medium, 1 hard, 1 easy, 1 medium, 1 hard...)
    for (const k of ["medium", "hard", "medium", "easy", "hard", "medium"]) {
      const next = buckets[k].shift();
      if (next) ordered.push(next);
    }
  }

  let cursor = 0;
  let spentThisRun = 0;
  let completedThisRun = 0;
  let fatalStop = false;

  const saveDeck = () => fs.writeFileSync(DECK_PATH, JSON.stringify(deck, null, 2));

  console.log(`Starting 500+ All-India 2047 generator | Existing: ${deck.length} | Target: ${TARGET} | Budget cap: $${BUDGET_USD} | Concurrency: ${CONCURRENCY}`);

  async function worker() {
    while (true) {
      if (fatalStop || deck.length >= TARGET || spentThisRun + COST_PER_IMG > BUDGET_USD) return;
      const i = cursor++;
      if (i >= ordered.length) return;
      const loc = ordered[i];
      if (doneIds.has(loc.id)) continue;

      const info = getRegionInfo(loc.state);
      const dStat =
        districtStats.get(`${loc.city.toLowerCase()}|${(loc.state || "").toLowerCase()}`) ||
        districtStats.get(loc.city.toLowerCase());

      // Reserve spend
      spentThisRun = Number((spentThisRun + COST_PER_IMG).toFixed(4));

      try {
        let todayUrl = null;
        let wikiUrl = null;
        let outBuf = null;
        let sourceType = "synth2047";
        let finalLat = loc.lat;
        let finalLng = loc.lng;

        // Try real Wikimedia Commons source photo first if unique & downloadable (with 429 retry)
        if (loc.wikimedia?.thumbUrl && !usedWikiUrls.has(loc.wikimedia.origUrl)) {
          usedWikiUrls.add(loc.wikimedia.origUrl);
          try {
            let imgRes = null;
            for (let attempt = 0; attempt < 4; attempt++) {
              imgRes = await fetch(loc.wikimedia.thumbUrl, {
                headers: { "User-Agent": "GaliGuessr2047Bot/1.0 (https://github.com/Piyush42/gali-guessr-2047; educational)" },
              });
              if (imgRes.status === 429 || imgRes.status >= 500) {
                await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
                continue;
              }
              break;
            }
            if (imgRes && imgRes.ok) {
              const rawToday = Buffer.from(await imgRes.arrayBuffer());
              if (rawToday.length > 20000) {
                const todayPath = path.join(OUT_DIR, `${loc.id}_today.jpg`);
                await compressJpg(rawToday, todayPath, 820, 72);
                const falSrcUrl = await uploadToFal(rawToday, `${loc.id}.jpg`);
                outBuf = await callFal("fal-ai/nano-banana-2/edit", {
                  prompt: buildEditPrompt(loc, info),
                  image_urls: [falSrcUrl],
                  aspect_ratio: "16:9",
                  resolution: "1K",
                  num_images: 1,
                });
                todayUrl = `assets/deck500/${loc.id}_today.jpg`;
                wikiUrl = loc.wikimedia.origUrl;
                sourceType = "wikimedia";
                finalLat = Number((loc.wikimedia.lat ?? loc.lat).toFixed(5));
                finalLng = Number((loc.wikimedia.lng ?? loc.lng).toFixed(5));
              }
            }
          } catch (wikiErr) {
            if (wikiErr.fatal) throw wikiErr;
            // Fallback to regional text-to-image below
          }
        }

        // Fallback: regionally grounded 2047 text-to-image for remote Northeast / small towns
        if (!outBuf) {
          outBuf = await callFal("fal-ai/nano-banana-2", {
            prompt: buildTextPrompt(loc, info),
            aspect_ratio: "16:9",
            resolution: "1K",
            num_images: 1,
          });
        }

        const futurePath = path.join(OUT_DIR, `${loc.id}_2047.jpg`);
        await compressJpg(outBuf, futurePath, 1152, 76);

        deck.push({
          id: loc.id,
          title: loc.spot,
          city: loc.city,
          state: loc.state,
          region: info.region,
          lat: finalLat,
          lng: finalLng,
          difficulty: loc.difficulty,
          clueLevel: loc.clueLevel,
          source: sourceType,
          ...(wikiUrl ? { wikiUrl } : {}),
          pop: dStat?.pop || null,
          urbanPct: dStat?.urban_hh || null,
          ...(todayUrl ? { todayUrl } : {}),
          futureUrl: `assets/deck500/${loc.id}_2047.jpg`,
          clues:
            loc.clueLevel === "minimal"
              ? [info.clue, "Minimal-clue mode: no readable city or state signs", `Region: ${info.region}`]
              : [info.clue, `Region: ${info.region}`, `${loc.spot}, ${loc.city}`],
          changes2047:
            sourceType === "wikimedia"
              ? `Transformed from a real geotagged ${loc.city} photograph into Visionary India 2047 (+2 GDP doublings).`
              : `Regional 2047 street vision of ${loc.city} (${loc.state}) reflecting local terrain, climate, and craft.`,
        });
        doneIds.add(loc.id);
        completedThisRun++;

        if (completedThisRun % 5 === 0) saveDeck();
        if (completedThisRun % 10 === 0 || deck.length >= TARGET) {
          const c = deck.reduce((a, x) => ((a[x.difficulty] = (a[x.difficulty] || 0) + 1), a), {});
          console.log(
            `[${deck.length}/${TARGET}] ~$${spentThisRun.toFixed(2)} | src=${sourceType.padEnd(9)} | ${loc.difficulty.padEnd(6)} | ${loc.city}, ${loc.state} | mix=${JSON.stringify(c)}`
          );
        }
      } catch (err) {
        spentThisRun = Math.max(0, Number((spentThisRun - COST_PER_IMG).toFixed(4)));
        if (err.fatal) {
          fatalStop = true;
          console.error(`STOPPING (${err.message})`);
          return;
        }
        console.error(`[WARN] ${loc.city}, ${loc.state}: ${err.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  saveDeck();
  const c = deck.reduce((a, x) => ((a[x.difficulty] = (a[x.difficulty] || 0) + 1), a), {});
  const srcCounts = deck.reduce((a, x) => ((a[x.source] = (a[x.source] || 0) + 1), a), {});
  console.log(`\nDONE! Total streets in deck.json: ${deck.length} | Run spend: ~$${spentThisRun.toFixed(2)}`);
  console.log("Difficulty mix:", c, "| Sources:", srcCounts);
}

main();
