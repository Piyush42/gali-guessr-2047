#!/usr/bin/env node
/**
 * Polite, resumable Wikimedia Commons geosearch scanner across all 580 Indian locations.
 * Respects Wikimedia rate limits (concurrency=3 + 250ms spacing + 429 backoff).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const LOCS = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "locations_550.json"), "utf8"));
const OUT = path.join(ROOT, "scripts", "wikimedia_candidates.json");

const BAD_TITLE = /map|logo|flag|portrait|selfie|interior|museum|seal|coat|diagram|chart|poster|ticket|coin|stamp|manuscript|flower|bird|butterfly|insect|spider|leaf|fruit|dish|food|curry|biryani|thali|snack|grave|tomb|plaque|inscription|sculpture|idol|deity|statue|closeup|close-up|macro|animal|cow_close|dog|cat|monkey|snake|lizard|frog|mushroom|fungus|cricket_match|wedding|ceremony|festival_crowd|person|man_|woman_|girl_|boy_|child|school_children|students|group_photo|award|inauguration|meeting|conference|seminar|rally|protest|newspaper|book_cover|painting|drawing|sketch|watermark|wikipedia|wiki|svg|pdf|tif|ogg|webm/i;
const STREET_BOOST = /street|road|rd\b|bazaar|bazar|market|chowk|marg|highway|\bnh\b|bridge|square|junction|station|town|city|ghat|lane|avenue|circle|crossing|bus_stand|stand|center|centre|downtown|main_|view_of|panoramio|colony|nagar|puram|gate|fort_road|mg_road|mall_road|hill_road|veng/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchWithRetry(url, tries = 4) {
  for (let t = 0; t < tries; t++) {
    const res = await fetch(url, {
      headers: { "User-Agent": "GaliGuessr2047Bot/1.0 (https://github.com/Piyush42/gali-guessr-2047; educational)" },
    });
    if (res.status === 429 || res.status >= 500) {
      await sleep(1200 * (t + 1));
      continue;
    }
    if (!res.ok) return null;
    return await res.json();
  }
  return null;
}

function scorePages(pages, loc) {
  const scored = [];
  for (const p of pages) {
    const ii = p.imageinfo?.[0];
    if (!ii || !/^image\/jpeg$/i.test(ii.mime)) continue;
    if ((ii.width || 0) < 800 || (ii.height || 0) < 500) continue;
    const ratio = ii.width / ii.height;
    if (ratio < 1.25 || ratio > 2.2) continue;
    if (BAD_TITLE.test(p.title)) continue;
    const desc = (ii.extmetadata?.ImageDescription?.value || "").replace(/<[^>]+>/g, " ");
    if (BAD_TITLE.test(desc.slice(0, 180))) continue;

    let score = 0;
    if (STREET_BOOST.test(p.title)) score += 10;
    if (STREET_BOOST.test(desc)) score += 5;
    if (ratio >= 1.45 && ratio <= 1.85) score += 3;
    if (ii.width >= 1600) score += 2;
    if (/temple|mosque|church|palace|fort|monument/i.test(p.title) && !STREET_BOOST.test(p.title)) score -= 3;
    scored.push({
      score,
      title: p.title,
      thumbUrl: ii.thumburl || ii.url,
      origUrl: ii.url,
      lat: p.coordinates?.[0]?.lat ?? loc.lat,
      lng: p.coordinates?.[0]?.lon ?? loc.lng,
      author: (ii.extmetadata?.Artist?.value || "").replace(/<[^>]+>/g, "").trim().slice(0, 80),
      license: (ii.extmetadata?.LicenseShortName?.value || "CC").slice(0, 40),
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

async function findPhoto(loc) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${loc.lat}|${loc.lng}&ggsradius=10000&ggsnamespace=6&ggslimit=25&prop=imageinfo|coordinates&iiprop=url|size|mime|extmetadata&iiurlwidth=1024&format=json`;
  const data = await fetchWithRetry(url);
  if (data) {
    const scored = scorePages(Object.values(data.query?.pages || []), loc);
    if (scored.length && scored[0].score >= 0) {
      return { ...loc, wikimedia: scored[0] };
    }
  }

  // Fallback: exact city + state Commons file search (catches towns whose photos lack EXIF GPS)
  await sleep(180);
  const q = `"${loc.city}" "${loc.state}"`;
  const sUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(q)}&gsrlimit=15&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1024&format=json`;
  const sData = await fetchWithRetry(sUrl);
  if (sData) {
    const scored = scorePages(Object.values(sData.query?.pages || []), loc);
    if (scored.length && scored[0].score >= 3) {
      return { ...loc, wikimedia: scored[0] };
    }
  }
  return { ...loc, wikimedia: null };
}

async function main() {
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : [];
  const byId = new Map(prev.map((r) => [r.id, r]));
  const results = LOCS.map((l) => byId.get(l.id) || { ...l, wikimedia: null });

  let cursor = 0;
  let found = results.filter((r) => r.wikimedia).length;
  let scannedThisRun = 0;

  async function worker() {
    while (true) {
      const i = cursor++;
      if (i >= results.length) return;
      if (results[i].wikimedia) continue;
      const r = await findPhoto(results[i]);
      results[i] = r;
      scannedThisRun++;
      if (r.wikimedia) found++;
      if (scannedThisRun % 40 === 0) {
        fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
        console.log(`Progress: scanned +${scannedThisRun} (idx ${i + 1}/${results.length}) | total with real photo: ${found}`);
      }
      await sleep(220);
    }
  }

  await Promise.all([worker(), worker(), worker()]);
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));

  const usedUrls = new Set();
  const byDiff = { easy: 0, medium: 0, hard: 0 };
  let uniqueFound = 0;
  for (const r of results) {
    if (r.wikimedia && !usedUrls.has(r.wikimedia.origUrl)) {
      usedUrls.add(r.wikimedia.origUrl);
      uniqueFound++;
      byDiff[r.difficulty] = (byDiff[r.difficulty] || 0) + 1;
    }
  }
  console.log(`\nDone! Unique real Indian photos: ${uniqueFound}/${results.length} | By difficulty:`, byDiff);
}

main();
