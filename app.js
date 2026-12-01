import { CURATED_DECK } from "./deck.js";
import { sfx } from "./sfx.js";

const INDIA_CENTER = [22.2, 79.0];
const ROUNDS_PER_GAME = 5;
const BLITZ_SECONDS = 60;
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTR = "&copy; OpenStreetMap contributors";

const NE_STATES = new Set([
  "Assam", "Meghalaya", "Mizoram", "Manipur", "Nagaland", "Tripura", "Arunachal Pradesh", "Sikkim",
]);

const HINT_COSTS = [400, 800, 1200];

function getApiBase() {
  return (localStorage.getItem("gali_api_base") || window.GALI_API_BASE || "").replace(/\/+$/, "");
}
function apiUrl(path) {
  const base = getApiBase();
  return base ? `${base}${path}` : path;
}

// ─── Math, Seeded RNG & Scoring ───────────────────────────────────────────────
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
  if (km < 1.0) return 5000;
  return Math.max(0, Math.round(5000 * Math.exp(-km / 340)));
}

function formatKm(km) {
  if (km < 1) return `${Math.round(km * 1000)} m away`;
  if (km < 20) return `${km.toFixed(1)} km away`;
  return `${Math.round(km).toLocaleString()} km away`;
}

function rankForScore(total, maxScore) {
  const pct = total / Math.max(1, maxScore);
  if (pct >= 0.92) return "2047 Grand Cartographer";
  if (pct >= 0.78) return "Viksit Urban Navigator";
  if (pct >= 0.58) return "Metro Scout";
  if (pct >= 0.35) return "District Explorer";
  return "Civic Apprentice";
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function dailyNumber() {
  const epoch = new Date("2026-11-30T00:00:00Z").getTime();
  const now = new Date(`${todayKey()}T00:00:00Z`).getTime();
  return Math.max(1, Math.floor((now - epoch) / 86400000) + 1);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng = Math.random) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pinIcon(cls) {
  const size = cls.includes("locked") ? 9 : cls.includes("atlas") ? 13 : 18;
  return L.divIcon({
    className: "",
    html: `<div class="${cls}"></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function loadSet(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) || "[]"));
  } catch {
    return new Set();
  }
}
function saveSet(key, set) {
  localStorage.setItem(key, JSON.stringify([...set]));
}

// ─── State ────────────────────────────────────────────────────────────────────
const state = {
  view: "play", // "daily" | "play" | "streak" | "atlas" | "create"
  fullDeck: CURATED_DECK.map((c) => ({
    difficulty: "easy",
    clueLevel: "rich",
    region: "India",
    ...c,
  })),
  difficultyFilter: "all",
  rounds: [],
  roundIdx: 0,
  totalScore: 0,
  bestScore: Number(localStorage.getItem("gali_best_score") || 0),
  streak: 0,
  bestStreak: Number(localStorage.getItem("gali_best_streak") || 0),
  streakEnded: false,
  results: [],
  guessLatLng: null,
  isFriendChallenge: false,

  // Hints & Blitz Timer
  hintsUsed: 0,
  hintPenalty: 0,
  blitzEnabled: localStorage.getItem("gali_blitz") === "1",
  timeLeft: BLITZ_SECONDS,
  timerHandle: null,

  // Discovery Atlas persistence
  discovered: loadSet("gali_discovered"),

  // Pan/zoom
  scale: 1,
  tx: 0,
  ty: 0,

  // Create studio
  createLoc: { lat: 18.5221, lng: 73.8412, label: "FC Road, Pune, Maharashtra", city: "Pune", state: "Maharashtra" },
  createTier: "2047",
  photoDataUrl: null,
  spend: null,
  lastChallengeUrl: "",
};

const $ = (id) => document.getElementById(id);

const playView = $("play-view");
const createView = $("create-view");
const atlasView = $("atlas-view");
const scoreHud = $("score-hud");

const navButtons = {
  daily: $("nav-daily"),
  play: $("nav-play"),
  streak: $("nav-streak"),
  atlas: $("nav-atlas"),
  create: $("nav-create"),
};

const hudRoundLbl = $("hud-round-lbl");
const hudRound = $("hud-round");
const hudScoreLbl = $("hud-score-lbl");
const hudScore = $("hud-score");
const hudBestLbl = $("hud-best-lbl");
const hudBest = $("hud-best");
const statTimer = $("stat-timer");
const hudTimer = $("hud-timer");
const diffSelect = $("diff-select");
const modeBanner = $("mode-banner");
const hintChips = $("hint-chips");
const hintBtn = $("hint-btn");

const stageViewport = $("stage-viewport");
const streetCanvas = $("street-canvas");
const streetImg = $("street-img");
const mapDock = $("map-dock");
const mobileMapFab = $("mobile-map-fab");
const closeMobileMapBtn = $("close-mobile-map");
const toggleMapSizeBtn = $("toggle-map-size");
const lockGuessBtn = $("lock-guess-btn");

const revealModal = $("reveal-modal");
const summaryModal = $("summary-modal");

// ─── Maps ─────────────────────────────────────────────────────────────────────
let guessMap, guessMarker;
let revealMap, revealLayer;
let summaryMap, summaryLayer;
let createMap, createMarker;
let atlasMap, atlasLayer;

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
    sfx.pin();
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

function ensureAtlasMap() {
  if (!atlasMap) {
    atlasMap = L.map("atlas-map", {
      center: INDIA_CENTER,
      zoom: 5,
      minZoom: 4,
      maxZoom: 16,
      zoomControl: true,
      attributionControl: false,
    });
    L.tileLayer(TILE_URL, { maxZoom: 19 }).addTo(atlasMap);
    atlasLayer = L.layerGroup().addTo(atlasMap);
  }
}

// ─── Pan & Zoom Viewport (Mouse + Touch Pinch) ────────────────────────────────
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
  state.scale = Math.max(1, Math.min(4.0, state.scale + delta));
  applyStreetTransform();
}

function wireStreetViewport() {
  const pointers = new Map();
  let lastSingle = null;
  let pinchStartDist = 0;
  let pinchStartScale = 1;

  stageViewport.addEventListener("pointerdown", (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    stageViewport.setPointerCapture(e.pointerId);
    if (pointers.size === 1) {
      lastSingle = { x: e.clientX, y: e.clientY };
      if (state.scale > 1) stageViewport.classList.add("dragging");
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchStartDist = Math.hypot(a.x - b.x, a.y - b.y);
      pinchStartScale = state.scale;
      lastSingle = null;
      stageViewport.classList.remove("dragging");
    }
  });

  stageViewport.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchStartDist > 0) {
        state.scale = Math.max(1, Math.min(4.0, pinchStartScale * (dist / pinchStartDist)));
        applyStreetTransform();
      }
    } else if (pointers.size === 1 && lastSingle && state.scale > 1) {
      state.tx += e.clientX - lastSingle.x;
      state.ty += e.clientY - lastSingle.y;
      lastSingle = { x: e.clientX, y: e.clientY };
      applyStreetTransform();
    }
  });

  const endPtr = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      const [rem] = [...pointers.values()];
      lastSingle = { x: rem.x, y: rem.y };
    } else {
      lastSingle = null;
      stageViewport.classList.remove("dragging");
    }
  };
  stageViewport.addEventListener("pointerup", endPtr);
  stageViewport.addEventListener("pointercancel", endPtr);

  stageViewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 0.28 : -0.28);
    },
    { passive: false }
  );

  $("zoom-in").addEventListener("click", () => zoomBy(0.5));
  $("zoom-out").addEventListener("click", () => zoomBy(-0.5));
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
    if (boxEl.classList.contains("no-split")) return;
    const r = boxEl.getBoundingClientRect();
    setPct(((e.clientX - r.left) / r.width) * 100);
  };
  boxEl.addEventListener("pointerdown", (e) => {
    if (boxEl.classList.contains("no-split")) return;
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

// ─── Deck Loading & Filters ───────────────────────────────────────────────────
async function loadExtendedDeck() {
  try {
    const res = await fetch("assets/deck.json", { cache: "no-store" });
    if (res.ok) {
      const extra = await res.json();
      if (Array.isArray(extra) && extra.length) {
        const seen = new Set(extra.map((e) => e.id));
        state.fullDeck = [
          ...extra,
          ...CURATED_DECK.filter((c) => !seen.has(c.id)).map((c) => ({
            difficulty: "easy",
            clueLevel: "rich",
            region: "India",
            ...c,
          })),
        ];
      }
    }
  } catch {
    // Fallback cleanly to CURATED_DECK
  } finally {
    updateDifficultyOptions();
  }
}

function getFilteredPool(filter = state.difficultyFilter) {
  if (filter === "all") return state.fullDeck;
  if (filter === "northeast") return state.fullDeck.filter((c) => NE_STATES.has(c.state));
  return state.fullDeck.filter((c) => (c.difficulty || "easy") === filter);
}

function updateDifficultyOptions() {
  const counts = {
    all: state.fullDeck.length,
    easy: getFilteredPool("easy").length,
    medium: getFilteredPool("medium").length,
    hard: getFilteredPool("hard").length,
    northeast: getFilteredPool("northeast").length,
  };
  diffSelect.options[0].textContent = `All India (${counts.all})`;
  diffSelect.options[1].textContent = `Easy · Metros (${counts.easy})`;
  diffSelect.options[2].textContent = `Medium · Tier-2/3 (${counts.medium})`;
  diffSelect.options[3].textContent = `Hard · Minimal & NE (${counts.hard})`;
  diffSelect.options[4].textContent = `Northeast Only (${counts.northeast})`;
  diffSelect.options[1].disabled = counts.easy === 0;
  diffSelect.options[2].disabled = counts.medium === 0;
  diffSelect.options[3].disabled = counts.hard === 0;
  diffSelect.options[4].disabled = counts.northeast === 0;

  if (getFilteredPool(state.difficultyFilter).length === 0) {
    state.difficultyFilter = "all";
    diffSelect.value = "all";
  }
}

// ─── Blitz Timer ──────────────────────────────────────────────────────────────
function stopTimer() {
  if (state.timerHandle) {
    clearInterval(state.timerHandle);
    state.timerHandle = null;
  }
}

function startTimerIfEnabled() {
  stopTimer();
  const active = state.blitzEnabled && ["play", "daily", "streak"].includes(state.view);
  statTimer.hidden = !active;
  if (!active) return;

  state.timeLeft = BLITZ_SECONDS;
  hudTimer.textContent = `${state.timeLeft}s`;
  hudTimer.classList.remove("danger");

  state.timerHandle = setInterval(() => {
    state.timeLeft -= 1;
    hudTimer.textContent = `${Math.max(0, state.timeLeft)}s`;
    hudTimer.classList.toggle("danger", state.timeLeft <= 12);
    if (state.timeLeft <= 0) {
      stopTimer();
      if (!state.guessLatLng) {
        // Default center miss on timeout
        state.guessLatLng = L.latLng(22.2, 79.0);
        lockGuess(true);
      } else {
        lockGuess(false);
      }
    }
  }, 1000);
}

// ─── Hints ────────────────────────────────────────────────────────────────────
function resetHints() {
  state.hintsUsed = 0;
  state.hintPenalty = 0;
  hintChips.innerHTML = "";
  hintBtn.disabled = false;
  hintBtn.textContent = `💡 Hint (−${HINT_COSTS[0]})`;
}

function useHint() {
  if (state.hintsUsed >= 3 || !revealModal.hidden) return;
  const item = state.rounds[state.roundIdx];
  if (!item) return;

  const cost = HINT_COSTS[state.hintsUsed];
  state.hintPenalty += cost;
  state.hintsUsed += 1;
  sfx.hint();

  const chip = document.createElement("div");
  chip.className = "hint-chip";
  if (state.hintsUsed === 1) {
    chip.innerHTML = `<strong>Region</strong>${item.region || "India"}`;
  } else if (state.hintsUsed === 2) {
    chip.innerHTML = `<strong>Clue</strong>${(item.clues && item.clues[0]) || "Inspect local vegetation, roofs, and road craft."}`;
  } else {
    chip.innerHTML = `<strong>State</strong>${item.state}`;
  }
  hintChips.appendChild(chip);

  if (state.hintsUsed >= 3) {
    hintBtn.disabled = true;
    hintBtn.textContent = "All Hints Used";
  } else {
    hintBtn.textContent = `💡 Hint (−${HINT_COSTS[state.hintsUsed]})`;
  }
}

// ─── Starting Game Modes ──────────────────────────────────────────────────────
function startPlayMode() {
  state.isFriendChallenge = false;
  state.streakEnded = false;
  const pool = getFilteredPool(state.difficultyFilter);
  // Ensure balanced spread across difficulty when playing "All India"
  let picked;
  if (state.difficultyFilter === "all" && pool.length >= 10) {
    const easy = shuffle(getFilteredPool("easy"));
    const med = shuffle(getFilteredPool("medium"));
    const hard = shuffle(getFilteredPool("hard"));
    picked = [...easy.slice(0, 1), ...med.slice(0, 2), ...hard.slice(0, 2)];
    if (picked.length < ROUNDS_PER_GAME) {
      const used = new Set(picked.map((x) => x.id));
      picked.push(...shuffle(pool.filter((x) => !used.has(x.id))).slice(0, ROUNDS_PER_GAME - picked.length));
    }
    picked = shuffle(picked);
  } else {
    picked = shuffle(pool).slice(0, Math.min(ROUNDS_PER_GAME, pool.length));
  }

  state.rounds = picked;
  state.roundIdx = 0;
  state.totalScore = 0;
  state.results = [];
  summaryModal.hidden = true;
  revealModal.hidden = true;
  switchView("play");
  loadCurrentRound();
}

function startDailyMode() {
  state.isFriendChallenge = false;
  state.streakEnded = false;
  const day = dailyNumber();
  const rng = mulberry32(day * 2654435761 + 2047);

  // Pick a deterministic 5-street mix for today
  const easy = shuffle(getFilteredPool("easy"), rng);
  const med = shuffle(getFilteredPool("medium"), rng);
  const hard = shuffle(getFilteredPool("hard"), rng);
  let picked = [...easy.slice(0, 1), ...med.slice(0, 2), ...hard.slice(0, 2)];
  if (picked.length < ROUNDS_PER_GAME) {
    const used = new Set(picked.map((x) => x.id));
    picked.push(
      ...shuffle(state.fullDeck.filter((x) => !used.has(x.id)), rng).slice(0, ROUNDS_PER_GAME - picked.length)
    );
  }
  state.rounds = shuffle(picked, rng);
  state.roundIdx = 0;
  state.totalScore = 0;
  state.results = [];
  summaryModal.hidden = true;
  revealModal.hidden = true;
  switchView("daily");
  loadCurrentRound();
}

function startStreakMode() {
  state.isFriendChallenge = false;
  state.streak = 0;
  state.streakEnded = false;
  state.rounds = shuffle(getFilteredPool(state.difficultyFilter));
  state.roundIdx = 0;
  state.totalScore = 0;
  state.results = [];
  summaryModal.hidden = true;
  revealModal.hidden = true;
  switchView("streak");
  loadCurrentRound();
}

function startChallengeRound(record) {
  state.isFriendChallenge = true;
  state.streakEnded = false;
  state.rounds = [
    {
      id: record.id,
      title: record.title,
      city: record.city,
      state: record.state,
      region: "Custom Street",
      lat: Number(record.lat),
      lng: Number(record.lng),
      difficulty: "custom",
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
  switchView("play");
  loadCurrentRound();
}

function loadCurrentRound() {
  const item = state.rounds[state.roundIdx];
  if (!item) return;

  streetImg.src = item.futureUrl;
  resetStreetView();
  resetHints();

  // HUD labels per mode
  const isStreak = state.view === "streak";
  const isDaily = state.view === "daily";
  diffSelect.hidden = isDaily || state.isFriendChallenge;

  if (isStreak) {
    hudRoundLbl.textContent = "Streak";
    hudRound.textContent = `🔥 ${state.streak}`;
    hudRound.className = "val flame";
    hudScoreLbl.textContent = "Rule";
    hudScore.textContent = "≤ 140 km";
    hudBestLbl.textContent = "Best 🔥";
    hudBest.textContent = String(state.bestStreak);
    modeBanner.hidden = false;
    modeBanner.textContent = `🔥 State Streak · Pin within 140 km to survive!`;
  } else if (isDaily) {
    hudRoundLbl.textContent = `Daily #${dailyNumber()}`;
    hudRound.textContent = `${state.roundIdx + 1} / ${state.rounds.length}`;
    hudRound.className = "val";
    hudScoreLbl.textContent = "Score";
    hudScore.textContent = state.totalScore.toLocaleString();
    hudBestLbl.textContent = "Best";
    hudBest.textContent = state.bestScore.toLocaleString();
    modeBanner.hidden = false;
    modeBanner.textContent = `🗓️ Daily India 2047 #${dailyNumber()} · Same 5 streets for everyone today`;
  } else {
    hudRoundLbl.textContent = state.isFriendChallenge ? "Mode" : "Round";
    hudRound.textContent = state.isFriendChallenge ? "Challenge" : `${state.roundIdx + 1} / ${state.rounds.length}`;
    hudRound.className = "val";
    hudScoreLbl.textContent = "Score";
    hudScore.textContent = state.totalScore.toLocaleString();
    hudBestLbl.textContent = "Best";
    hudBest.textContent = state.bestScore.toLocaleString();
    modeBanner.hidden = !state.isFriendChallenge;
    if (state.isFriendChallenge) modeBanner.textContent = "🎯 Friend Challenge · Guess where this 2047 street is!";
  }

  state.guessLatLng = null;
  if (guessMarker) {
    guessMap.removeLayer(guessMarker);
    guessMarker = null;
  }
  guessMap.setView(INDIA_CENTER, 4);
  lockGuessBtn.disabled = true;
  lockGuessBtn.textContent = "Click India map to place pin";
  mapDock.classList.remove("mobile-open");

  startTimerIfEnabled();
}

// ─── Lock Guess & Reveal ──────────────────────────────────────────────────────
function lockGuess(timedOut = false) {
  if (!state.guessLatLng || !revealModal.hidden) return;
  stopTimer();
  sfx.lock();

  const item = state.rounds[state.roundIdx];
  const distKm = timedOut ? 2500 : haversineKm(state.guessLatLng.lat, state.guessLatLng.lng, item.lat, item.lng);
  const basePts = timedOut ? 0 : scoreFromKm(distKm);
  const speedBonus = !timedOut && state.blitzEnabled && basePts >= 2500 ? Math.round((state.timeLeft / BLITZ_SECONDS) * 500) : 0;
  const pts = Math.max(0, basePts + speedBonus - state.hintPenalty);

  // Mark street as discovered in Atlas!
  if (item.id) {
    state.discovered.add(item.id);
    saveSet("gali_discovered", state.discovered);
  }

  const survivedStreak = distKm <= 140;
  if (state.view === "streak") {
    if (survivedStreak) {
      state.streak += 1;
      if (state.streak > state.bestStreak) {
        state.bestStreak = state.streak;
        localStorage.setItem("gali_best_streak", String(state.bestStreak));
      }
      sfx.great();
    } else {
      state.streakEnded = true;
      sfx.miss();
    }
  } else {
    if (pts >= 4000) sfx.great();
    else if (pts >= 2000) sfx.ok();
    else sfx.miss();
  }

  state.totalScore += pts;
  state.results.push({ item, guess: state.guessLatLng, distKm, pts, speedBonus, hintPenalty: state.hintPenalty });
  if (state.view !== "streak") {
    hudScore.textContent = state.totalScore.toLocaleString();
    if (!state.isFriendChallenge && state.totalScore > state.bestScore) {
      state.bestScore = state.totalScore;
      localStorage.setItem("gali_best_score", String(state.bestScore));
      hudBest.textContent = state.bestScore.toLocaleString();
    }
  } else {
    hudRound.textContent = `🔥 ${state.streak}`;
    hudBest.textContent = String(state.bestStreak);
  }

  // Open Reveal Modal
  openStreetReveal(item, {
    guess: state.guessLatLng,
    distKm,
    pts,
    speedBonus,
    hintPenalty: state.hintPenalty,
    timedOut,
    survivedStreak,
    fromAtlas: false,
  });
}

function openStreetReveal(item, meta) {
  const diffTag = item.difficulty ? ` · ${item.difficulty.toUpperCase()}` : "";
  $("reveal-eyebrow").textContent = meta.fromAtlas
    ? `Discovery Atlas · ${item.region || item.state}${diffTag}`
    : state.view === "streak"
    ? `State Streak · ${item.state}${diffTag}`
    : state.isFriendChallenge
    ? `Friend Challenge · ${item.state}`
    : `Round ${state.roundIdx + 1} of ${state.rounds.length} · ${item.state}${diffTag}`;

  $("reveal-title").textContent = `${item.title} · ${item.city}`;

  const ptsEl = $("reveal-points");
  const distEl = $("reveal-dist");
  if (meta.fromAtlas) {
    ptsEl.textContent = item.state;
    ptsEl.style.color = "var(--gold)";
    distEl.textContent = `${item.lat.toFixed(3)}°N, ${item.lng.toFixed(3)}°E`;
  } else if (state.view === "streak") {
    ptsEl.textContent = meta.survivedStreak ? `🔥 Streak ${state.streak}!` : `Streak Over (${state.streak})`;
    ptsEl.style.color = meta.survivedStreak ? "var(--good)" : "var(--bad)";
    distEl.textContent = meta.timedOut ? "Time expired" : formatKm(meta.distKm);
  } else {
    ptsEl.textContent = `+${meta.pts.toLocaleString()} pts`;
    ptsEl.style.color = meta.pts >= 4000 ? "var(--good)" : meta.pts >= 2000 ? "var(--warn)" : "var(--bad)";
    distEl.textContent = meta.timedOut ? "Time expired" : formatKm(meta.distKm);
  }

  // Badges (Region, Difficulty, Speed Bonus, Hint Penalty, Pop)
  const badges = $("reveal-badges");
  badges.innerHTML = "";
  const addTag = (txt, cls = "") => {
    const s = document.createElement("span");
    s.className = `tag-pill ${cls}`;
    s.textContent = txt;
    badges.appendChild(s);
  };
  if (item.region) addTag(item.region, "gold");
  if (item.difficulty) addTag(item.difficulty.toUpperCase());
  if (item.pop) addTag(`District pop: ${(item.pop / 1e6).toFixed(2)}M`);
  if (!meta.fromAtlas && meta.speedBonus > 0) addTag(`+${meta.speedBonus} Speed Bonus`, "good");
  if (!meta.fromAtlas && meta.hintPenalty > 0) addTag(`−${meta.hintPenalty} Hints`, "bad");

  // Compare Box (Today ↔ 2047 if todayUrl exists, else full crisp 2047 frame)
  const cmpBox = $("reveal-compare");
  const cmpControls = $("reveal-compare-controls");
  const divider = $("reveal-divider");
  const handle = $("reveal-handle");
  $("reveal-future-img").src = item.futureUrl;
  $("reveal-pill").textContent = "India 2047";

  if (item.todayUrl) {
    cmpBox.classList.remove("no-split");
    cmpControls.hidden = false;
    divider.hidden = false;
    handle.hidden = false;
    $("reveal-today-img").src = item.todayUrl;
    setRevealCompare(38);
  } else {
    cmpBox.classList.add("no-split");
    cmpControls.hidden = true;
    divider.hidden = true;
    handle.hidden = true;
    $("reveal-today-img").src = item.futureUrl;
    $("reveal-after-wrap").style.clipPath = "inset(0 0 0 0%)";
  }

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

  const nextBtn = $("next-round-btn");
  if (meta.fromAtlas) {
    nextBtn.textContent = "Back to Atlas";
    nextBtn.onclick = () => { revealModal.hidden = true; };
    $("reveal-footer-note").textContent = "Click any golden beacon on the Atlas to revisit a street";
  } else {
    nextBtn.onclick = advanceRound;
    $("reveal-footer-note").textContent = "Press Space or Enter to continue";
    if (state.view === "streak") {
      nextBtn.textContent = state.streakEnded ? "See Streak Summary →" : "Next Street 🔥 →";
    } else if (state.isFriendChallenge) {
      nextBtn.textContent = "Play Full 5-Round Game →";
    } else {
      const isLast = state.roundIdx >= state.rounds.length - 1;
      nextBtn.textContent = isLast ? "See Final Score →" : "Next Street →";
    }
  }

  revealModal.hidden = false;

  requestAnimationFrame(() => {
    ensureRevealMap();
    revealMap.invalidateSize();
    revealLayer.clearLayers();
    const tPt = [item.lat, item.lng];
    L.marker(tPt, { icon: pinIcon("pin-true") }).addTo(revealLayer).bindTooltip(item.city);
    if (meta.guess && !meta.fromAtlas) {
      const gPt = [meta.guess.lat, meta.guess.lng];
      L.marker(gPt, { icon: pinIcon("pin-guess") }).addTo(revealLayer).bindTooltip("Your guess");
      L.polyline([gPt, tPt], { color: "#f0953c", weight: 2.5, dashArray: "6 6" }).addTo(revealLayer);
      revealMap.fitBounds([gPt, tPt], { padding: [36, 36], maxZoom: 12 });
    } else {
      revealMap.setView(tPt, 9);
    }
  });
}

function advanceRound() {
  revealModal.hidden = true;
  if (state.isFriendChallenge) {
    const url = new URL(window.location.href);
    url.searchParams.delete("challenge");
    window.history.replaceState({}, "", url);
    startPlayMode();
    return;
  }
  if (state.view === "streak") {
    if (state.streakEnded || state.roundIdx >= state.rounds.length - 1) {
      showSummary();
    } else {
      state.roundIdx += 1;
      loadCurrentRound();
    }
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
  const isStreak = state.view === "streak";
  const isDaily = state.view === "daily";
  const maxScore = state.results.length * 5000;
  const avgKm =
    state.results.reduce((s, r) => s + r.distKm, 0) / Math.max(1, state.results.length);

  $("summary-rank").textContent = isStreak
    ? `Best Streak: 🔥 ${state.bestStreak}`
    : isDaily
    ? `Daily Challenge #${dailyNumber()} · ${rankForScore(state.totalScore, maxScore)}`
    : rankForScore(state.totalScore, maxScore);

  $("summary-title").textContent = isStreak
    ? `State Streak: ${state.streak} in a row!`
    : isDaily
    ? `Daily India 2047 #${dailyNumber()} Complete`
    : "India 2047 Expedition Complete";

  $("summary-total").textContent = isStreak
    ? `🔥 ${state.streak} Streak`
    : `${state.totalScore.toLocaleString()} / ${maxScore.toLocaleString()}`;
  $("summary-avg").textContent = `Avg error: ${formatKm(avgKm)} · ${state.discovered.size}/${state.fullDeck.length} India discovered`;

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
  const maxScore = state.results.length * 5000;
  const bars = state.results
    .map((r) => (r.pts >= 4500 ? "🟩" : r.pts >= 3000 ? "🟨" : r.pts >= 1500 ? "🟧" : "🟥"))
    .join("");
  const title =
    state.view === "daily"
      ? `Gali Guessr 2047 🇮🇳 Daily #${dailyNumber()}`
      : state.view === "streak"
      ? `Gali Guessr 2047 🔥 State Streak: ${state.streak}`
      : `Gali Guessr 2047 🇮🇳`;
  return `${title}\n${bars} ${state.totalScore.toLocaleString()}/${maxScore.toLocaleString()}\n${state.discovered.size}/${state.fullDeck.length} Indian streets discovered\n${window.location.origin}${window.location.pathname}`;
}

// ─── Discovery Atlas ──────────────────────────────────────────────────────────
function renderAtlas() {
  ensureAtlasMap();
  atlasMap.invalidateSize();
  atlasLayer.clearLayers();

  const q = ($("atlas-search").value || "").trim().toLowerCase();
  const discoveredItems = state.fullDeck.filter((c) => state.discovered.has(c.id));
  const litStates = new Set(discoveredItems.map((c) => c.state));

  $("atlas-discovered").textContent = String(discoveredItems.length);
  $("atlas-total").textContent = String(state.fullDeck.length);
  $("atlas-states").textContent = String(litStates.size);

  // Plot all streets: golden clickable beacons for discovered, subtle muted dots for undiscovered fog-of-war
  for (const item of state.fullDeck) {
    const unlocked = state.discovered.has(item.id);
    const marker = L.marker([item.lat, item.lng], {
      icon: pinIcon(unlocked ? "pin-atlas" : "pin-atlas-locked"),
    }).addTo(atlasLayer);
    if (unlocked) {
      marker.bindTooltip(`${item.city}, ${item.state} (click to inspect)`);
      marker.on("click", () => openStreetReveal(item, { fromAtlas: true }));
    } else {
      marker.bindTooltip("Undiscovered 2047 street — play to unlock!");
    }
  }

  const list = $("atlas-list");
  list.innerHTML = "";
  const shown = discoveredItems.filter(
    (c) => !q || `${c.city} ${c.state} ${c.title} ${c.region}`.toLowerCase().includes(q)
  );
  if (!shown.length) {
    list.innerHTML = `<div style="font-size:13px;color:var(--muted);padding:8px 2px;">${
      discoveredItems.length
        ? "No discovered streets match your search."
        : "Play your first round to light up cities on your India 2047 Atlas!"
    }</div>`;
    return;
  }

  shown.forEach((item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "atlas-item";
    btn.innerHTML = `
      <img src="${item.futureUrl}" alt="${item.city}" loading="lazy" />
      <div>
        <div style="font-weight:600;font-size:13px;">${item.city}</div>
        <div style="font-size:11.5px;color:var(--muted)">${item.state} · ${(item.difficulty || "easy").toUpperCase()}</div>
      </div>
    `;
    btn.addEventListener("click", () => {
      atlasMap.setView([item.lat, item.lng], 9);
      openStreetReveal(item, { fromAtlas: true });
    });
    list.appendChild(btn);
  });
}

// ─── View Switching ───────────────────────────────────────────────────────────
function switchView(view) {
  state.view = view;
  const isGame = ["play", "daily", "streak"].includes(view);
  playView.hidden = !isGame;
  scoreHud.hidden = !isGame;
  atlasView.hidden = view !== "atlas";
  createView.hidden = view !== "create";

  Object.entries(navButtons).forEach(([k, btn]) => btn.classList.toggle("active", k === view));

  if (!isGame) {
    stopTimer();
    revealModal.hidden = true;
    summaryModal.hidden = true;
  }

  if (isGame) {
    requestAnimationFrame(() => guessMap?.invalidateSize());
  } else if (view === "atlas") {
    requestAnimationFrame(renderAtlas);
  } else if (view === "create") {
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
  statusEl.textContent = `Generating your street in ${state.createTier} (~12–18 sec)…`;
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
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);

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
  navButtons.daily.addEventListener("click", startDailyMode);
  navButtons.play.addEventListener("click", startPlayMode);
  navButtons.streak.addEventListener("click", startStreakMode);
  navButtons.atlas.addEventListener("click", () => switchView("atlas"));
  navButtons.create.addEventListener("click", () => switchView("create"));

  $("reveal-create-btn").addEventListener("click", () => switchView("create"));
  $("summary-atlas-btn").addEventListener("click", () => {
    summaryModal.hidden = true;
    switchView("atlas");
  });

  diffSelect.addEventListener("change", () => {
    state.difficultyFilter = diffSelect.value;
    if (state.view === "streak") startStreakMode();
    else startPlayMode();
  });

  const timerBtn = $("timer-toggle-btn");
  timerBtn.classList.toggle("on", state.blitzEnabled);
  timerBtn.addEventListener("click", () => {
    state.blitzEnabled = !state.blitzEnabled;
    localStorage.setItem("gali_blitz", state.blitzEnabled ? "1" : "0");
    timerBtn.classList.toggle("on", state.blitzEnabled);
    if (["play", "daily", "streak"].includes(state.view) && revealModal.hidden) {
      startTimerIfEnabled();
    }
  });

  const soundBtn = $("sound-toggle-btn");
  soundBtn.classList.toggle("on", !sfx.muted);
  soundBtn.textContent = sfx.muted ? "MUTE" : "SFX";
  soundBtn.addEventListener("click", () => {
    const muted = sfx.toggleMute();
    soundBtn.classList.toggle("on", !muted);
    soundBtn.textContent = muted ? "MUTE" : "SFX";
  });

  hintBtn.addEventListener("click", useHint);

  toggleMapSizeBtn.addEventListener("click", () => {
    const exp = mapDock.classList.toggle("expanded");
    toggleMapSizeBtn.textContent = exp ? "Shrink" : "Expand";
    setTimeout(() => guessMap.invalidateSize(), 230);
  });

  mobileMapFab.addEventListener("click", () => {
    mapDock.classList.add("mobile-open");
    closeMobileMapBtn.style.display = "inline-block";
    requestAnimationFrame(() => guessMap.invalidateSize());
  });
  closeMobileMapBtn.addEventListener("click", () => {
    mapDock.classList.remove("mobile-open");
  });

  lockGuessBtn.addEventListener("click", () => lockGuess(false));
  $("play-again-btn").addEventListener("click", () => {
    if (state.view === "streak") startStreakMode();
    else if (state.view === "daily") startPlayMode();
    else startPlayMode();
  });

  $("copy-score-btn").addEventListener("click", async () => {
    await navigator.clipboard.writeText(buildShareScoreText());
    $("copy-score-btn").textContent = "Copied!";
    setTimeout(() => { $("copy-score-btn").textContent = "Copy Share Score"; }, 1800);
  });

  document.querySelectorAll("[data-cmp]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.rounds[state.roundIdx];
      if (!item) return;
      $("reveal-future-img").src = item.futureUrl;
      $("reveal-pill").textContent = "India 2047";
      setRevealCompare(Number(btn.dataset.cmp));
    });
  });

  document.querySelectorAll("[data-scmp]").forEach((btn) => {
    btn.addEventListener("click", () => setStudioCompare(Number(btn.dataset.scmp)));
  });

  $("atlas-search").addEventListener("input", renderAtlas);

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

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    if (!["play", "daily", "streak"].includes(state.view)) return;

    if (e.code === "Space" || e.code === "Enter") {
      if (!revealModal.hidden) {
        e.preventDefault();
        $("next-round-btn").click();
      } else if (summaryModal.hidden && state.guessLatLng) {
        e.preventDefault();
        lockGuess(false);
      }
    } else if (e.key === "h" || e.key === "H") {
      if (revealModal.hidden && summaryModal.hidden) useHint();
    } else if (e.key === "m" || e.key === "M") {
      toggleMapSizeBtn.click();
    } else if (e.key === "+" || e.key === "=") {
      zoomBy(0.45);
    } else if (e.key === "-") {
      zoomBy(-0.45);
    } else if (e.key === "0") {
      resetStreetView();
    }
  });
}

async function boot() {
  initGuessMap();
  wireStreetViewport();
  wireUI();
  setStudioCompare(38);
  await loadExtendedDeck();

  const params = new URLSearchParams(window.location.search);
  const challengeId = params.get("challenge");
  if (challengeId) {
    try {
      const res = await fetch(apiUrl(`/api/challenge/${encodeURIComponent(challengeId)}`));
      if (res.ok) {
        startChallengeRound(await res.json());
        return;
      }
    } catch {
      // Fall through to standard Play mode
    }
  }
  startPlayMode();
}

boot();
