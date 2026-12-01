/**
 * Gali Guessr 2047 — Cloudflare Worker API
 *
 * Routes:
 *   GET  /api/spend           -> Spend tracker + $80 hard-cap status
 *   GET  /api/geocode?q=...   -> India address search (Google Geocoding if key set, else OSM Photon)
 *   POST /api/generate        -> Transform an Indian street into 2037 (+1) or 2047 (+2) via fal.ai
 *                                Supports Google Street View Static API (when GOOGLE_MAPS_API_KEY is set)
 *                                AND direct photo upload fallback (base64 data URL).
 *   GET  /api/challenge/:id   -> Fetch a shareable player-created challenge
 *   GET  /api/image/:key      -> Serve cached image from R2
 */

const INDIA_BOUNDS = { minLat: 6.5, maxLat: 37.5, minLng: 68.0, maxLng: 97.5 };

const STATE_CLUES = [
  { match: /karnataka|bengaluru|bangalore|mysuru|mangaluru/i, script: "Kannada and English", vibe: "South Indian biophilic tropical-modernism with Bangalore terracotta louvers, cascading bougainvillea, towering rain trees, grass-track light rail, and sleek yellow-and-green autonomous electric auto-pods" },
  { match: /uttar pradesh|varanasi|lucknow|agra|prayagraj|kanpur/i, script: "Hindi (Devanagari) and English", vibe: "Neo-Kashi / Awadhi carved Chunar sandstone craftsmanship, sculpted stone torana wayfinding arches, warm brass lanterns, shaded sandstone pedestrian plazas, lotus shade canopies, and quiet teak-and-glass electric shuttles" },
  { match: /maharashtra|mumbai|pune|nagpur|nashik|thane/i, script: "Marathi (Devanagari) and English", vibe: "restored coastal Art Deco and Deccan basalt modernism with shaded promenades, cascading coastal gardens, sleek red electric double-decker buses, and streamlined black-and-gold electric taxi pods" },
  { match: /west bengal|kolkata|howrah|darjeeling|siliguri/i, script: "Bengali and English", vibe: "restored Bengal terracotta and cast-iron arched verandas, sunlit book-and-craft pavilions, lush grass-inlaid electric heritage trams, and sleek yellow-and-white electric taxi pods" },
  { match: /tamil nadu|chennai|madurai|coimbatore|trichy/i, script: "Tamil and English", vibe: "Chola-inspired carved granite colonnades, warm terracotta solar louvers, misting shade canopies, jasmine-framed neighborhood spaces, and sleek yellow-and-white electric auto-pods" },
  { match: /delhi|new delhi|noida|gurgaon|gurugram/i, script: "Hindi (Devanagari) and English", vibe: "Lutyens-inspired Dholpur red-and-cream sandstone civic pavilions, carved stone jaali screens, cantilevered timber-and-solar metro gateways, lush shaded rain-gardens, and smog-free vivid blue skies" },
  { match: /rajasthan|jaipur|udaipur|jodhpur|bikaner|ajmer/i, script: "Hindi (Devanagari) and English", vibe: "restored Rajputana pink/golden sandstone jharokhas, carved chhatri shade pavilions, inlaid stone pedestrian bazaars, terracotta cooling mist arches, and silent electric heritage shuttles" },
  { match: /kerala|kochi|thiruvananthapuram|kozhikode|thrissur/i, script: "Malayalam and English", vibe: "laterite-and-teak tropical modernism with pitched solar-tile roofs, rain-fed bioswale promenades, coconut-shaded cycleways, and electric water/road feeder shuttles" },
  { match: /telangana|andhra|hyderabad|visakhapatnam|vijayawada/i, script: "Telugu and English", vibe: "Deccan granite-and-terracotta contemporary architecture, arched civic shade pavilions, sleek elevated transit, lush urban canopies, and spotless granite footpaths" },
  { match: /gujarat|ahmedabad|surat|vadodara|rajkot/i, script: "Gujarati and English", vibe: "stepwell-inspired sandstone-and-timber shaded arcades, solar-canopy cycle boulevards, clean electric BRT corridors, and vibrant restored pol heritage facades" },
];

function corsHeaders(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}

function json(data, status = 200, env = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(env),
    },
  });
}

function inIndia(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= INDIA_BOUNDS.minLat &&
    lat <= INDIA_BOUNDS.maxLat &&
    lng >= INDIA_BOUNDS.minLng &&
    lng <= INDIA_BOUNDS.maxLng
  );
}

function buildPrompt({ label, state, tier }) {
  const hint = STATE_CLUES.find((c) => c.match.test(`${label} ${state}`));
  const script = hint ? hint.script : "the authentic local Indian regional script and English";
  const vibe = hint
    ? hint.vibe
    : "warm regional Indian stone-and-terracotta biophilic architecture, shaded timber-and-solar transit pavilions, rain-garden promenades, and sleek next-gen Indian electric transit pods";

  if (tier === "2037") {
    return (
      `Transform this real Indian street photo into the year 2037 (+1 GDP doubling, ~$20k PPP, clean civic catch-up). ` +
      `Preserve the exact 16:9 street perspective, building footprints, trees, and recognizable local businesses while completely removing any UI overlays, watermarks, tangled overhead cables, plastic tarps, rubble, and smog. ` +
      `Upgrade to buried utilities, smooth asphalt with crisp lane markings, continuous concrete footpaths with kerbs and guardrails, clean modern commercial storefronts, refreshed bilingual ${script} wayfinding signs, electric city buses and neat electric auto-rickshaws, under a bright clean sky. ` +
      `Photorealistic documentary street photography, unmistakably India.`
    );
  }

  return (
    `Reimagine this exact Indian street photo as a bold, breathtaking, visionary India 2047 (+2 GDP doublings, ~$40k PPP—four times richer than today). ` +
    `Preserve the exact 16:9 camera angle, street geometry, mature trees, and recognizable local landmarks/shops while completely removing any UI overlays, watermarks, blurred camera cars, tangled overhead wires, chipped paint, clutter, and haze. ` +
    `Elevate the entire street with ${vibe}. ` +
    `Keep bilingual ${script} signage integrated cleanly into architectural stone and brass. ` +
    `Include spotless patterned granite or sandstone pedestrian promenades, subtle summer misting shade canopies, thriving urban greenery, and candid everyday Indian street life under a vivid, smog-free blue sky. ` +
    `Ultra-photorealistic documentary architectural photography (35mm lens, natural light, lived-in realism—NOT dark cyberpunk, NOT generic Dubai skyscrapers).`
  );
}

async function getSpendState(env) {
  const capCents = Number(env.BUDGET_CAP_CENTS || 8000);
  const costPerImageCents = Number(env.COST_PER_IMAGE_CENTS || 15);
  const model = env.MODEL_ID || "fal-ai/nano-banana-pro/edit";
  const spentCents = Number((await env.STATE.get("spend:cents")) || 0);
  const totalGenerations = Number((await env.STATE.get("spend:count")) || 0);
  const paused = spentCents + costPerImageCents > capCents;
  return {
    model,
    costPerImageCents,
    spentCents,
    spentUsd: Number((spentCents / 100).toFixed(2)),
    capCents,
    capUsd: Number((capCents / 100).toFixed(2)),
    remainingCents: Math.max(0, capCents - spentCents),
    remainingUsd: Number((Math.max(0, capCents - spentCents) / 100).toFixed(2)),
    totalGenerations,
    paused,
    streetViewEnabled: Boolean(env.GOOGLE_MAPS_API_KEY),
  };
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function uploadBytesToFal(bytes, contentType, fileName, falKey) {
  const initRes = await fetch("https://rest.alpha.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3", {
    method: "POST",
    headers: {
      Authorization: `Key ${falKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file_name: fileName, content_type: contentType }),
  });
  if (!initRes.ok) {
    throw new Error(`fal storage init failed (${initRes.status}): ${await initRes.text()}`);
  }
  const { upload_url, file_url } = await initRes.json();
  const putRes = await fetch(upload_url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: bytes,
  });
  if (!putRes.ok) {
    throw new Error(`fal storage upload failed (${putRes.status})`);
  }
  return file_url;
}

async function runFalImageEdit({ modelId, imageUrl, prompt, falKey }) {
  const payload = modelId.includes("kontext")
    ? { prompt, image_url: imageUrl, aspect_ratio: "16:9", num_images: 1 }
    : { prompt, image_urls: [imageUrl], aspect_ratio: "16:9", resolution: "1K", num_images: 1 };

  const submitRes = await fetch(`https://queue.fal.run/${modelId}`, {
    method: "POST",
    headers: {
      Authorization: `Key ${falKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!submitRes.ok) {
    throw new Error(`fal queue submit failed (${submitRes.status}): ${(await submitRes.text()).slice(0, 300)}`);
  }
  const job = await submitRes.json();

  for (let attempt = 0; attempt < 45; attempt++) {
    await new Promise((r) => setTimeout(r, 1500));
    const statusRes = await fetch(job.status_url, {
      headers: { Authorization: `Key ${falKey}` },
    });
    const st = await statusRes.json();
    if (st.status === "COMPLETED") {
      const resultRes = await fetch(job.response_url, {
        headers: { Authorization: `Key ${falKey}` },
      });
      const result = await resultRes.json();
      const outUrl = result?.images?.[0]?.url;
      if (!outUrl) throw new Error("fal returned no output image URL");
      return outUrl;
    }
    if (st.status === "FAILED" || st.status === "CANCELLED") {
      throw new Error(`fal generation ${st.status}`);
    }
  }
  throw new Error("fal generation timed out");
}

async function fetchGoogleStreetView(lat, lng, heading, apiKey) {
  const metaUrl = new URL("https://maps.googleapis.com/maps/api/streetview/metadata");
  metaUrl.searchParams.set("location", `${lat},${lng}`);
  metaUrl.searchParams.set("source", "outdoor");
  metaUrl.searchParams.set("key", apiKey);

  const metaRes = await fetch(metaUrl);
  const meta = await metaRes.json();
  if (meta.status !== "OK" || !meta.pano_id) {
    return null;
  }

  const imgUrl = new URL("https://maps.googleapis.com/maps/api/streetview");
  imgUrl.searchParams.set("size", "640x360");
  imgUrl.searchParams.set("pano", meta.pano_id);
  if (Number.isFinite(heading)) imgUrl.searchParams.set("heading", String(Math.round(heading)));
  imgUrl.searchParams.set("pitch", "4");
  imgUrl.searchParams.set("fov", "85");
  imgUrl.searchParams.set("key", apiKey);

  const imgRes = await fetch(imgUrl);
  if (!imgRes.ok) throw new Error(`Street View fetch failed (${imgRes.status})`);
  const bytes = new Uint8Array(await imgRes.arrayBuffer());
  return {
    panoId: meta.pano_id,
    lat: meta.location?.lat ?? lat,
    lng: meta.location?.lng ?? lng,
    date: meta.date || "",
    bytes,
    contentType: imgRes.headers.get("content-type") || "image/jpeg",
  };
}

function decodeDataUrl(dataUrl) {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || "");
  if (!match) return null;
  const contentType = match[1] === "image/jpg" ? "image/jpeg" : match[1];
  const bin = atob(match[2]);
  if (bin.length > 5 * 1024 * 1024) throw new Error("Uploaded photo must be under 5 MB");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, contentType };
}

async function handleGeocode(url, env) {
  const q = (url.searchParams.get("q") || "").trim();
  if (q.length < 2) return json({ results: [] }, 200, env);

  if (env.GOOGLE_MAPS_API_KEY) {
    const gUrl = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    gUrl.searchParams.set("address", q);
    gUrl.searchParams.set("components", "country:IN");
    gUrl.searchParams.set("key", env.GOOGLE_MAPS_API_KEY);
    const res = await fetch(gUrl);
    const data = await res.json();
    const results = (data.results || []).slice(0, 5).map((r) => {
      const stateComp = (r.address_components || []).find((c) => c.types?.includes("administrative_area_level_1"));
      const cityComp = (r.address_components || []).find((c) => c.types?.includes("locality"));
      return {
        label: r.formatted_address,
        city: cityComp?.long_name || "",
        state: stateComp?.long_name || "",
        lat: r.geometry.location.lat,
        lng: r.geometry.location.lng,
      };
    });
    return json({ source: "google", results }, 200, env);
  }

  // Free OpenStreetMap Photon fallback biased to India
  const pUrl = new URL("https://photon.komoot.io/api/");
  pUrl.searchParams.set("q", `${q}, India`);
  pUrl.searchParams.set("limit", "6");
  pUrl.searchParams.set("lat", "22.5");
  pUrl.searchParams.set("lon", "79.0");
  const res = await fetch(pUrl, { headers: { "User-Agent": "GaliGuessr2047/1.0" } });
  const data = await res.json();
  const results = (data.features || [])
    .map((f) => {
      const [lng, lat] = f.geometry.coordinates;
      const p = f.properties || {};
      const parts = [p.name, p.street, p.district, p.city, p.state].filter(Boolean);
      return {
        label: [...new Set(parts)].join(", "),
        city: p.city || p.district || p.name || "",
        state: p.state || "",
        lat,
        lng,
      };
    })
    .filter((r) => inIndia(r.lat, r.lng))
    .slice(0, 5);
  return json({ source: "photon", results }, 200, env);
}

async function handleGenerate(request, url, env) {
  if (!env.FAL_KEY) {
    return json({ error: "Server missing FAL_KEY secret" }, 503, env);
  }

  const body = await request.json().catch(() => null);
  if (!body) return json({ error: "Invalid JSON body" }, 400, env);

  const tier = body.tier === "2037" ? "2037" : "2047";
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  const label = String(body.label || "Indian Street").slice(0, 140);
  const city = String(body.city || "").slice(0, 80);
  const state = String(body.state || "").slice(0, 80);
  const heading = body.heading != null ? Number(body.heading) : undefined;

  if (!inIndia(lat, lng)) {
    return json({ error: "Location must be inside India" }, 400, env);
  }

  // 1. Obtain source street bytes: Google Street View Static API OR uploaded photo fallback
  let sourceBytes;
  let sourceMime;
  let cacheKey;
  let finalLat = lat;
  let finalLng = lng;
  let captureDate = "";

  if (body.photoDataUrl) {
    const decoded = decodeDataUrl(body.photoDataUrl);
    if (!decoded) return json({ error: "Invalid photo upload (JPEG, PNG, or WebP required)" }, 400, env);
    sourceBytes = decoded.bytes;
    sourceMime = decoded.contentType;
    const hash = await sha256Hex(sourceBytes);
    cacheKey = `photo:${hash.slice(0, 24)}:${tier}`;
  } else if (env.GOOGLE_MAPS_API_KEY) {
    const sv = await fetchGoogleStreetView(lat, lng, heading, env.GOOGLE_MAPS_API_KEY);
    if (!sv) {
      return json(
        {
          error: "No outdoor Google Street View found at this spot. Try a nearby main road or upload a street photo.",
          code: "NO_STREET_VIEW",
        },
        404,
        env
      );
    }
    sourceBytes = sv.bytes;
    sourceMime = sv.contentType;
    finalLat = sv.lat;
    finalLng = sv.lng;
    captureDate = sv.date;
    const bucketHeading = Number.isFinite(heading) ? Math.round(heading / 45) * 45 : "auto";
    cacheKey = `pano:${sv.panoId}:${bucketHeading}:${tier}`;
  } else {
    return json(
      {
        error: "Google Street View API key is not configured yet—please upload a photo of your street to generate it now.",
        code: "STREET_VIEW_KEY_MISSING",
      },
      400,
      env
    );
  }

  // 2. Check cache first (cached hits are ALWAYS free, even if the $80 cap is reached!)
  const cachedId = await env.STATE.get(`cache:${cacheKey}`);
  if (cachedId) {
    const existing = await env.STATE.get(`challenge:${cachedId}`, { type: "json" });
    if (existing) {
      return json(
        {
          cached: true,
          challengeId: cachedId,
          ...existing,
          spend: await getSpendState(env),
        },
        200,
        env
      );
    }
  }

  // 3. Enforce $80 hard spend cap BEFORE spending a cent
  const spend = await getSpendState(env);
  if (spend.paused) {
    return json(
      {
        error: `Generation paused at the $${spend.capUsd.toFixed(2)} budget cap. Cached streets and the curated 2047 game still work for free.`,
        code: "BUDGET_CAP_REACHED",
        spend,
      },
      402,
      env
    );
  }

  // 4. Per-IP daily rate limit (prevents bots draining credits)
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const day = new Date().toISOString().slice(0, 10);
  const ipKey = `rl:${day}:${ip}`;
  const ipLimit = Number(env.DAILY_IP_LIMIT || 4);
  const ipCount = Number((await env.STATE.get(ipKey)) || 0);
  if (ipCount >= ipLimit) {
    return json(
      {
        error: `Daily limit reached (${ipLimit} custom streets per day). Try again tomorrow or play the free 2047 deck!`,
        code: "RATE_LIMITED",
      },
      429,
      env
    );
  }

  // 5. Upload source image to fal CDN, run flagship image edit
  const sourceUrl = await uploadBytesToFal(
    sourceBytes,
    sourceMime,
    `street_${Date.now()}.${sourceMime.includes("png") ? "png" : "jpg"}`,
    env.FAL_KEY
  );
  const prompt = buildPrompt({ label, state, tier });
  const generatedRemoteUrl = await runFalImageEdit({
    modelId: spend.model,
    imageUrl: sourceUrl,
    prompt,
    falKey: env.FAL_KEY,
  });

  // 6. Persist both Today + Future images in R2 (for instant zero-cost replay & friend challenges)
  const outRes = await fetch(generatedRemoteUrl);
  const outBytes = new Uint8Array(await outRes.arrayBuffer());
  const outMime = outRes.headers.get("content-type") || "image/jpeg";

  const challengeId = crypto.randomUUID().slice(0, 10);
  const todayKey = `${challengeId}_today.${sourceMime.includes("png") ? "png" : "jpg"}`;
  const futureKey = `${challengeId}_${tier}.jpg`;

  await Promise.all([
    env.IMAGES.put(todayKey, sourceBytes, { httpMetadata: { contentType: sourceMime } }),
    env.IMAGES.put(futureKey, outBytes, { httpMetadata: { contentType: outMime } }),
  ]);

  const baseOrigin = url.origin;
  const challengeRecord = {
    id: challengeId,
    title: label,
    city: city || label.split(",")[0],
    state: state || "India",
    lat: finalLat,
    lng: finalLng,
    tier,
    captureDate,
    model: spend.model,
    todayUrl: `${baseOrigin}/api/image/${todayKey}`,
    futureUrl: `${baseOrigin}/api/image/${futureKey}`,
    createdAt: new Date().toISOString(),
  };

  // 7. Update spend counter + IP rate limit + cache
  const nextSpendCents = spend.spentCents + spend.costPerImageCents;
  await Promise.all([
    env.STATE.put("spend:cents", String(nextSpendCents)),
    env.STATE.put("spend:count", String(spend.totalGenerations + 1)),
    env.STATE.put(ipKey, String(ipCount + 1), { expirationTtl: 86400 }),
    env.STATE.put(`challenge:${challengeId}`, JSON.stringify(challengeRecord)),
    env.STATE.put(`cache:${cacheKey}`, challengeId),
  ]);

  return json(
    {
      cached: false,
      challengeId,
      ...challengeRecord,
      spend: await getSpendState(env),
    },
    200,
    env
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(env) });
    }

    try {
      if (url.pathname === "/api/spend" && request.method === "GET") {
        return json(await getSpendState(env), 200, env);
      }

      if (url.pathname === "/api/geocode" && request.method === "GET") {
        return await handleGeocode(url, env);
      }

      if (url.pathname === "/api/generate" && request.method === "POST") {
        return await handleGenerate(request, url, env);
      }

      if (url.pathname.startsWith("/api/challenge/") && request.method === "GET") {
        const id = url.pathname.replace("/api/challenge/", "").replace(/[^a-zA-Z0-9_-]/g, "");
        const rec = await env.STATE.get(`challenge:${id}`, { type: "json" });
        if (!rec) return json({ error: "Challenge not found" }, 404, env);
        return json(rec, 200, env);
      }

      if (url.pathname.startsWith("/api/image/") && request.method === "GET") {
        const key = url.pathname.replace("/api/image/", "").replace(/[^a-zA-Z0-9_.-]/g, "");
        const obj = await env.IMAGES.get(key);
        if (!obj) return new Response("Not found", { status: 404, headers: corsHeaders(env) });
        const headers = new Headers(corsHeaders(env));
        obj.writeHttpMetadata(headers);
        headers.set("Cache-Control", "public, max-age=31536000, immutable");
        return new Response(obj.body, { headers });
      }

      return json({ error: "Not found" }, 404, env);
    } catch (err) {
      return json({ error: err?.message || "Unexpected worker error" }, 500, env);
    }
  },
};
