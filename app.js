import { CURATED_DECK } from "./deck.js";

const INDIA_CENTER = [22.2, 79.0];
const ROUNDS_PER_GAME = 5;
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTR = "&copy; OpenStreetMap contributors";

// Optional override via window.GALI_API_BASE or localStorage
function getApiBase() {
  return (localStorage.getItem("gali_api_base") || window.GALI_API_BASE || "").replace(/\/+$/, "");
}
function apiUrl(path) {
  const base = getApiBase();
  return base ? `${base}${path}` : path;
}

// ─── Math & Scoring ───────────────────────────────────────────────────────────
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function scoreFromKm(km) {
  if (km < 0.75) return 5000;
  return Math.max(0, Math.round(5000 * Math.exp(-km / 340)));
}

function formatKm(km) {
  if (km < 1) return `${Math.round(km * 1000)} m away`;
  if (km < 20) return `${km.toFixed(1)} km away`;
  return `${Math.round(km).toLocaleString()} km away`;
}

function rankForScore(total, maxScore) {
  const pct = total / maxScore;
  if (pct >= 0.92) return "2047 Grand Cartographer";
  if (pct >= 0.78) return "Viksit Urban Navigator";
  if (pct >= 0.58) return "Metro Scout";
  if (pct >= 0.35) return "District Explorer";
  return "Civic Apprentice";
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pinIcon(cls) {
  return L.divIcon({
    className: "",
    html: `<div class="${cls}"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

// ─── State ────────────────────────────────────────────────────────────────────
const state = {
  mode: "play", // "play" | "create"
  fullDeck: [...CURATED_DECK],
  difficultyFilter: "all",
  rounds: [],
  roundIdx: 0,
  totalScore: 0,
  bestScore: Number(localStorage.getItem("gali_best_score") || 0),
  results: [],
  guessLatLng: null,
  isFriendChallenge: false,

  // Image pan/zoom
  scale: 1,
  tx: 0,
  ty: 0,

  // Create studio state
  createLoc: { lat: 18.5204, lng: 73.8567, label: "FC Road, Pune, Maharashtra", city: "Pune", state: "Maharashtra" },
  createTier: "2047",
  photoDataUrl: null,
  spend: null,
  lastChallengeUrl: "",
};

// ─── DOM Elements ─────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);

const playView = $("play-view");
const createView = $("create-view");
const scoreHud = $("score-hud");
const navPlay = $("nav-play");
const navCreate = $("nav-create");
const hudRound = $("hud-round");
const hudScore = $("hud-score");
const hudBest = $("hud-best");
const challengeBanner = $("challenge-banner");

const stageViewport = $("stage-viewport");
const streetCanvas = $("street-canvas");
const streetImg = $("street-img");
const mapDock = $("map-dock");
const toggleMapSizeBtn = $("toggle-map-size");
const lockGuessBtn = $("lock-guess-btn");

const revealModal = $("reveal-modal");
const summaryModal = $("summary-modal");

// ─── Maps ─────────────────────────────────────────────────────────────────────
let guessMap, guessMarker;
let revealMap, revealLayer;
let summaryMap, summaryLayer;
let createMap, createMarker;

function initGuessMap() {
  guessMap = L.map("guess-map", {
    center: INDIA_CENTER,
    zoom: 4,
    minZoom: 3,
    maxZoom: 17,
    zoomControl: true,
    attributionControl: false,
  });
  L.tileLayer(TILE_URL, { attribution: TILE_ATTR, maxZoom: 19 }).addTo(guessMap);

  guessMap.on("click", (e) => {
    state.guessLatLng = e.latlng;
    if (!guessMarker) {
      guessMarker = L.marker(e.latlng, { icon: pinIcon("pin-guess") }).addTo(guessMap);
    } else {
      guessMarker.setLatLng(e.latlng);
    }
    lockGuessBtn.disabled = false;
    lockGuessBtn.textContent = "Lock Guess (Space)";
  });
}

function ensureRevealMap() {
  if (!revealMap) {
    revealMap = L.map("reveal-map", {
      center: INDIA_CENTER,
      zoom: 4,
      zoomControl: false,
      attributionControl: false,
    });
    L.tileLayer(TILE_URL, { maxZoom: 19 }).addTo(revealMap);
    revealLayer = L.layerGroup().addTo(revealMap);
  }
}

function ensureSummaryMap() {
  if (!summaryMap) {
    summaryMap = L.map("summary-map", {
      center: INDIA_CENTER,
      zoom: 4,
      zoomControl: false,
      attributionControl: false,
    });
    L.tileLayer(TILE_URL, { maxZoom: 19 }).addTo(summaryMap);
    summaryLayer = L.layerGroup().addTo(summaryMap);
  }
}

function ensureCreateMap() {
  if (!createMap) {
    createMap = L.map("create-map", {
      center: [state.createLoc.lat, state.createLoc.lng],
      zoom: 5,
      zoomControl: true,
      attributionControl: false,
    });
    L.tileLayer(TILE_URL, { maxZoom: 19 }).addTo(createMap);
    createMarker = L.marker([state.createLoc.lat, state.createLoc.lng], {
      icon: pinIcon("pin-guess"),
    }).addTo(createMap);

    createMap.on("click", (e) => {
      state.createLoc = {
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
        label: $("addr-input").value.trim() || `${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)}`,
        city: state.createLoc.city || "",
        state: state.createLoc.state || "India",
      };
      createMarker.setLatLng(e.latlng);
    });
  }
}

// ─── Pan & Zoom Viewport ──────────────────────────────────────────────────────
function applyStreetTransform() {
  const maxX = ((state.scale - 1) * stageViewport.clientWidth) / 2;
  const maxY = ((state.scale - 1) * stageViewport.clientHeight) / 2;
  state.tx = Math.max(-maxX, Math.min(maxX, state.tx));
  state.ty = Math.max(-maxY, Math.min(maxY, state.ty));
  streetCanvas.style.transform = `translate3d(${state.tx}px, ${state.ty}px, 0) scale(${state.scale})`;
}

function resetStreetView() {
  state.scale = 1;
  state.tx = 0;
  state.ty = 0;
  applyStreetTransform();
}

function zoomBy(delta) {
  state.scale = Math.max(1, Math.min(3.6, state.scale + delta));
  applyStreetTransform();
}

function wireStreetViewport() {
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  stageViewport.addEventListener("pointerdown", (e) => {
    if (state.scale <= 1) return;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    stageViewport.classList.add("dragging");
    stageViewport.setPointerCapture(e.pointerId);
  });
  stageViewport.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    state.tx += e.clientX - lastX;
    state.ty += e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    applyStreetTransform();
  });
  const stopDrag = () => {
    dragging = false;
    stageViewport.classList.remove("dragging");
  };
  stageViewport.addEventListener("pointerup", stopDrag);
  stageViewport.addEventListener("pointercancel", stopDrag);

  stageViewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 0.25 : -0.25);
    },
    { passive: false }
  );

  $("zoom-in").addEventListener("click", () => zoomBy(0.45));
  $("zoom-out").addEventListener("click", () => zoomBy(-0.45));
  $("zoom-reset").addEventListener("click", resetStreetView);
}

// ─── Draggable Compare Slider Helper ──────────────────────────────────────────
function wireCompareSlider(boxEl, afterEl, dividerEl, handleEl) {
  function setPct(pct) {
    const p = Math.max(0, Math.min(100, pct));
    afterEl.style.clipPath = `inset(0 0 0 ${p}%)`;
    dividerEl.style.left = `${p}%`;
    handleEl.style.left = `${p}%`;
  }
  let dragging = false;
  const move = (e) => {
    const r = boxEl.getBoundingClientRect();
    setPct(((e.clientX - r.left) / r.width) * 100);
  };
  boxEl.addEventListener("pointerdown", (e) => {
    dragging = true;
    boxEl.setPointerCapture(e.pointerId);
    move(e);
  });
  boxEl.addEventListener("pointermove", (e) => {
    if (dragging) move(e);
  });
  boxEl.addEventListener("pointerup", () => { dragging = false; });
  boxEl.addEventListener("pointercancel", () => { dragging = false; });
  return setPct;
}

const setRevealCompare = wireCompareSlider(
  $("reveal-compare"),
  $("reveal-after-wrap"),
  $("reveal-divider"),
  $("reveal-handle")
);
const setStudioCompare = wireCompareSlider(
  $("studio-compare"),
  $("studio-after-wrap"),
  $("studio-divider"),
  $("studio-handle")
);

// ─── Game Flow ────────────────────────────────────────────────────────────────
async function loadExtendedDeck() {
  try {
    const res = await fetch("assets/deck.json");
    if (!res.ok) return;
    const extra = await res.json();
    if (!Array.isArray(extra) || !extra.length) return;
    const seen = new Set(CURATED_DECK.map((c) => c.id));
    state.fullDeck = [
      ...CURATED_DECK.map((c) => ({ difficulty: "easy", clueLevel: "rich", ...c })),
      ...extra.filter((e) => e && e.id && !seen.has(e.id)),
    ];
  } catch {
    // assets/deck.json optional until batch script runs
  }
  updateDifficultyOptions();
}

function updateDifficultyOptions() {
  const sel = $("diff-select");
  if (!sel) return;
  const counts = { all: state.fullDeck.length, easy: 0, medium: 0, hard: 0 };
  for (const item of state.fullDeck) {
    const d = item.difficulty || "easy";
    if (counts[d] !== undefined) counts[d]++;
  }
  sel.options[0].textContent = `All India (${counts.all})`;
  sel.options[1].textContent = `Easy · Metros (${counts.easy})`;
  sel.options[2].textContent = `Medium · Tier-2/3 (${counts.medium})`;
  sel.options[3].textContent = `Hard · Minimal & NE (${counts.hard})`;
  sel.options[2].disabled = counts.medium === 0;
  sel.options[3].disabled = counts.hard === 0;
}

function startStandardGame() {
  state.isFriendChallenge = false;
  challengeBanner.hidden = true;
  const pool =
    state.difficultyFilter === "all"
      ? state.fullDeck
      : state.fullDeck.filter((c) => (c.difficulty || "easy") === state.difficultyFilter);
  const source = pool.length ? pool : state.fullDeck;
  state.rounds = shuffle(source).slice(0, Math.min(ROUNDS_PER_GAME, source.length));
  state.roundIdx = 0;
  state.totalScore = 0;
  state.results = [];
  summaryModal.hidden = true;
  revealModal.hidden = true;
  setMode("play");
  loadCurrentRound();
}

function startChallengeRound(record) {
  state.isFriendChallenge = true;
  challengeBanner.hidden = false;
  state.rounds = [
    {
      id: record.id,
      title: record.title,
      city: record.city,
      state: record.state,
      lat: Number(record.lat),
      lng: Number(record.lng),
      captureDate: record.captureDate || "Uploaded photo",
      todayUrl: record.todayUrl,
      futureUrl: record.futureUrl,
      clues: ["Player-generated India 2047 street challenge"],
      changes2047: `Transformed via ${record.model || "fal-ai/nano-banana-pro/edit"} into India ${record.tier || "2047"}.`,
    },
  ];
  state.roundIdx = 0;
  state.totalScore = 0;
  state.results = [];
  summaryModal.hidden = true;
  revealModal.hidden = true;
  setMode("play");
  loadCurrentRound();
}

function loadCurrentRound() {
  const item = state.rounds[state.roundIdx];
  streetImg.src = item.futureUrl;
  resetStreetView();

  hudRound.textContent = state.isFriendChallenge
    ? "Challenge"
    : `${state.roundIdx + 1} / ${state.rounds.length}`;
  hudScore.textContent = state.totalScore.toLocaleString();
  hudBest.textContent = state.bestScore.toLocaleString();

  state.guessLatLng = null;
  if (guessMarker) {
    guessMap.removeLayer(guessMarker);
    guessMarker = null;
  }
  guessMap.setView(INDIA_CENTER, 4);
  lockGuessBtn.disabled = true;
  lockGuessBtn.textContent = "Click India map to place pin";
}

function lockGuess() {
  if (!state.guessLatLng || !revealModal.hidden) return;
  const item = state.rounds[state.roundIdx];
  const distKm = haversineKm(state.guessLatLng.lat, state.guessLatLng.lng, item.lat, item.lng);
  const pts = scoreFromKm(distKm);

  state.totalScore += pts;
  state.results.push({ item, guess: state.guessLatLng, distKm, pts });
  hudScore.textContent = state.totalScore.toLocaleString();

  if (!state.isFriendChallenge && state.totalScore > state.bestScore) {
    state.bestScore = state.totalScore;
    localStorage.setItem("gali_best_score", String(state.bestScore));
    hudBest.textContent = state.bestScore.toLocaleString();
  }

  // Populate Reveal Modal
  const diffTag = item.difficulty ? ` · ${item.difficulty.toUpperCase()}` : "";
  $("reveal-eyebrow").textContent = state.isFriendChallenge
    ? `Friend Challenge · ${item.state}`
    : `Round ${state.roundIdx + 1} of ${state.rounds.length} · ${item.state}${diffTag}`;
  $("reveal-title").textContent = `${item.title} · ${item.city}`;
  $("reveal-points").textContent = `+${pts.toLocaleString()} pts`;
  $("reveal-points").style.color = pts >= 4000 ? "var(--good)" : pts >= 2200 ? "var(--warn)" : "var(--bad)";
  $("reveal-dist").textContent = formatKm(distKm);

  $("reveal-today-img").src = item.todayUrl;
  $("reveal-future-img").src = item.futureUrl;
  $("reveal-pill").textContent = "India 2047";
  setRevealCompare(42);

  const midBtn = $("reveal-mid-btn");
  if (item.midUrl) {
    midBtn.hidden = false;
    midBtn.onclick = () => {
      $("reveal-future-img").src = item.midUrl;
      $("reveal-pill").textContent = "+1 Doubling (~2037)";
      setRevealCompare(0);
    };
  } else {
    midBtn.hidden = true;
  }

  $("reveal-changes").textContent = item.changes2047 || "";
  const cluesEl = $("reveal-clues");
  cluesEl.innerHTML = "";
  (item.clues || []).forEach((c) => {
    const li = document.createElement("li");
    li.textContent = c;
    cluesEl.appendChild(li);
  });

  const isLast = state.roundIdx >= state.rounds.length - 1;
  $("next-round-btn").textContent = state.isFriendChallenge
    ? "Play Full 5-Round Game →"
    : isLast
    ? "See Final Score →"
    : "Next Street →";

  revealModal.hidden = false;

  requestAnimationFrame(() => {
    ensureRevealMap();
    revealMap.invalidateSize();
    revealLayer.clearLayers();
    const gPt = [state.guessLatLng.lat, state.guessLatLng.lng];
    const tPt = [item.lat, item.lng];
    L.marker(gPt, { icon: pinIcon("pin-guess") }).addTo(revealLayer).bindTooltip("Your guess");
    L.marker(tPt, { icon: pinIcon("pin-true") }).addTo(revealLayer).bindTooltip(item.city);
    L.polyline([gPt, tPt], { color: "#f0953c", weight: 2.5, dashArray: "6 6" }).addTo(revealLayer);
    revealMap.fitBounds([gPt, tPt], { padding: [36, 36], maxZoom: 12 });
  });
}

function advanceRound() {
  revealModal.hidden = true;
  if (state.isFriendChallenge) {
    const url = new URL(window.location.href);
    url.searchParams.delete("challenge");
    window.history.replaceState({}, "", url);
    startStandardGame();
    return;
  }
  if (state.roundIdx < state.rounds.length - 1) {
    state.roundIdx += 1;
    loadCurrentRound();
  } else {
    showSummary();
  }
}

function showSummary() {
  const maxScore = state.rounds.length * 5000;
  const avgKm =
    state.results.reduce((s, r) => s + r.distKm, 0) / Math.max(1, state.results.length);
  $("summary-rank").textContent = rankForScore(state.totalScore, maxScore);
  $("summary-total").textContent = `${state.totalScore.toLocaleString()} / ${maxScore.toLocaleString()}`;
  $("summary-avg").textContent = `Avg error: ${formatKm(avgKm)}`;

  const list = $("summary-list");
  list.innerHTML = "";
  state.results.forEach((r, idx) => {
    const row = document.createElement("div");
    row.className = "summary-row";
    row.innerHTML = `
      <img src="${r.item.futureUrl}" alt="${r.item.city}" />
      <div>
        <div style="font-weight:600;font-size:13.5px;">${idx + 1}. ${r.item.city} · ${r.item.state}</div>
        <div style="font-size:12px;color:var(--muted)">${r.item.title} · ${formatKm(r.distKm)}</div>
      </div>
      <div class="pts">+${r.pts.toLocaleString()}</div>
    `;
    list.appendChild(row);
  });

  summaryModal.hidden = false;

  requestAnimationFrame(() => {
    ensureSummaryMap();
    summaryMap.invalidateSize();
    summaryLayer.clearLayers();
    const bounds = [];
    state.results.forEach((r) => {
      const g = [r.guess.lat, r.guess.lng];
      const t = [r.item.lat, r.item.lng];
      bounds.push(g, t);
      L.marker(g, { icon: pinIcon("pin-guess") }).addTo(summaryLayer);
      L.marker(t, { icon: pinIcon("pin-true") }).addTo(summaryLayer).bindTooltip(r.item.city);
      L.polyline([g, t], { color: "#f0953c", weight: 2, dashArray: "5 5" }).addTo(summaryLayer);
    });
    if (bounds.length) summaryMap.fitBounds(bounds, { padding: [26, 26] });
  });
}

function buildShareScoreText() {
  const maxScore = state.rounds.length * 5000;
  const bars = state.results
    .map((r) => (r.pts >= 4500 ? "🟩" : r.pts >= 3000 ? "🟨" : r.pts >= 1500 ? "🟧" : "🟥"))
    .join("");
  return `Gali Guessr 2047 🇮🇳\n${bars} ${state.totalScore.toLocaleString()}/${maxScore.toLocaleString()}\n${rankForScore(
    state.totalScore,
    maxScore
  )}\n${window.location.origin}${window.location.pathname}`;
}

// ─── Mode Switching ───────────────────────────────────────────────────────────
function setMode(mode) {
  state.mode = mode;
  const isPlay = mode === "play";
  playView.hidden = !isPlay;
  scoreHud.hidden = !isPlay;
  createView.hidden = isPlay;
  navPlay.classList.toggle("active", isPlay);
  navCreate.classList.toggle("active", !isPlay);

  if (isPlay) {
    requestAnimationFrame(() => guessMap?.invalidateSize());
  } else {
    revealModal.hidden = true;
    summaryModal.hidden = true;
    requestAnimationFrame(() => {
      ensureCreateMap();
      createMap.invalidateSize();
    });
    refreshSpendStatus();
  }
}

// ─── Create / Challenge Studio ────────────────────────────────────────────────
async function refreshSpendStatus() {
  const nums = $("spend-numbers");
  const fill = $("spend-fill");
  const modelEl = $("spend-model");
  const noteEl = $("spend-note");
  const modeTag = $("photo-mode-tag");
  const genBtn = $("generate-btn");

  try {
    const res = await fetch(apiUrl("/api/spend"));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.spend = data;
    modelEl.textContent = `Model: ${data.model}`;
    nums.textContent = `$${data.spentUsd.toFixed(2)} / $${data.capUsd.toFixed(2)}`;
    const pct = Math.min(100, (data.spentCents / Math.max(1, data.capCents)) * 100);
    fill.style.width = `${pct}%`;
    fill.classList.toggle("paused", data.paused);

    if (data.paused) {
      noteEl.textContent = `Hard-paused at $${data.capUsd.toFixed(2)} cap (${data.totalGenerations} generated). Switch MODEL_ID in wrangler.toml to downgrade.`;
      genBtn.disabled = true;
      genBtn.textContent = "Paused at $80.00 Cap";
    } else {
      noteEl.textContent = `$${data.remainingUsd.toFixed(2)} left before $80 hard-pause · $${(
        data.costPerImageCents / 100
      ).toFixed(2)}/image · ${data.streetViewEnabled ? "Google Street View active" : "Photo upload fallback active"}`;
      genBtn.disabled = false;
      genBtn.textContent = `Generate My Street in ${state.createTier}`;
    }

    modeTag.textContent = data.streetViewEnabled
      ? "(optional — Google Street View auto-fetch enabled)"
      : "(required until Google Street View key is added)";
  } catch {
    nums.textContent = "Worker not connected";
    noteEl.textContent =
      "Run `node dev_server.mjs` locally or paste your Cloudflare Worker URL on the right to enable custom street generation.";
    genBtn.disabled = false;
  }
}

async function searchAddress() {
  const q = $("addr-input").value.trim();
  const box = $("addr-results");
  if (q.length < 2) return;
  box.innerHTML = `<div style="font-size:12px;color:var(--muted);padding:4px;">Searching India…</div>`;

  let results = [];
  try {
    const res = await fetch(apiUrl(`/api/geocode?q=${encodeURIComponent(q)}`));
    if (res.ok) {
      const data = await res.json();
      results = data.results || [];
    }
  } catch {
    // Fallback directly to OSM Photon if worker isn't connected yet
    const res = await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(q + ", India")}&limit=5&lat=22.5&lon=79.0`
    );
    const data = await res.json();
    results = (data.features || []).map((f) => {
      const [lng, lat] = f.geometry.coordinates;
      const p = f.properties || {};
      return {
        label: [p.name, p.street, p.city, p.state].filter(Boolean).join(", "),
        city: p.city || p.name || "",
        state: p.state || "India",
        lat,
        lng,
      };
    });
  }

  box.innerHTML = "";
  if (!results.length) {
    box.innerHTML = `<div style="font-size:12px;color:var(--muted);padding:4px;">No Indian addresses found. Try adding a city name.</div>`;
    return;
  }

  results.forEach((r) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "search-item";
    btn.textContent = r.label;
    btn.addEventListener("click", () => {
      state.createLoc = r;
      $("addr-input").value = r.label;
      box.querySelectorAll(".search-item").forEach((el) => el.classList.remove("selected"));
      btn.classList.add("selected");
      ensureCreateMap();
      createMap.setView([r.lat, r.lng], 15);
      createMarker.setLatLng([r.lat, r.lng]);
    });
    box.appendChild(btn);
  });
}

function handlePhotoFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      // Resize cleanly to <= 1280px wide JPEG for fast upload
      const maxW = 1280;
      const ratio = Math.min(1, maxW / img.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * ratio);
      canvas.height = Math.round(img.height * ratio);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      state.photoDataUrl = canvas.toDataURL("image/jpeg", 0.88);
      const prev = $("photo-preview");
      prev.src = state.photoDataUrl;
      prev.hidden = false;
      $("studio-today-img").src = state.photoDataUrl;
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

async function generateCustomStreet() {
  const statusEl = $("create-status");
  const genBtn = $("generate-btn");

  statusEl.hidden = false;
  statusEl.className = "status-msg";
  statusEl.textContent = `Generating your street in ${state.createTier} via flagship model (~12–18 sec)…`;
  genBtn.disabled = true;

  try {
    const res = await fetch(apiUrl("/api/generate"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lat: state.createLoc.lat,
        lng: state.createLoc.lng,
        label: $("addr-input").value.trim() || state.createLoc.label,
        city: state.createLoc.city,
        state: state.createLoc.state,
        tier: state.createTier,
        photoDataUrl: state.photoDataUrl || undefined,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }

    $("studio-res-eyebrow").textContent = data.cached
      ? `Cached Hit ($0) · ${data.state}`
      : `Freshly Generated · ${data.state}`;
    $("studio-res-title").textContent = data.title;
    $("studio-today-img").src = data.todayUrl;
    $("studio-future-img").src = data.futureUrl;
    $("studio-pill").textContent = `India ${data.tier}`;
    setStudioCompare(32);

    const shareUrl = new URL(window.location.href);
    shareUrl.searchParams.set("challenge", data.challengeId);
    state.lastChallengeUrl = shareUrl.toString();
    $("share-url-input").value = state.lastChallengeUrl;
    $("share-block").hidden = false;

    statusEl.className = "status-msg ok";
    statusEl.textContent = data.cached
      ? "Loaded from cache ($0 spent). Send the challenge link to friends!"
      : "Done! Drag the curtain to compare Today vs 2047, or send the playable challenge link.";

    if (data.spend) refreshSpendStatus();
  } catch (err) {
    statusEl.className = "status-msg err";
    statusEl.textContent = err.message;
  } finally {
    if (!state.spend?.paused) genBtn.disabled = false;
  }
}

// ─── Wire Events & Boot ───────────────────────────────────────────────────────
function wireUI() {
  navPlay.addEventListener("click", () => setMode("play"));
  navCreate.addEventListener("click", () => setMode("create"));
  $("reveal-create-btn").addEventListener("click", () => setMode("create"));
  $("summary-create-btn").addEventListener("click", () => setMode("create"));

  toggleMapSizeBtn.addEventListener("click", () => {
    const exp = mapDock.classList.toggle("expanded");
    toggleMapSizeBtn.textContent = exp ? "Shrink" : "Expand";
    setTimeout(() => guessMap.invalidateSize(), 230);
  });

  lockGuessBtn.addEventListener("click", lockGuess);
  $("next-round-btn").addEventListener("click", advanceRound);
  $("play-again-btn").addEventListener("click", startStandardGame);

  $("copy-score-btn").addEventListener("click", async () => {
    await navigator.clipboard.writeText(buildShareScoreText());
    $("copy-score-btn").textContent = "Copied!";
    setTimeout(() => { $("copy-score-btn").textContent = "Copy Share Score"; }, 1800);
  });

  document.querySelectorAll("[data-cmp]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.rounds[state.roundIdx];
      $("reveal-future-img").src = item.futureUrl;
      $("reveal-pill").textContent = "India 2047";
      setRevealCompare(Number(btn.dataset.cmp));
    });
  });

  document.querySelectorAll("[data-scmp]").forEach((btn) => {
    btn.addEventListener("click", () => setStudioCompare(Number(btn.dataset.scmp)));
  });

  // Create studio controls
  $("addr-search-btn").addEventListener("click", searchAddress);
  $("addr-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") searchAddress();
  });

  document.querySelectorAll(".tier-opt").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tier-opt").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.createTier = btn.dataset.tier;
      if (!state.spend?.paused) {
        $("generate-btn").textContent = `Generate My Street in ${state.createTier}`;
      }
    });
  });

  const photoInput = $("photo-input");
  photoInput.addEventListener("change", () => handlePhotoFile(photoInput.files[0]));
  const dropzone = $("photo-dropzone");
  dropzone.addEventListener("dragover", (e) => { e.preventDefault(); });
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    handlePhotoFile(e.dataTransfer?.files?.[0]);
  });

  $("generate-btn").addEventListener("click", generateCustomStreet);

  $("copy-challenge-btn").addEventListener("click", async () => {
    await navigator.clipboard.writeText(state.lastChallengeUrl);
    $("copy-challenge-btn").textContent = "Copied!";
    setTimeout(() => { $("copy-challenge-btn").textContent = "Copy"; }, 1600);
  });

  $("play-challenge-btn").addEventListener("click", () => {
    if (state.lastChallengeUrl) window.location.href = state.lastChallengeUrl;
  });

  const apiInput = $("api-base-input");
  apiInput.value = getApiBase();
  $("save-api-btn").addEventListener("click", () => {
    localStorage.setItem("gali_api_base", apiInput.value.trim());
    refreshSpendStatus();
  });

  const diffSelect = $("diff-select");
  if (diffSelect) {
    diffSelect.addEventListener("change", () => {
      state.difficultyFilter = diffSelect.value;
      startStandardGame();
    });
  }

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (state.mode !== "play" || e.target.tagName === "INPUT") return;
    if (e.code === "Space" || e.code === "Enter") {
      if (!revealModal.hidden) {
        e.preventDefault();
        advanceRound();
      } else if (summaryModal.hidden && state.guessLatLng) {
        e.preventDefault();
        lockGuess();
      }
    }
  });
}

async function boot() {
  initGuessMap();
  wireStreetViewport();
  wireUI();
  setStudioCompare(38);
  await loadExtendedDeck();

  // Check if opening a ?challenge=<id> link
  const params = new URLSearchParams(window.location.search);
  const challengeId = params.get("challenge");
  if (challengeId) {
    try {
      const res = await fetch(apiUrl(`/api/challenge/${encodeURIComponent(challengeId)}`));
      if (res.ok) {
        const rec = await res.json();
        startChallengeRound(rec);
        return;
      }
    } catch {
      // Fall through to standard curated game
    }
  }
  startStandardGame();
}

boot();
