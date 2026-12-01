#!/usr/bin/env node
/**
 * Generates a balanced 550-location India catalog (scripts/locations_550.json)
 * from Bharat Civ's real 640-district + 76-city dataset:
 *   ~25% Easy   (Metros & iconic state capitals — multiple spots in top metros)
 *   ~45% Medium (Tier-2 / Tier-3 towns like Lucknow, Kolhapur, Nashik, Madurai, etc.)
 *   ~30% Hard   (All 86 Northeast districts + Himalayan / island / rural minimal-clue roads)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SRC = "/Users/42piyush/indiaciv/data.json";
const OUT = path.join(ROOT, "scripts", "locations_550.json");

const data = JSON.parse(fs.readFileSync(SRC, "utf8"));

const NE_STATES = new Set([
  "Assam",
  "Meghalaya",
  "Mizoram",
  "Manipur",
  "Nagaland",
  "Tripura",
  "Arunachal Pradesh",
  "Sikkim",
]);

const HARD_TERRAIN_STATES = new Set([
  "Himachal Pradesh",
  "Uttarakhand",
  "Jammu And Kashmir",
  "Ladakh",
  "Andaman & Nicobar Island",
  "Andaman and Nicobar Islands",
  "Lakshadweep",
  "Chhattisgarh",
  "Jharkhand",
  "Odisha",
]);

const METRO_NAMES = new Set([
  "Mumbai",
  "Delhi",
  "New Delhi",
  "Bengaluru",
  "Bangalore",
  "Hyderabad",
  "Chennai",
  "Kolkata",
  "Pune",
  "Ahmedabad",
  "Jaipur",
  "Surat",
  "Kochi",
  "Chandigarh",
  "Indore",
  "Bhopal",
  "Thiruvananthapuram",
  "Visakhapatnam",
  "Nagpur",
  "Coimbatore",
  "Vadodara",
  "Patna",
]);

// Curated neighborhood offsets inside top metros so the 25% metro bucket has rich variety
const METRO_SPOTS = [
  { city: "Mumbai", state: "Maharashtra", spots: [["Bandra Linking Rd", 19.0644, 72.8358], ["Dadar Shivaji Park", 19.0279, 72.8384], ["Colaba Causeway", 18.9218, 72.8321], ["Powai Hiranandani", 19.1197, 72.9051], ["Juhu Tara Rd", 19.0988, 72.8264], ["Fort Flora Fountain", 18.9322, 72.8315]] },
  { city: "New Delhi", state: "Delhi", spots: [["Chandni Chowk", 28.6562, 77.2301], ["Hauz Khas", 28.5535, 77.2066], ["Karol Bagh Ajmal Khan Rd", 28.6512, 77.1905], ["Lajpat Nagar Market", 28.5695, 77.2435], ["Khan Market", 28.6001, 77.2270], ["Saket Press Enclave", 28.5245, 77.2167]] },
  { city: "Bengaluru", state: "Karnataka", spots: [["MG Road", 12.9756, 77.6066], ["Jayanagar 4th Block", 12.9298, 77.5838], ["Malleshwaram 8th Cross", 13.0035, 77.5694], ["Koramangala 80 Feet Rd", 12.9352, 77.6245], ["Church Street", 12.9752, 77.6048], ["Basavanagudi Gandhi Bazaar", 12.9456, 77.5713]] },
  { city: "Hyderabad", state: "Telangana", spots: [["Charminar Laad Bazaar", 17.3616, 78.4747], ["Banjara Hills Rd 12", 17.4126, 78.4398], ["Jubilee Hills Rd 36", 17.4319, 78.4071], ["Secunderabad MG Rd", 17.4399, 78.4983], ["HITEC City Cyber Towers", 17.4483, 78.3915]] },
  { city: "Chennai", state: "Tamil Nadu", spots: [["T. Nagar Pondy Bazaar", 13.0405, 80.2337], ["Mylapore Kapaleeshwarar Tank", 13.0338, 80.2699], ["Besant Nagar Elliot's Beach", 13.0002, 80.2719], ["Anna Nagar 2nd Ave", 13.0850, 80.2101], ["George Town Sowcarpet", 13.0938, 80.2785]] },
  { city: "Kolkata", state: "West Bengal", spots: [["Park Street", 22.5535, 88.3526], ["College Street Boi Para", 22.5736, 88.3639], ["Gariahat Crossing", 22.5194, 88.3654], ["Shyambazar 5-Point", 22.6016, 88.3736], ["Salt Lake City Centre", 22.5897, 88.4083]] },
  { city: "Pune", state: "Maharashtra", spots: [["FC Road", 18.5221, 73.8412], ["Laxmi Road", 18.5147, 73.8565], ["Koregaon Park North Main Rd", 18.5362, 73.8940], ["JM Road", 18.5236, 73.8478], ["Baner High Street", 18.5590, 73.7868]] },
  { city: "Ahmedabad", state: "Gujarat", spots: [["CG Road", 23.0270, 72.5570], ["Manek Chowk", 23.0235, 72.5897], ["SG Highway", 23.0470, 72.5120], ["Law Garden", 23.0258, 72.5612]] },
  { city: "Jaipur", state: "Rajasthan", spots: [["MI Road", 26.9154, 75.8148], ["Johari Bazaar", 26.9182, 75.8266], ["Bapu Bazaar", 26.9177, 75.8226], ["C-Scheme Ashok Marg", 26.9102, 75.8030]] },
  { city: "Kochi", state: "Kerala", spots: [["Fort Kochi Princess St", 9.9658, 76.2421], ["MG Road Ernakulam", 9.9746, 76.2836], ["Mattancherry Jew Town", 9.9579, 76.2594]] },
  { city: "Chandigarh", state: "Chandigarh", spots: [["Sector 17 Plaza", 30.7415, 76.7828], ["Sector 22 Market", 30.7310, 76.7717], ["Sukhna Lake Rd", 30.7421, 76.8188]] },
  { city: "Surat", state: "Gujarat", spots: [["Ring Road Textile Market", 21.1860, 72.8380], ["Dumas Road Piplod", 21.1586, 72.7715]] },
  { city: "Indore", state: "Madhya Pradesh", spots: [["Rajwada Chowk", 22.7185, 75.8557], ["Vijay Nagar AB Rd", 22.7533, 75.8937]] },
  { city: "Bhopal", state: "Madhya Pradesh", spots: [["New Market TT Nagar", 23.2356, 77.4018], ["VIP Road Upper Lake", 23.2610, 77.3865]] },
  { city: "Visakhapatnam", state: "Andhra Pradesh", spots: [["RK Beach Road", 17.7143, 83.3236], ["Jagadamba Junction", 17.7126, 83.3025]] },
  { city: "Nagpur", state: "Maharashtra", spots: [["Sitabuldi Main Rd", 21.1438, 79.0821], ["Dharampeth West High Court Rd", 21.1411, 79.0604]] },
  { city: "Coimbatore", state: "Tamil Nadu", spots: [["RS Puram DB Road", 11.0085, 76.9522], ["Race Course Road", 11.0018, 76.9765]] },
  { city: "Thiruvananthapuram", state: "Kerala", spots: [["MG Road Statue Junction", 8.4995, 76.9482], ["Kowdiar Avenue", 8.5236, 76.9609]] },
  { city: "Patna", state: "Bihar", spots: [["Fraser Road Dakbunglow", 25.6093, 85.1376], ["Boring Road Crossing", 25.6164, 85.1180]] },
  { city: "Vadodara", state: "Gujarat", spots: [["Alkapuri RC Dutt Rd", 22.3094, 73.1725], ["Mandvi Gate", 22.3007, 73.2108]] },
];

// Named Tier-2/3 + Northeast highlight streets (guaranteed inclusion with crisp coordinates)
const NAMED_TIER2_AND_NE = [
  // Highlighted by user + iconic Tier-2/3
  { city: "Lucknow", state: "Uttar Pradesh", spot: "Hazratganj", lat: 26.8489, lng: 80.9462, tier: "medium" },
  { city: "Lucknow", state: "Uttar Pradesh", spot: "Aminabad Bazaar", lat: 26.8473, lng: 80.9277, tier: "medium" },
  { city: "Lucknow", state: "Uttar Pradesh", spot: "Gomti Nagar Patrakarpuram", lat: 26.8549, lng: 80.9963, tier: "medium" },
  { city: "Kolhapur", state: "Maharashtra", spot: "Mahadwar Road", lat: 16.6956, lng: 74.2233, tier: "medium" },
  { city: "Kolhapur", state: "Maharashtra", spot: "Rajarampuri Main Rd", lat: 16.6994, lng: 74.2442, tier: "medium" },
  { city: "Kolhapur", state: "Maharashtra", spot: "Rankala Lakefront", lat: 16.6908, lng: 74.2116, tier: "hard" },
  { city: "Nashik", state: "Maharashtra", spot: "College Road", lat: 20.0059, lng: 73.7606, tier: "medium" },
  { city: "Madurai", state: "Tamil Nadu", spot: "West Masi Street", lat: 9.9195, lng: 78.1160, tier: "medium" },
  { city: "Mysuru", state: "Karnataka", spot: "Devaraja Urs Road", lat: 12.3072, lng: 76.6485, tier: "medium" },
  { city: "Kozhikode", state: "Kerala", spot: "SM Street (Mittai Theruvu)", lat: 11.2504, lng: 75.7804, tier: "medium" },
  { city: "Jodhpur", state: "Rajasthan", spot: "Clock Tower Ghanta Ghar", lat: 26.2953, lng: 73.0243, tier: "medium" },
  { city: "Udaipur", state: "Rajasthan", spot: "Hathi Pol Bazaar", lat: 24.5854, lng: 73.6865, tier: "medium" },
  { city: "Amritsar", state: "Punjab", spot: "Hall Bazaar", lat: 31.6285, lng: 74.8765, tier: "medium" },
  { city: "Shimla", state: "Himachal Pradesh", spot: "Cart Road Circular", lat: 31.1048, lng: 77.1734, tier: "hard" },
  { city: "Dehradun", state: "Uttarakhand", spot: "Rajpur Road", lat: 30.3398, lng: 78.0558, tier: "medium" },
  { city: "Rishikesh", state: "Uttarakhand", spot: "Tapovan Badrinath Rd", lat: 30.1282, lng: 78.3230, tier: "hard" },
  { city: "Bhubaneswar", state: "Odisha", spot: "Janpath Master Canteen", lat: 20.2689, lng: 85.8432, tier: "medium" },
  { city: "Cuttack", state: "Odisha", spot: "Buxi Bazaar", lat: 20.4686, lng: 85.8793, tier: "medium" },
  { city: "Ranchi", state: "Jharkhand", spot: "Main Road Albert Ekka Chowk", lat: 23.3700, lng: 85.3250, tier: "medium" },
  { city: "Raipur", state: "Chhattisgarh", spot: "Jaistambh Chowk", lat: 21.2465, lng: 81.6337, tier: "medium" },
  { city: "Siliguri", state: "West Bengal", spot: "Hill Cart Road", lat: 26.7161, lng: 88.4278, tier: "medium" },
  { city: "Darjeeling", state: "West Bengal", spot: "Chowrasta Nehru Rd", lat: 27.0410, lng: 88.2663, tier: "hard" },
  { city: "Panaji", state: "Goa", spot: "Fontainhas 18th June Rd", lat: 15.4968, lng: 73.8278, tier: "medium" },
  { city: "Puducherry", state: "Puducherry", spot: "Rue Suffren White Town", lat: 11.9310, lng: 79.8346, tier: "medium" },
  // Northeast gems (Hard / minimal-clue!)
  { city: "Shillong", state: "Meghalaya", spot: "Police Bazar GS Rd", lat: 25.5760, lng: 91.8825, tier: "hard" },
  { city: "Shillong", state: "Meghalaya", spot: "Laitumkhrah Main Rd", lat: 25.5702, lng: 91.8986, tier: "hard" },
  { city: "Cherrapunji", state: "Meghalaya", spot: "Sohra Market Rd", lat: 25.2702, lng: 91.7323, tier: "hard" },
  { city: "Aizawl", state: "Mizoram", spot: "Zarkawt Main St", lat: 23.7367, lng: 92.7173, tier: "hard" },
  { city: "Aizawl", state: "Mizoram", spot: "Bara Bazar Dawrpui", lat: 23.7294, lng: 92.7186, tier: "hard" },
  { city: "Imphal", state: "Manipur", spot: "Paona Bazaar", lat: 24.8074, lng: 93.9384, tier: "hard" },
  { city: "Kohima", state: "Nagaland", spot: "BOC Junction NH-2", lat: 25.6586, lng: 94.1053, tier: "hard" },
  { city: "Dimapur", state: "Nagaland", spot: "GS Road Clock Tower", lat: 25.9063, lng: 93.7276, tier: "hard" },
  { city: "Itanagar", state: "Arunachal Pradesh", spot: "Ganga Market NH-415", lat: 27.0844, lng: 93.6053, tier: "hard" },
  { city: "Ziro", state: "Arunachal Pradesh", spot: "Hapoli Town Rd", lat: 27.5449, lng: 93.8197, tier: "hard" },
  { city: "Tawang", state: "Arunachal Pradesh", spot: "Old Market Rd", lat: 27.5861, lng: 91.8594, tier: "hard" },
  { city: "Gangtok", state: "Sikkim", spot: "MG Marg Approach", lat: 27.3292, lng: 88.6122, tier: "hard" },
  { city: "Namchi", state: "Sikkim", spot: "Central Park Rd", lat: 27.1669, lng: 88.3638, tier: "hard" },
  { city: "Agartala", state: "Tripura", spot: "Ujjayanta Palace Rd", lat: 23.8364, lng: 91.2825, tier: "hard" },
  { city: "Guwahati", state: "Assam", spot: "GS Road Dispur", lat: 26.1542, lng: 91.7716, tier: "medium" },
  { city: "Guwahati", state: "Assam", spot: "Fancy Bazaar", lat: 26.1835, lng: 91.7418, tier: "medium" },
  { city: "Dibrugarh", state: "Assam", spot: "HS Road Mancotta", lat: 27.4728, lng: 94.9120, tier: "hard" },
  { city: "Jorhat", state: "Assam", spot: "AT Road Gar Ali", lat: 26.7509, lng: 94.2037, tier: "hard" },
  { city: "Silchar", state: "Assam", spot: "Central Road Club Rd", lat: 24.8273, lng: 92.7979, tier: "hard" },
  { city: "Tezpur", state: "Assam", spot: "Main Road Mahabhairab", lat: 26.6338, lng: 92.7926, tier: "hard" },
  { city: "Leh", state: "Ladakh", spot: "Fort Road Main Bazaar", lat: 34.1642, lng: 77.5848, tier: "hard" },
  { city: "Srinagar", state: "Jammu And Kashmir", spot: "Residency Road Lal Chowk", lat: 34.0719, lng: 74.8124, tier: "hard" },
  { city: "Port Blair", state: "Andaman and Nicobar Islands", spot: "Aberdeen Bazaar", lat: 11.6683, lng: 92.7378, tier: "hard" },
];

const seen = new Set();
const out = [];

function slug(s) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 42);
}

function addLoc({ city, state, spot, lat, lng, difficulty, clueLevel }) {
  const key = `${slug(city)}_${slug(spot || state)}`;
  if (seen.has(key)) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  seen.add(key);
  out.push({
    id: `${slug(state).slice(0, 8)}_${key}`,
    city,
    state,
    spot: spot || `${city} Town Road`,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    difficulty, // "easy" | "medium" | "hard"
    clueLevel, // "rich" | "subtle" | "minimal"
  });
}

// 1. Easy / Metros (~130 targets)
for (const m of METRO_SPOTS) {
  for (const [spot, lat, lng] of m.spots) {
    addLoc({ city: m.city, state: m.state, spot, lat, lng, difficulty: "easy", clueLevel: "rich" });
  }
}
for (const c of data.cities || []) {
  const isMetro = METRO_NAMES.has(c.n) || (c.pop && c.pop >= 2.0);
  if (isMetro) {
    addLoc({ city: c.n, state: c.st, spot: `${c.n} Central`, lat: c.lat, lng: c.lon, difficulty: "easy", clueLevel: "rich" });
  } else {
    addLoc({ city: c.n, state: c.st, spot: `${c.n} Bazaar Rd`, lat: c.lat, lng: c.lon, difficulty: "medium", clueLevel: "subtle" });
  }
}

// 2. Named Tier-2/3 + Northeast gems
for (const item of NAMED_TIER2_AND_NE) {
  addLoc({
    city: item.city,
    state: item.state,
    spot: item.spot,
    lat: item.lat,
    lng: item.lng,
    difficulty: item.tier,
    clueLevel: item.tier === "hard" ? "minimal" : "subtle",
  });
}

// 3. All 640 Indian districts (prioritizing all 86 Northeast districts + diverse Tier-2/3 towns)
const districts = [...(data.districts || [])].filter((d) => Array.isArray(d.pt) && d.pt.length === 2);

// First add ALL Northeast districts as Hard (minimal clues!)
for (const d of districts) {
  const st = d.census_state || "";
  if (NE_STATES.has(st)) {
    addLoc({
      city: d.name,
      state: st,
      spot: `${d.name} Hill / Town Rd`,
      lat: d.pt[1],
      lng: d.pt[0],
      difficulty: "hard",
      clueLevel: "minimal",
    });
  }
}

// Next add Himalayan / island / rural-low-urban districts as Hard (minimal clues)
const hardOthers = districts
  .filter((d) => !NE_STATES.has(d.census_state) && (HARD_TERRAIN_STATES.has(d.census_state) || (d.urban_hh || 0) < 18))
  .sort((a, b) => (b.pop || 0) - (a.pop || 0));

for (const d of hardOthers) {
  if (out.filter((x) => x.difficulty === "hard").length >= 195) break;
  addLoc({
    city: d.name,
    state: d.census_state,
    spot: `${d.name} District Road`,
    lat: d.pt[1],
    lng: d.pt[0],
    difficulty: "hard",
    clueLevel: "minimal",
  });
}

// Finally fill Tier-2/3 Medium across every Indian state evenly (round-robin by state!)
const byState = new Map();
for (const d of districts) {
  const st = d.census_state || "India";
  if (NE_STATES.has(st)) continue;
  if (!byState.has(st)) byState.set(st, []);
  byState.get(st).push(d);
}
for (const list of byState.values()) {
  list.sort((a, b) => (b.urban_hh || 0) - (a.urban_hh || 0));
}

let added = true;
while (out.length < 580 && added) {
  added = false;
  for (const [st, list] of byState.entries()) {
    const d = list.shift();
    if (!d) continue;
    added = true;
    const isEasy = out.filter((x) => x.difficulty === "easy").length < 140 && (d.urban_hh || 0) >= 60;
    addLoc({
      city: d.name,
      state: st,
      spot: `${d.name} Town Street`,
      lat: d.pt[1],
      lng: d.pt[0],
      difficulty: isEasy ? "easy" : "medium",
      clueLevel: isEasy ? "rich" : "subtle",
    });
    if (out.length >= 580) break;
  }
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));

const counts = out.reduce((acc, x) => ((acc[x.difficulty] = (acc[x.difficulty] || 0) + 1), acc), {});
const neCount = out.filter((x) => NE_STATES.has(x.state)).length;
const states = new Set(out.map((x) => x.state)).size;
console.log(`Wrote ${out.length} Indian locations across ${states} states/UTs -> ${OUT}`);
console.log("Difficulty mix:", counts, "| Northeast count:", neCount);
