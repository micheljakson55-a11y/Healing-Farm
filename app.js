"use strict";
/* =====================================================================
   Healing Farm — premium wellness farm. Vanilla JS, no build step.
   ARCHITECTURE (for the owner, kept deliberately simple):
   - index.html  : 4 destinations (Farm / Community / Play / More);
                   More holds Progress / Daily Growth / Support /
                   Journal / Profile as sub-tabs.
   - i18n.js     : every interface text in 6 languages (en/ar/es/fr/pt/de).
   - styles.css  : palette, layout, farm scenery, RTL rules.
   - app.js      : this file — state, timer, rendering, interactions.
   - sw.js       : offline caching (service worker).
   DATA: everything lives in localStorage under "healingFarmV1" on the
   user's device only. No accounts, no server, nothing sent anywhere.
   CORE MECHANIC: 1 tree per 3 clean hours (timestamp-based, so closing
   the app never loses progress), $0.03 VIRTUAL reward accounting per
   tree (integer cents internally: TREE_VALUE_CENTS=3), $5 intended
   future threshold (167 trees = $5.01). Virtual means: a symbol of
   progress, not real money and not a guaranteed payout. It is not
   withdrawable until a funded reward pool, server-side accounting,
   payment, fraud checks and legal review exist. Existing balances are
   recalculated at the $0.03 rate (balance is derived from earned trees,
   never stored).
   SETBACKS reset only the current streak. Trees, balance, journal and
   history are always preserved — that is the heart of the product.
   PLACEMENT vs PROGRESS: a tree is EARNED by time into the inventory
   (balance counts earned trees, planted or not), then PLANTED wherever
   the user taps. Moving a tree changes only its x/y — never the count,
   never the balance.
   COMMUNITY: the Gathering Grove chat lives in community.js (Supabase,
   lazy-loaded when the Community tab opens). All three groves
   (English/Arabic/Spanish) are open and anyone chats instantly as a
   guest (anonymous sign-in, random editable name). An email account
   is optional, only to keep identity + farm across devices; account
   users get farm cloud sync below (farm_snapshots, idempotent merge).
   THREE SEPARATE SYSTEMS (schema v2):
   1) Progression Engine — earned trees derive ONLY from stored
      timestamps (streakStart/nextTreeAt, 1 per 3 clean hours).
      Setbacks reset the streak timer only; earned trees are permanent.
   2) Inventory — unplaced earned trees (state.inventory, each with a
      deterministic id) + unlocked decorations not yet placed.
   3) Placement Map — plot/decoration slots -> tree/decoration id.
      Moving updates position only; it can never duplicate a tree,
      mint a reward, or change earned status (asserted in code).
   FUTURE HOOKS (not implemented): Healing Farm Plus
   subscriptions, optional rewarded ads. Essential support stays free.
   ===================================================================== */

/* ===== Change this one line to your real donation page ===== */
const DONATION_URL = "https://ko-fi.com/healingfarm";
/* ========================================================== */

const $ = (id) => document.getElementById(id);
const HOUR = 3600 * 1000;
const TREE_MS = 3 * HOUR;            // one tree every 3 clean hours
const TREE_VALUE_CENTS = 3;          // $0.03 virtual reward accounting per earned tree
const THRESHOLD_CENTS = 500;         // $5.00 intended future threshold (167 trees = $5.01)
const TREE_VALUE = TREE_VALUE_CENTS / 100; // derived, for display compat only
const THRESHOLD = THRESHOLD_CENTS / 100;   // derived, for display compat only
function isFiniteNum(v) { return typeof v === "number" && Number.isFinite(v); }
function clampNum(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
/* Rewarded ads are NOT implemented. This flag + stub only mark where a
   future, optional "watch an ad to protect streak progress" feature
   would hook in. It is never called and there is no button for it, so
   nothing in the app pretends ads exist. If it is ever built: optional
   only, never during SOS, never guilt-based, support stays free. */
const REWARDED_ADS_ENABLED = false;
function maybeProtectStreakWithAd() { return false; } // future hook only
/* COMMUNITY: see community.js — Supabase config (public publishable key
   only), guest-first auth, three realtime groves, report/block.
   CLOUD SYNC: email-account users sync a farm snapshot (see
   mergeFarmState + hfOnAccountUser below). Guests stay local-only.
   If the farm_snapshots table does not exist yet, sync disables
   itself silently — the farm never breaks because of sync. */
const STORE_KEY = "healingFarmV1";   // same key as before: old progress migrates
const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const SUPPORTED = ["en","ar","es","fr","pt","de"];
let lang = "en";
function detectLang() {
  const prefs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || "en"];
  for (const pref of prefs) {
    const code = String(pref).toLowerCase().split("-")[0];
    if (SUPPORTED.includes(code)) return code;
  }
  return "en";
}
function t(key, vars) {
  const dict = (window.HF_I18N && (window.HF_I18N[lang] || window.HF_I18N.en)) || {};
  let str = dict[key] || (window.HF_I18N.en[key]) || key;
  if (vars) for (const k in vars) str = str.split("{"+k+"}").join(String(vars[k]));
  return str;
}
function localeTag() { return lang === "ar" ? "ar-EG" : lang; } // Arabic-Indic digits (٠٫٠٣)
function num(n) { try { return new Intl.NumberFormat(localeTag()).format(n); } catch(e){ return String(n); } }
function ensureLangOptions() {
  const sel = document.getElementById("langSelect");
  if (!sel) return;
  const langs = (window.HF_LANGS && window.HF_LANGS.length) ? window.HF_LANGS : [
    { code: "en", label: "English" }, { code: "ar", label: "العربية" },
    { code: "es", label: "Español" }, { code: "fr", label: "Français" },
    { code: "pt", label: "Português" }, { code: "de", label: "Deutsch" },
  ];
  const have = Array.from(sel.options).map((o) => o.value);
  if (have.join(",") !== langs.map((l) => l.code).join(",")) {
    sel.innerHTML = "";
    langs.forEach((l) => {
      const o = document.createElement("option");
      o.value = l.code; o.textContent = l.label; sel.appendChild(o);
    });
  }
  sel.value = SUPPORTED.includes(lang) ? lang : "en";
}
function applyI18n() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  ensureLangOptions();
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.getAttribute("data-i18n"), { amount: moneyCents(TREE_VALUE_CENTS), threshold: moneyCents(THRESHOLD_CENTS) }); });
  document.querySelectorAll("[data-i18n-aria]").forEach(el => { el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria"))); });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(el => { el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder"))); });
}

const ACTIVITIES = [
  { id: "walk", key: "actWalk" }, { id: "read", key: "actRead" },
  { id: "exercise", key: "actExercise" }, { id: "learn", key: "actLearn" },
  { id: "water", key: "actWater" }, { id: "phone", key: "actPhone" },
  { id: "positive", key: "actPositive" }, { id: "skill", key: "actSkill" },
];
// Suggested order by focus (personalization); all remain available.
const ACTIVITY_ORDER = {
  recovery: ["walk","water","phone","positive","read","exercise","learn","skill"],
  growth: ["read","learn","skill","exercise","walk","positive","water","phone"],
  both: ["walk","read","water","positive","phone","exercise","learn","skill"],
};
const DISTRACTIONS = [
  { id: "walk", key: "distWalk" }, { id: "water", key: "distWater" },
  { id: "contact", key: "distContact" }, { id: "write", key: "distWrite" },
  { id: "shower", key: "distShower" },
];
const CONGRATS = ["congrats1","congrats2","congrats3","congrats4"];
const DECOR_UNLOCK = { stones: 3, flowers: 5, bench: 10, lanterns: 15, pond: 25 };
const DECOR_KINDS = ["flowers", "bench", "pond", "lanterns", "stones"]; // all placeable; pond is a fixed landmark slot
const DECOR_ICON = { flowers: "🌸", bench: "🪑", pond: "💧", lanterns: "🏮", stones: "🪨" };
/* Decoration slots sit around the meadow edges, distinct from tree
   plots, so decorations never block planting. x/y in % of scene. */
const DECOR_SLOTS = [
  { id: 0, x: 9, y: 42 }, { id: 1, x: 91, y: 42 }, { id: 2, x: 11, y: 16 },
  { id: 3, x: 88, y: 14 }, { id: 4, x: 48, y: 5 }, { id: 5, x: 24, y: 6 },
  { id: 6, x: 74, y: 6 }, { id: 7, x: 52, y: 68 },
  { id: 8, x: 78, y: 26, fixed: true }, // pond landmark (SVG pond lives here)
];
const DECOR_DEFAULT_SLOT = { flowers: 0, bench: 2, pond: 8, lanterns: 1, stones: 3 };
const SCHEMA_VERSION = 2;
const VARIETY_UNLOCK = { oak: 0, pine: 5, blossom: 25 };
/* Planting capacity: 14 x 12 = 168 spots, so the full 167-tree path to
   the $5 threshold (167 x $0.03 = $5.01) can actually be planted, with
   one spare. Spots live in the expanded .farm-world (160% x 160% of the
   scene, pan/pinch-zoom camera), so their on-screen spacing at zoom is
   comparable to the old 40-spot meadow; x is clamped away from the
   right edge so no spot or canopy is clipped. x/y are % of the
   tree/spot field inside the world. Defined here (before loadState)
   because migration remaps legacy trees onto the nearest spot. */
const SPOTS = (() => {
  const spots = [];
  for (let r = 0; r < 12; r++) {
    for (let c = 0; c < 14; c++) {
      spots.push({ id: r * 14 + c, x: 4.5 + c * 6.7 + (r % 2 ? 1.6 : 0), y: 2 + r * 6.4 });
    }
  }
  return spots;
})();

function defaultState() {
  return {
    version: SCHEMA_VERSION,
    onboarded: false,
    streakStart: null,
    nextTreeAt: null,
    bestStreakMs: 0,
    unplanted: 0,              // mirror of inventory.length (back-compat)
    inventory: [],             // [{id, earnedAt, species}] unplaced earned trees (variety preserved)
    trees: [],                 // [{id, earnedAt, plot, spot, x, y, species, plantedAt}]
    decorations: { placed: [] }, // [{id, kind, slot, x, y}] placement map for decor
    setbacks: 0,
    muted: false,
    ambientSound: false,       // optional wind/water ambience, OFF by default
    unlocksSeen: [],           // unlock ids already toasted (no repeat toasts)
    unlocksSeeded: false,
    reminders: false,
    notifiedFor: null,
    lastDailyNote: null,
    farmName: "",
    history: {},               // "2026-12-23": {planted:n, checkin:true, activities:n}
    growth: {},                // "2026-12-23": {done:[ids], reflection:{feeling,went,improve}}
    journal: [],               // {id, ts, text, milestone?} — device only
    lang: null,                // manual language choice; null = auto-detect
    focus: null,               // recovery | growth | both
    focusAsked: false,
    treeVariety: "oak",
    decor: { flowers: true, bench: true, pond: true, lanterns: true, stones: true },
    personalGoal: "",
    intentions: {},            // date -> text
    plusInterest: false,
    journalMilestones: [],     // milestone ids already auto-journaled
    checkins: {},              // "2026-12-23": {mood, note, ts} (older: energy) daily check-in
    sosReminder: "",           // user's own encouraging words, shown in SOS
    communityInterest: false,  // local-only Grove interest flag
  };
}

function legacyTreePos(plot) {
  const r1 = seeded(plot + 1), r2 = seeded(plot + 97);
  const depth = 0.15 + r2 * 0.8;
  return { x: 4 + r1 * 92, y: 2 + (1 - depth) * 52 };
}
let state = loadState();
let deferredInstallPrompt = null;
let breathTimers = [];
let audioCtx = null;
let calendarCursor = new Date(); calendarCursor.setDate(1);
let distract = { remain: 300, timer: null };

/* ---------- deterministic tree identity ----------
   Every earned tree has a stable id derived from WHEN it was earned
   (the scheduled timestamp) plus an index tie-breaker. The same tree
   therefore has the same id on every device and after every reload,
   which is what makes dedupe (load, merge, move) safe: identity is
   never re-minted by planting, moving, or syncing. */
function treeIdFor(earnedAt, index) {
  return "tree-" + Math.round(earnedAt) + (index ? "-" + index : "");
}
function uniqueTreeId(earnedAt, taken) {
  let i = 0, id = treeIdFor(earnedAt, 0);
  while (taken.has(id)) { i += 1; id = treeIdFor(earnedAt, i); }
  taken.add(id);
  return id;
}
function syncInventoryCount(s) { s.unplanted = (s.inventory || []).length; return s; }
function validSpecies(v) { return VARIETY_UNLOCK.hasOwnProperty(v) ? v : "oak"; }
function currentVariety(s) {
  const st = s || state;
  const earned = (st.trees || []).length + (st.inventory || []).length;
  const v = validSpecies(st.treeVariety);
  return earned >= VARIETY_UNLOCK[v] ? v : "oak";
}

/* ---------- safe migration (any old schema -> v2) ----------
   Pure function: takes the parsed stored object, returns a complete
   v2 state. Guarantees for returning users:
   - every planted tree is kept, with position/species/plantedAt;
   - streak timestamps, best streak, setbacks, journal, check-ins,
     history and settings are preserved untouched;
   - a count-only inventory (old `unplanted`/`unplantedGolden`)
     becomes inventory items with deterministic ids derived from the
     earning schedule (nextTreeAt backwards), so re-running migration
     on the same old data yields the same ids;
   - duplicate ids and duplicate plot occupancy are deduped (first
     wins; a duplicate-spot tree keeps its x/y, only spot is cleared);
   - decorations default-place flowers/bench exactly as the old
     ambient layers showed them, when unlocked and toggled on. */
/* Remap planted trees onto the nearest unused spot in the expanded
   168-spot grid. Idempotent for current saves (a tree sits exactly on
   its spot, distance 0); legacy 40-spot trees land on the closest new
   spot so occupancy stays truthful and nothing overlaps a spot that is
   then offered for planting. Position x/y is kept. Also used after a
   cloud merge, where two devices may have used the same spot. */
function remapTreeSpots(trees, usedSpots) {
  const used = usedSpots || new Set();
  trees.forEach((tr) => {
    let best = null, bestD = Infinity;
    for (const sp of SPOTS) {
      if (used.has(sp.id)) continue;
      const d = (sp.x - tr.x) * (sp.x - tr.x) + Math.pow((sp.y - tr.y) * 1.4, 2);
      if (d < bestD) { bestD = d; best = sp; }
    }
    if (best && (tr.spot !== null && tr.spot !== undefined || bestD <= 64)) { tr.spot = best.id; used.add(best.id); }
    else tr.spot = null;
  });
  return trees;
}
function migrateState(old) {
  const s = Object.assign(defaultState(), old || {});
  s.version = SCHEMA_VERSION;
  // NaN/corruption guards: timestamps and counters must be finite.
  s.streakStart = isFiniteNum(s.streakStart) && s.streakStart > 0 ? s.streakStart : null;
  s.nextTreeAt = isFiniteNum(s.nextTreeAt) && s.nextTreeAt > 0 ? s.nextTreeAt : null;
  s.bestStreakMs = isFiniteNum(s.bestStreakMs) ? Math.max(0, s.bestStreakMs) : 0;
  s.setbacks = isFiniteNum(s.setbacks) ? Math.max(0, Math.floor(s.setbacks)) : 0;
  const taken = new Set();
  const usedSpots = new Set();
  s.trees = (Array.isArray(old && old.trees) ? old.trees.filter((tr) => tr && typeof tr === "object") : []).map((tr, i) => {
    const plot = isFiniteNum(tr.plot) ? Math.trunc(tr.plot) : i;
    const plantedAt = isFiniteNum(tr.plantedAt) && tr.plantedAt > 0 ? tr.plantedAt : Date.now();
    const earnedAt = isFiniteNum(tr.earnedAt) && tr.earnedAt > 0 ? tr.earnedAt : plantedAt;
    let id = typeof tr.id === "string" && tr.id ? tr.id : null;
    if (!id || taken.has(id)) id = uniqueTreeId(earnedAt, taken); else taken.add(id);
    const legacy = legacyTreePos(plot);
    const spot = isFiniteNum(tr.spot) ? Math.trunc(tr.spot) : null;
    return { id, earnedAt, plot, spot,
      x: isFiniteNum(tr.x) ? clampNum(tr.x, 2, 96) : legacy.x,
      y: isFiniteNum(tr.y) ? clampNum(tr.y, 0, 92) : legacy.y,
      species: validSpecies(tr.species), plantedAt };
  }).filter((tr, i, arr) => arr.findIndex((x) => x.id === tr.id) === i);
  remapTreeSpots(s.trees, usedSpots);
  // Inventory: prefer stored items; otherwise expand the old count.
  if (Array.isArray(old && old.inventory)) {
    s.inventory = old.inventory
      .filter((it) => it && typeof it === "object")
      .map((it, i) => {
        const earnedAt = isFiniteNum(it.earnedAt) && it.earnedAt > 0 ? it.earnedAt : (s.nextTreeAt || Date.now());
        let id = typeof it.id === "string" && it.id ? it.id : null;
        if (!id || taken.has(id)) id = uniqueTreeId(earnedAt, taken); else taken.add(id);
        return { id, earnedAt, species: validSpecies(it.species || (old && old.treeVariety)) };
      });
  } else {
    const rawCount = ((isFiniteNum(old && old.unplanted) ? old.unplanted : 0) + (isFiniteNum(old && old.unplantedGolden) ? old.unplantedGolden : 0));
    const count = Math.min(100000, Math.max(0, Math.floor(rawCount))); // fractional counts floor, never round up a tree
    s.inventory = [];
    for (let i = 0; i < count; i++) {
      // Earned on schedule: the oldest waiting tree was due
      // (count - i) intervals before the next scheduled tree.
      const earnedAt = s.nextTreeAt ? s.nextTreeAt - (count - i) * TREE_MS : (i + 1) * TREE_MS;
      s.inventory.push({ id: uniqueTreeId(earnedAt, taken), earnedAt, species: validSpecies(old && old.treeVariety) });
    }
  }
  syncInventoryCount(s);
  s.communityInterest = !!(old && old.communityInterest);
  if (!s.history || typeof s.history !== "object") s.history = {};
  if (!s.growth || typeof s.growth !== "object") s.growth = {};
  if (!Array.isArray(s.journal)) s.journal = [];
  if (!SUPPORTED.includes(s.lang)) s.lang = null;
  if (!["recovery","growth","both"].includes(s.focus)) s.focus = null;
  if (!VARIETY_UNLOCK.hasOwnProperty(s.treeVariety)) s.treeVariety = "oak";
  s.decor = Object.assign({ flowers: true, bench: true, pond: true, lanterns: true, stones: true }, s.decor || {});
  if (!s.intentions || typeof s.intentions !== "object") s.intentions = {};
  if (!Array.isArray(s.journalMilestones)) s.journalMilestones = [];
  if (!s.checkins || typeof s.checkins !== "object") s.checkins = {};
  s.sosReminder = typeof s.sosReminder === "string" ? s.sosReminder : "";
  s.ambientSound = !!(old && old.ambientSound);
  s.unlocksSeen = Array.isArray(old && old.unlocksSeen) ? old.unlocksSeen.filter((x) => typeof x === "string") : [];
  s.unlocksSeeded = !!(old && old.unlocksSeeded);
  s.personalGoal = s.personalGoal || "";
  // Decorations placement map (dedupe by id and by slot).
  const placedRaw = (old && old.decorations && Array.isArray(old.decorations.placed))
    ? old.decorations.placed : null;
  const usedDecorSlots = new Set(), seenDecor = new Set();
  s.decorations = { placed: [] };
  const addDecor = (kind, slot) => {
    if (!DECOR_KINDS.includes(kind) || seenDecor.has(kind)) return;
    const sl = DECOR_SLOTS.find((x) => x.id === slot) || DECOR_SLOTS[DECOR_DEFAULT_SLOT[kind]];
    if (usedDecorSlots.has(sl.id)) return;
    seenDecor.add(kind); usedDecorSlots.add(sl.id);
    s.decorations.placed.push({ id: "decor-" + kind, kind, slot: sl.id, x: sl.x, y: sl.y });
  };
  if (placedRaw) placedRaw.forEach((d) => d && addDecor(d.kind, d.slot));
  else {
    // First v2 migration: keep the meadow looking as it did.
    const n = s.trees.length + s.inventory.length;
    ["flowers", "bench"].forEach((kind) => {
      if (n >= DECOR_UNLOCK[kind] && s.decor[kind]) addDecor(kind, DECOR_DEFAULT_SLOT[kind]);
    });
  }
  // Pond was a landscape toggle before it joined Inventory/Placement:
  // if it was showing (unlocked + toggled on) keep it placed; if the
  // toggle was off it stays in inventory, ready to place.
  {
    const n = s.trees.length + s.inventory.length;
    if (!seenDecor.has("pond") && n >= DECOR_UNLOCK.pond && s.decor.pond) addDecor("pond", DECOR_DEFAULT_SLOT.pond);
    s.decor.pond = seenDecor.has("pond");
  }
  // Backfill history from existing planted trees so the calendar is honest.
  s.trees.forEach((tr) => {
    const k = dateKey(new Date(tr.plantedAt));
    if (!s.history[k]) s.history[k] = { planted: 0, checkin: true, activities: 0 };
    if (!s.history[k]._backfilled) { s.history[k].planted += 1; }
  });
  Object.values(s.history).forEach((h) => { h._backfilled = true; });
  return s;
}
function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultState();
    return migrateState(JSON.parse(raw));
  } catch (e) { return defaultState(); }
}
window.__hfMigrateState = migrateState; // exposed for logic tests
function save() {
  // During an Edit session nothing is persisted until Confirm, so
  // Cancel can truly revert (and a refresh mid-edit keeps the old farm).
  if (typeof editSession !== "undefined" && editSession) return;
  syncInventoryCount(state);
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* storage blocked */ }
  scheduleCloudSave();
}


/* ---------- cloud farm sync (optional email account only) ----------
   Guests never sync: their farm is local-only, exactly as before.
   When community.js reports a permanent (email) account, we load the
   user's farm_snapshots row, MERGE it with the local farm, save the
   merged result locally and back to the cloud, then keep saving
   (debounced) on every local change.
   Merge is idempotent and can never duplicate a tree or reward:
   - planted trees are unioned by identity (plantedAt), so the same
     tree on two devices is still one tree;
   - total EARNED trees = max(local earned, remote earned), and the
     inventory is whatever earned trees are not planted yet — so
     earning/planting on two devices cannot mint extra trees;
   - journal/check-ins/history/growth are unioned, never removed;
   - streak keeps the longest, next-tree time keeps the latest
     (anti-re-earn), setbacks keep the highest count.
   If the farm_snapshots table is missing (owner has not run the SQL
   yet) or anything fails, sync turns itself off silently. */
let cloud = { sb: null, userId: null, ready: false, disabled: false, timer: null, saving: false };
function treeKey(tr) { return tr.id || String(tr.plantedAt || ("plot" + tr.plot)); }
function mergeFarmState(local, remote) {
  // Both sides pass through migration first, so old snapshots gain
  // deterministic ids and dedupe cleanly against new ones.
  const a = migrateState(local || {});
  const b = migrateState(remote || {});
  const out = Object.assign({}, a);
  const byKey = new Map();
  (b.trees || []).forEach((tr) => byKey.set(treeKey(tr), tr));
  (a.trees || []).forEach((tr) => byKey.set(treeKey(tr), tr)); // local position wins
  out.trees = remapTreeSpots([...byKey.values()].sort((x, y) => (x.plantedAt || 0) - (y.plantedAt || 0)));
  const earned = Math.max((a.trees || []).length + (a.inventory || []).length,
                          (b.trees || []).length + (b.inventory || []).length,
                          out.trees.length);
  // Inventory unioned by id, excluding anything already planted.
  const plantedIds = new Set(out.trees.map((tr) => tr.id));
  const invById = new Map();
  (b.inventory || []).concat(a.inventory || []).forEach((it) => {
    if (!plantedIds.has(it.id)) invById.set(it.id, it);
  });
  out.inventory = [...invById.values()].sort((x, y) => x.earnedAt - y.earnedAt);
  // Earned total is the ceiling: trim surplus inventory (never planted
  // trees) so two devices can never mint; top up deterministically if
  // a side only knew the count.
  const wantInventory = Math.max(0, earned - out.trees.length);
  if (out.inventory.length > wantInventory) out.inventory = out.inventory.slice(0, wantInventory);
  const takenIds = new Set([...plantedIds, ...out.inventory.map((it) => it.id)]);
  while (out.inventory.length < wantInventory) {
    const earnedAt = (out.nextTreeAt || Date.now()) - (wantInventory - out.inventory.length) * TREE_MS;
    out.inventory.push({ id: uniqueTreeId(earnedAt, takenIds), earnedAt, species: currentVariety(out) });
  }
  syncInventoryCount(out);
  // Decorations: union by kind, local placement wins, slot dedupe.
  const decorByKind = new Map();
  ((b.decorations || {}).placed || []).forEach((d) => decorByKind.set(d.kind, d));
  ((a.decorations || {}).placed || []).forEach((d) => decorByKind.set(d.kind, d));
  const usedSlots = new Set();
  out.decorations = { placed: [...decorByKind.values()].filter((d) => {
    if (usedSlots.has(d.slot)) return false; usedSlots.add(d.slot); return true;
  }) };
  out.decor = Object.assign({}, b.decor || {}, a.decor || {});
  DECOR_KINDS.forEach((k) => { out.decor[k] = out.decorations.placed.some((d) => d.kind === k); });
  out.onboarded = !!(a.onboarded || b.onboarded);
  out.streakStart = a.streakStart && b.streakStart ? Math.min(a.streakStart, b.streakStart)
    : (a.streakStart || b.streakStart || null);
  out.nextTreeAt = a.nextTreeAt && b.nextTreeAt ? Math.max(a.nextTreeAt, b.nextTreeAt)
    : (a.nextTreeAt || b.nextTreeAt || null);
  out.bestStreakMs = Math.max(a.bestStreakMs || 0, b.bestStreakMs || 0);
  out.setbacks = Math.max(a.setbacks || 0, b.setbacks || 0);
  const journalByKey = new Map();
  (b.journal || []).concat(a.journal || []).forEach((e) =>
    journalByKey.set(String(e.id || (e.ts + "|" + e.text)), e));
  out.journal = [...journalByKey.values()].sort((x, y) => (x.ts || 0) - (y.ts || 0));
  out.checkins = Object.assign({}, b.checkins || {}, a.checkins || {});
  out.intentions = Object.assign({}, b.intentions || {}, a.intentions || {});
  out.history = {};
  new Set([...Object.keys(a.history || {}), ...Object.keys(b.history || {})]).forEach((k) => {
    const ha = (a.history || {})[k] || {}, hb = (b.history || {})[k] || {};
    out.history[k] = {
      planted: Math.max(ha.planted || 0, hb.planted || 0),
      checkin: !!(ha.checkin || hb.checkin),
      activities: Math.max(ha.activities || 0, hb.activities || 0),
      _backfilled: true,
    };
  });
  out.growth = {};
  new Set([...Object.keys(a.growth || {}), ...Object.keys(b.growth || {})]).forEach((k) => {
    const ga = (a.growth || {})[k] || {}, gb = (b.growth || {})[k] || {};
    out.growth[k] = {
      done: [...new Set([...(gb.done || []), ...(ga.done || [])])],
      reflection: ga.reflection || gb.reflection || null,
    };
  });
  out.journalMilestones = [...new Set([...(b.journalMilestones || []), ...(a.journalMilestones || [])])];
  out.unlocksSeen = [...new Set([...(b.unlocksSeen || []), ...(a.unlocksSeen || [])])];
  out.unlocksSeeded = !!(a.unlocksSeeded || b.unlocksSeeded);
  ["farmName", "personalGoal", "sosReminder", "focus"].forEach((k) => { out[k] = a[k] || b[k] || out[k]; });
  out.focusAsked = !!(a.focusAsked || b.focusAsked);
  return out;
}
function scheduleCloudSave() {
  if (!cloud.ready || cloud.disabled || !cloud.sb || !cloud.userId) return;
  clearTimeout(cloud.timer);
  cloud.timer = setTimeout(pushCloudSnapshot, 4000);
}
async function pushCloudSnapshot() {
  if (!cloud.ready || cloud.disabled || cloud.saving) return;
  cloud.saving = true;
  try {
    const { error } = await cloud.sb.from("farm_snapshots")
      .upsert({ user_id: cloud.userId, state: state, updated_at: new Date().toISOString() });
    if (error) cloud.disabled = true;   // table missing / RLS: fail silently
  } catch (e) { cloud.disabled = true; }
  cloud.saving = false;
}
/* Called by community.js whenever the signed-in user changes.
   sb/user null, or a guest (anonymous) user -> sync off, farm local. */
window.hfOnAccountUser = async function (sb, user) {
  if (!sb || !user || user.is_anonymous) {
    cloud = { sb: null, userId: null, ready: false, disabled: false, timer: null, saving: false };
    return;
  }
  if (cloud.userId === user.id && cloud.ready) return;
  cloud.sb = sb; cloud.userId = user.id; cloud.disabled = false;
  try {
    const { data, error } = await sb.from("farm_snapshots")
      .select("state,updated_at").eq("user_id", user.id).maybeSingle();
    if (error) { cloud.disabled = true; return; }  // table not created yet
    if (data && data.state) {
      state = mergeFarmState(state, data.state);
      try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
      renderAll(false);
    }
    cloud.ready = true;
    pushCloudSnapshot();
  } catch (e) { cloud.disabled = true; }
};
window.__hfMergeFarmState = mergeFarmState; // exposed for logic tests

/* ---------- helpers ---------- */
function dateKey(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function today() { return dateKey(new Date()); }
function dayRecord(key) {
  if (!state.history[key]) state.history[key] = { planted: 0, checkin: false, activities: 0, _backfilled: true };
  return state.history[key];
}
function streakMs() { return state.streakStart ? Math.max(0, Date.now() - state.streakStart) : 0; }
function bestMs() { return Math.max(state.bestStreakMs || 0, streakMs()); }
function earnedTrees() {
  return state.trees.length + (Array.isArray(state.inventory)
    ? state.inventory.length : Math.max(0, Math.floor(state.unplanted) || 0));
}
/* Balance is DERIVED from earned trees in integer cents — never stored,
   so a rate change recalculates existing balances transparently. */
function balanceCents() { return earnedTrees() * TREE_VALUE_CENTS; }
function balance() { return balanceCents() / 100; } // earned, planted or not
/* Threshold % caps at 99 until the threshold is actually reached, so
   166 trees (498c) never displays as a rounded-up 100%. */
function thresholdPct(cents) {
  const c = isFiniteNum(cents) ? cents : balanceCents();
  if (c >= THRESHOLD_CENTS) return 100;
  return Math.min(99, Math.max(0, Math.floor((c / THRESHOLD_CENTS) * 100)));
}
function money(v) {
  try { return new Intl.NumberFormat(localeTag(), { style: "currency", currency: "USD" }).format(v); }
  catch (e) { return "$" + v.toFixed(2); }
}
function moneyCents(cents) { return money((isFiniteNum(cents) ? cents : 0) / 100); }
function fmtDuration(ms) {
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d > 0) return num(d) + t("unitD") + " " + num(h) + t("unitH");
  if (h > 0) return num(h) + t("unitH") + " " + num(mm) + t("unitM");
  return num(mm) + t("unitM");
}
function fmtCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  if (h > 0) return num(h) + t("unitH") + " " + num(m) + t("unitM");
  return num(m) + t("unitM") + " " + num(ss) + t("unitS");
}
function stage() {
  const n = earnedTrees();
  if (n >= 75) return { key: "stageForest", name: t("stageForest"), next: null };
  if (n >= 25) return { key: "stageFlourishing", name: t("stageFlourishing"), next: 75 };
  if (n >= 5) return { key: "stageGrowing", name: t("stageGrowing"), next: 25 };
  return { key: "stageSeedling", name: t("stageSeedling"), next: 5 };
}
// Deterministic pseudo-random from plot index, so trees stay put between renders.
function seeded(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

/* ---------- sound + haptics (optional audio module) ----------
   Rules: ambient sound is OFF by default (state.ambientSound), the
   existing mute (state.muted) is the master switch, and the
   AudioContext is created/resumed ONLY after an explicit user
   gesture (pointer/key) — never on load or from a timer tick.
   Everything is tiny Web Audio synthesis: no audio files. */
let audioUnlocked = false;
let ambient = { gain: null, source: null, plipTimer: null };
function ensureAudio() {
  if (!audioUnlocked) return null;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  } catch (e) { return null; }
}
function unlockAudio() { audioUnlocked = true; if (state.ambientSound && !state.muted) startAmbient(); }
document.addEventListener("pointerdown", unlockAudio, { once: true });
document.addEventListener("keydown", unlockAudio, { once: true });
function chime(notes) {
  if (state.muted) return;
  const ctx = ensureAudio(); if (!ctx) return;
  try {
    const t0 = ctx.currentTime;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = "sine"; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.14, t0 + i * 0.09 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.09 + 0.55);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + i * 0.09); osc.stop(t0 + i * 0.09 + 0.6);
    });
  } catch (e) { /* audio unavailable */ }
}
/* Soft water plip (pond tap / ambient), synthesized pitch-drop sine. */
function waterPlip() {
  if (state.muted || !state.ambientSound) return;
  const ctx = ensureAudio(); if (!ctx) return;
  try {
    const t0 = ctx.currentTime, osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, t0);
    osc.frequency.exponentialRampToValueAtTime(420, t0 + 0.18);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.05, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + 0.4);
  } catch (e) { /* ignore */ }
}
/* Gentle wind: looped filtered noise at very low gain + rare plips. */
function startAmbient() {
  if (ambient.source || state.muted || !state.ambientSound || document.hidden) return;
  const ctx = ensureAudio(); if (!ctx) return;
  try {
    const len = ctx.sampleRate * 2, buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; data[i] = last * 3.2; }
    const src = ctx.createBufferSource(); src.buffer = buffer; src.loop = true;
    const filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 420;
    const gain = ctx.createGain(); gain.gain.value = 0.035;
    const lfo = ctx.createOscillator(), lfoGain = ctx.createGain();
    lfo.frequency.value = 0.07; lfoGain.gain.value = 0.015;
    lfo.connect(lfoGain).connect(gain.gain);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(); lfo.start();
    ambient = { gain, source: src, lfo, plipTimer: setInterval(() => { if (!document.hidden && Math.random() < 0.5) waterPlip(); }, 9000) };
  } catch (e) { /* ignore */ }
}
function stopAmbient() {
  clearInterval(ambient.plipTimer);
  try { if (ambient.source) ambient.source.stop(); } catch (e) {}
  try { if (ambient.lfo) ambient.lfo.stop(); } catch (e) {}
  ambient = { gain: null, source: null, plipTimer: null };
}
function syncAmbient() {
  if (state.ambientSound && !state.muted && audioUnlocked && !document.hidden) startAmbient();
  else stopAmbient();
}
function buzz(ms) { if (!state.muted && navigator.vibrate) navigator.vibrate(ms); }

let toastTimer = null;
function toast(msg) {
  const el = $("toast");
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3600);
}
function leaves() {
  if (REDUCED) return;
  const layer = $("leafLayer");
  for (let i = 0; i < 12; i++) {
    const leaf = document.createElement("span");
    leaf.className = "leaf";
    leaf.textContent = ["🍃", "🌿", "✨"][i % 3];
    leaf.style.left = 8 + Math.random() * 84 + "vw";
    leaf.style.top = "-30px";
    leaf.style.setProperty("--drift", (Math.random() * 90 - 45) + "px");
    leaf.style.animationDelay = (Math.random() * 0.35) + "s";
    layer.appendChild(leaf);
    setTimeout(() => leaf.remove(), 2400);
  }
}

/* ---------- unlock reveal toasts ----------
   Compact toast the first time a decoration/milestone unlocks.
   Existing farms seed silently on first run (no toast storm). */
function currentUnlocks() {
  const out = [];
  Object.keys(DECOR_UNLOCK).forEach((kind) => {
    if (earnedTrees() >= DECOR_UNLOCK[kind])
      out.push({ id: "decor-" + kind, label: t("decor" + kind.charAt(0).toUpperCase() + kind.slice(1)) });
  });
  if (typeof MILESTONES !== "undefined") MILESTONES.forEach((ms) => {
    if (ms.test()) out.push({ id: "ms-" + ms.titleKey, label: t(ms.titleKey) });
  });
  return out;
}
function checkUnlocks() {
  const now = currentUnlocks();
  if (!state.unlocksSeeded) {
    state.unlocksSeen = now.map((u) => u.id); state.unlocksSeeded = true; save(); return;
  }
  const fresh = now.filter((u) => !state.unlocksSeen.includes(u.id));
  if (!fresh.length) return;
  fresh.forEach((u) => state.unlocksSeen.push(u.id));
  save();
  toast("✨ " + t("unlockToast", { name: fresh[0].label }));
  chime([783.99, 1046.5]); buzz(25);
}

/* ---------- ambient environmental life ----------
   Subtle, GPU-friendly (transform/opacity only), staggered, and
   paused while the tab is hidden. All of it is decorative. */
function spawnFallingLeaf() {
  if (REDUCED || document.hidden || state.trees.length < 1) return;
  const layer = $("ambientLeaves"); if (!layer || layer.childElementCount > 2) return;
  const leaf = document.createElement("span");
  leaf.className = "ambient-leaf"; leaf.textContent = ["🍃", "🌿", "🍂"][Math.floor(Math.random() * 3)];
  leaf.style.left = 10 + Math.random() * 80 + "%";
  leaf.style.setProperty("--drift", (Math.random() * 70 - 35) + "px");
  leaf.style.animationDuration = (6 + Math.random() * 4) + "s";
  layer.appendChild(leaf);
  setTimeout(() => leaf.remove(), 10500);
}
function pondRipple(manual) {
  if (REDUCED) return;
  const pond = $("pond"), ripples = $("pondRipples");
  if (!pond || pond.hidden || !ripples || document.hidden) return;
  const ns = "http://www.w3.org/2000/svg";
  const el = document.createElementNS(ns, "ellipse");
  el.setAttribute("cx", String(865 + Math.random() * 130));
  el.setAttribute("cy", String(638 + Math.random() * 28));
  el.setAttribute("rx", "12"); el.setAttribute("ry", "4");
  el.setAttribute("class", "pond-ripple");
  ripples.appendChild(el);
  setTimeout(() => el.remove(), 2600);
  if (manual) waterPlip();
}
function petalBurst(xPct, yPct) {
  if (REDUCED) return;
  const layer = $("ambientLeaves"); if (!layer) return;
  for (let i = 0; i < 7; i++) {
    const p = document.createElement("span");
    p.className = "petal"; p.textContent = ["🌸", "✿", "🌼"][i % 3];
    p.style.left = xPct + "%"; p.style.bottom = yPct + "%";
    p.style.setProperty("--px", (Math.random() * 64 - 32) + "px");
    p.style.setProperty("--py", (-(18 + Math.random() * 34)) + "px");
    p.style.animationDelay = (i * 0.03) + "s";
    layer.appendChild(p);
    setTimeout(() => p.remove(), 1400);
  }
}
function startAmbientLife() {
  if (REDUCED) return;
  setInterval(spawnFallingLeaf, 14000);
  setInterval(() => pondRipple(false), 22000);
  setTimeout(spawnFallingLeaf, 5000);
  setTimeout(() => pondRipple(false), 9000);
}

/* ---------- SYSTEM 1: Progression Engine ----------
   Earned trees derive only from authoritative stored timestamps:
   streakStart + nextTreeAt schedule, 1 tree per 3 clean hours.
   The 1s interval merely *checks*; closing the app for a week earns
   exactly the same as watching it, because due trees are computed
   from nextTreeAt, never counted by ticks. Each due tree enters the
   Inventory with a deterministic id from its scheduled time. */
const MAX_COLLECT_PER_CHECK = 5000; // ~625 days of trees; corrupt far-past guard
function collectEarned() {
  if (typeof editSession !== "undefined" && editSession) return 0; // collect after Confirm/Cancel
  if (!isFiniteNum(state.streakStart) || !isFiniteNum(state.nextTreeAt)) return 0;
  const now = Date.now();
  if (now < state.nextTreeAt) return 0; // not due: no Set building on the 1s tick
  let earned = 0;
  const taken = new Set([...state.trees.map((t) => t.id), ...state.inventory.map((i) => i.id)]);
  while (now >= state.nextTreeAt && earned < MAX_COLLECT_PER_CHECK) {
    const earnedAt = state.nextTreeAt;
    state.inventory.push({ id: uniqueTreeId(earnedAt, taken), earnedAt, species: currentVariety() });
    state.nextTreeAt += TREE_MS;
    earned += 1;
  }
  // Still due after the cap means a corrupt/far-past timestamp: resync
  // the schedule instead of looping (or minting) without bound.
  if (now >= state.nextTreeAt) state.nextTreeAt = now + TREE_MS;
  syncInventoryCount(state);
  if (earned > 0) {
    save();
    chime([659.25, 783.99]); buzz(40);
    toast(t("treeReadyToast", { n: num(earned) }));
    setTimeout(checkUnlocks, 3800);
    maybeNotifyTreeReady();
    renderFarm(false); renderDashboard();
  }
  return earned;
}

const TREE_ART = [
  // [gradient id, highlight dot, accent dot]
  ["url(#oakLeaf0)", "#C6E3A6", "#EBF2D8"],
  ["url(#oakLeaf1)", "#D3EAA9", "#F2F5DC"],
  ["url(#oakLeaf2)", "#B7DAB2", "#E5F0DC"],
];
function treeStage(plantedAt) {
  const ageDays = (Date.now() - plantedAt) / (24 * HOUR);
  if (ageDays < 1) return { name: "sapling", scale: 0.56 };
  if (ageDays < 3) return { name: "young", scale: 0.74 };
  if (ageDays < 7) return { name: "developing", scale: 0.90 };
  return { name: "mature", scale: 1.06 };
}
function treeSVG(i, size, species, stageName) {
  const [leafGrad, hiColor] = TREE_ART[i % TREE_ART.length];
  const w = Math.round(size * 1.15);
  const h = Math.round(size * 1.5);
  // Shared soft elliptical ground shadow unifying every tree with the meadow.
  const shadow = '<ellipse cx="32" cy="74" rx="' + (stageName === "sapling" ? 11 : stageName === "young" ? 16 : 21) + '" ry="5.5" fill="#2A442E" opacity="0.22"/>';
  if (stageName === "sapling") {
    const soil = '<ellipse cx="32" cy="73" rx="11" ry="4" fill="#9C7A56" opacity="0.72"/><ellipse cx="32" cy="72" rx="8" ry="2.6" fill="#7D5F42" opacity="0.65"/>';
    if (species === "pine") {
      return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 64 82" aria-hidden="true">' + shadow + soil
        + '<path d="M32 72 V50" stroke="#6E4F37" stroke-width="3.4" stroke-linecap="round"/>'
        + '<path d="M32 34 L44 54 H20 Z" fill="url(#pineGrad)"/>'
        + '<path d="M32 24 L41 41 H23 Z" fill="#63936B"/>'
        + '<path d="M32 26 L36 36 H28 Z" fill="#8BC08E" opacity="0.6"/></svg>';
    }
    const lf1 = species === "blossom" ? "#F3C3D3" : "#7CB070";
    const lf2 = species === "blossom" ? "#FCE0E8" : "#9BCB84";
    return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 64 82" aria-hidden="true">' + shadow + soil
      + '<path d="M32 72 Q31 58 32 45" fill="none" stroke="#6D8C56" stroke-width="3.6" stroke-linecap="round"/>'
      + '<path d="M32 54 Q16 51 15 36 Q30 37 32 54 Z" fill="' + lf1 + '"/>'
      + '<path d="M32 47 Q47 44 49 29 Q34 30 32 47 Z" fill="' + lf2 + '"/>'
      + (species === "blossom"
        ? '<circle cx="32" cy="40" r="4" fill="#FFF3F7"/><circle cx="32" cy="40" r="1.6" fill="#F5CF71"/>'
        : '<path d="M29 44 Q23 40 20 39" stroke="#C6E4A7" stroke-width="1.3" fill="none" stroke-linecap="round"/>')
      + '</svg>';
  }

  const young = stageName === "young", developing = stageName === "developing";
  let trunk = '', canopy = '';
  if (species === "pine") {
    trunk = '<path d="M28 73 L30 48 H34 L36 73 Q32 76 28 73 Z" fill="url(#oakTrunk)"/>';
    if (young) {
      canopy = '<path d="M32 16 L49 48 H15 Z" fill="url(#pineGrad)"/>'
        + '<path d="M32 8 L45 33 H19 Z" fill="#5D8F67"/>'
        + '<path d="M30 14 L38 29 H26 Z" fill="#8CC091" opacity="0.45"/>';
    } else {
      canopy = '<path d="M32 22 L56 58 H8 Z" fill="#2A4F3B"/>'
        + '<path d="M32 12 L52 46 H12 Z" fill="url(#pineGrad)"/>'
        + '<path d="M32 4 L46 31 H18 Z" fill="#5F9268"/>'
        + '<path d="M30 9 L40 26 H24 Z" fill="#90C495" opacity="0.45"/>'
        + '<path d="M22 38 L34 32 L40 40 L26 44 Z" fill="#84B88A" opacity="0.32"/>'
        + (developing ? '<circle cx="24" cy="48" r="2.6" fill="#B57B59"/><circle cx="39" cy="51" r="2.4" fill="#A86F4E"/>'
          : '<circle cx="21" cy="52" r="2.6" fill="#B57B59"/><circle cx="40" cy="46" r="2.8" fill="#B57B59"/><circle cx="31" cy="34" r="2.2" fill="#C48A65"/>');
    }
  } else if (species === "blossom") {
    trunk = '<path d="M27 73 Q30 60 30 42 H34 Q35 60 38 73 Q32 76 27 73 Z" fill="url(#oakTrunk)"/>'
      + '<path d="M32 52 Q24 44 20 38" stroke="#6F4F38" stroke-width="2.6" fill="none" stroke-linecap="round"/>'
      + '<path d="M33 49 Q41 42 46 36" stroke="#6F4F38" stroke-width="2.4" fill="none" stroke-linecap="round"/>';
    if (young) {
      canopy = '<circle cx="32" cy="31" r="15" fill="url(#blossomGrad)"/>'
        + '<circle cx="20" cy="38" r="10" fill="#EBB4C8"/>'
        + '<circle cx="44" cy="37" r="10" fill="#F6CDD9"/>'
        + '<circle cx="27" cy="24" r="3" fill="#FFF7FA"/><circle cx="39" cy="30" r="2.5" fill="#FFF7FA"/>';
    } else {
      canopy = '<circle cx="32" cy="26" r="20" fill="url(#blossomGrad)"/>'
        + '<circle cx="16" cy="36" r="13" fill="#E8ACC2"/>'
        + '<circle cx="48" cy="35" r="13" fill="#F3C3D3"/>'
        + '<circle cx="24" cy="20" r="11" fill="#FBE0E9" opacity="0.72"/>'
        + '<circle cx="40" cy="22" r="9" fill="#FFF2F6" opacity="0.6"/>'
        + '<circle cx="19" cy="31" r="2.8" fill="#FFF7FA"/><circle cx="35" cy="18" r="3" fill="#FFF7FA"/><circle cx="45" cy="31" r="2.6" fill="#FFF7FA"/>'
        + (developing ? '' : '<circle cx="14" cy="68" r="2.2" fill="#F5C7D6" opacity="0.85"/><circle cx="47" cy="70" r="2" fill="#FBE0E9" opacity="0.85"/><circle cx="28" cy="74" r="1.8" fill="#F5C7D6" opacity="0.8"/>');
    }
  } else {
    trunk = '<path d="M26 73 Q29 59 29 41 H35 Q35 59 39 73 Q32 76 26 73 Z" fill="url(#oakTrunk)"/>'
      + '<path d="M31 54 Q23 46 18 40" stroke="#6B4D35" stroke-width="2.5" fill="none" stroke-linecap="round"/>'
      + '<path d="M33 50 Q42 43 46 37" stroke="#6B4D35" stroke-width="2.3" fill="none" stroke-linecap="round"/>';
    if (young) {
      canopy = '<circle cx="22" cy="38" r="11" fill="' + leafGrad + '"/>'
        + '<circle cx="42" cy="37" r="10.5" fill="' + leafGrad + '"/>'
        + '<circle cx="32" cy="28" r="15" fill="' + leafGrad + '"/>'
        + '<ellipse cx="27" cy="21" rx="7" ry="4.5" fill="' + hiColor + '" opacity="0.5"/>';
    } else {
      canopy = '<circle cx="16" cy="36" r="13.5" fill="' + leafGrad + '"/>'
        + '<circle cx="48" cy="35" r="13" fill="' + leafGrad + '"/>'
        + '<circle cx="32" cy="24" r="20.5" fill="' + leafGrad + '"/>'
        + '<ellipse cx="25" cy="15" rx="10" ry="6" fill="' + hiColor + '" opacity="0.48"/>'
        + '<circle cx="41" cy="24" r="7" fill="' + hiColor + '" opacity="0.28"/>'
        + (developing ? '<circle cx="20" cy="33" r="2.2" fill="#E3C18B"/><circle cx="42" cy="36" r="2.1" fill="#E3C18B"/>'
          : '<circle cx="19" cy="31" r="2.4" fill="#E8CA94"/><circle cx="43" cy="29" r="2.3" fill="#E8CA94"/><circle cx="31" cy="19" r="2" fill="#F4DFB4" opacity="0.8"/>');
    }
  }
  return '<svg width="' + w + '" height="' + h + '" viewBox="0 0 64 82" aria-hidden="true">'
    + shadow + trunk + canopy + '</svg>';
}

/* ---------- SYSTEMS 2+3: Inventory & Placement Map ----------
   Inventory holds unplaced earned trees (deterministic ids) and
   unlocked decorations not yet placed. The Placement Map is derived
   from state.trees (plot/spot -> tree id) and
   state.decorations.placed (slot -> decoration id); it is never a
   second source of truth. Planting moves one inventory item into
   the map; moving/returning updates position only. Every mutator
   asserts earned count and balance are unchanged. */
/* SPOTS (168) is defined near the top constants — migration needs it
   before loadState() runs. */
function placementMap() {
  const map = {};
  state.trees.forEach((tr) => { if (tr.spot !== null && tr.spot !== undefined) map[tr.spot] = tr.id; });
  return map;
}
function decorPlacementMap() {
  const map = {};
  state.decorations.placed.forEach((d) => { map[d.slot] = d.id; });
  return map;
}
function decorUnlocked(kind) { return earnedTrees() >= DECOR_UNLOCK[kind]; }
function decorInInventory() {
  const placed = new Set(state.decorations.placed.map((d) => d.kind));
  return DECOR_KINDS.filter((k) => decorUnlocked(k) && !placed.has(k));
}
/* placement.mode: null | "plant" | "edit" | "decor"
   Edit session: snapshot taken on entry; nothing persists until
   Confirm; Cancel restores the snapshot exactly. */
let placement = { mode: null, treeId: null, decorKind: null, inventoryId: null };
let editSession = null;
function spotOccupied(spot, exceptId) {
  // Occupancy is by spot id. The tight proximity fallback only covers
  // legacy spot-less trees; it must stay smaller than the grid spacing
  // (6.7 x 6.4) or dense neighbours would block each other and the
  // 167-tree capacity would be unreachable.
  return state.trees.some((tr) => tr.id !== exceptId &&
    (tr.spot === spot.id ||
     ((tr.spot === null || tr.spot === undefined) &&
      Math.abs(tr.x - spot.x) < 3.2 && Math.abs(tr.y - spot.y) < 3.2)));
}
function emptySpots(exceptId) { return SPOTS.filter((sp) => !spotOccupied(sp, exceptId)); }
function decorSlotOccupied(slot, exceptKind) {
  return state.decorations.placed.some((d) => d.kind !== exceptKind && d.slot === slot.id);
}
function assertNoMint(before, label) {
  console.assert(earnedTrees() === before.count && balance() === before.balance,
    label + " must never create a tree or change balance");
}
function totals() { return { count: earnedTrees(), balance: balance() }; }

function renderSpots() {
  const field = $("spotField");
  const showPlant = placement.mode === "plant" ||
    (placement.mode === null && state.inventory.length > 0);
  const showEditTree = placement.mode === "edit" && placement.treeId !== null;
  field.innerHTML = "";
  field.hidden = !(showPlant || showEditTree);
  if (!field.hidden) {
    field.classList.toggle("is-placing", placement.mode === "plant" || showEditTree);
    const empties = emptySpots(showEditTree ? placement.treeId : null);
    field.classList.toggle("spots-many", empties.length > 48); // pulse-animation cap
    empties.forEach((spot) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "plant-spot";
      b.style.left = spot.x + "%";
      b.style.bottom = spot.y + "%";
      b.style.zIndex = String(Math.round((1 - spot.y / 62) * 100) + 1);
      b.setAttribute("aria-label", t(showEditTree ? "moveSpotLabel" : "plantSpotLabel"));
      b.innerHTML = "<span aria-hidden=\"true\">＋</span>";
      b.addEventListener("click", () => {
        if (showEditTree) moveTreeTo(spot); else plantAt(spot);
      });
      field.appendChild(b);
    });
  }
  // Decoration slots (distinct from tree plots).
  const dField = $("decorSpotField");
  if (!dField) return;
  const showDecor = placement.mode === "decor" ||
    (placement.mode === "edit" && placement.decorKind !== null);
  dField.innerHTML = "";
  dField.hidden = !showDecor;
  if (showDecor) {
    DECOR_SLOTS.filter((sl) => !decorSlotOccupied(sl, placement.decorKind) && (placement.decorKind === "pond" ? sl.fixed : !sl.fixed)).forEach((slot) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "plant-spot decor-spot";
      b.style.left = slot.x + "%";
      b.style.bottom = slot.y + "%";
      b.setAttribute("aria-label", t("decorChooseSpot"));
      b.innerHTML = "<span aria-hidden=\"true\">✦</span>";
      b.addEventListener("click", () => placeDecorAt(slot));
      dField.appendChild(b);
    });
  }
}
function decorSVG(kind) {
  if (kind === "bench") {
    return '<svg class="decor-svg" viewBox="0 0 68 48" width="56" height="40" aria-hidden="true">'
      + '<ellipse cx="34" cy="43" rx="28" ry="4.5" fill="#2A442E" opacity="0.22"/>'
      + '<rect x="12" y="29" width="5" height="14" rx="1.5" fill="#63452E"/>'
      + '<rect x="51" y="29" width="5" height="14" rx="1.5" fill="#63452E"/>'
      + '<rect x="12" y="11" width="4.5" height="20" rx="1.5" fill="#705035"/>'
      + '<rect x="51.5" y="11" width="4.5" height="20" rx="1.5" fill="#705035"/>'
      + '<rect x="8" y="13" width="52" height="5.5" rx="2" fill="#B6875A" stroke="#7A5636" stroke-width="1.2"/>'
      + '<rect x="8" y="20.5" width="52" height="5.5" rx="2" fill="#C49567" stroke="#7A5636" stroke-width="1.2"/>'
      + '<rect x="6" y="28" width="56" height="6.5" rx="2.2" fill="#D1A475" stroke="#7A5636" stroke-width="1.2"/>'
      + '<rect x="9" y="29.5" width="50" height="2" rx="1" fill="#E9C79B" opacity="0.55"/></svg>';
  }
  if (kind === "lanterns") {
    return '<svg class="decor-svg decor-lantern-svg" viewBox="0 0 56 76" width="44" height="60" aria-hidden="true">'
      + '<circle class="lantern-halo" cx="28" cy="24" r="24" fill="url(#lanternGlow)"/>'
      + '<ellipse cx="28" cy="70" rx="12" ry="3.8" fill="#2A442E" opacity="0.24"/>'
      + '<rect x="25.5" y="26" width="5" height="44" rx="2" fill="#5A4638"/>'
      + '<rect x="20" y="66" width="16" height="5" rx="2" fill="#6F5947"/>'
      + '<rect x="20" y="14" width="16" height="17" rx="3" fill="#FFF0BC" stroke="#5A4638" stroke-width="2"/>'
      + '<ellipse cx="28" cy="23" rx="3.2" ry="4.5" fill="#F9C15A"/>'
      + '<path d="M16 15 L28 6 L40 15 Z" fill="#4D3D31"/>'
      + '<circle cx="28" cy="5.5" r="2.2" fill="#6E5847"/></svg>';
  }
  if (kind === "stones") {
    return '<svg class="decor-svg" viewBox="0 0 64 36" width="52" height="30" aria-hidden="true">'
      + '<ellipse cx="22" cy="24" rx="14" ry="7.5" fill="#B5B09B" stroke="#7E7A67" stroke-width="1.3"/>'
      + '<ellipse cx="19" cy="21" rx="7" ry="3" fill="#DAD5C2" opacity="0.7"/>'
      + '<ellipse cx="43" cy="21" rx="11" ry="6" fill="#C4BFA9" stroke="#7E7A67" stroke-width="1.3"/>'
      + '<ellipse cx="40" cy="18.5" rx="5.5" ry="2.5" fill="#E6E1CF" opacity="0.7"/>'
      + '<ellipse cx="34" cy="29" rx="7" ry="4" fill="#9E9A85"/></svg>';
  }
  return '<svg class="decor-svg" viewBox="0 0 68 46" width="56" height="38" aria-hidden="true">'
    + '<ellipse cx="34" cy="40" rx="24" ry="4.5" fill="#2A442E" opacity="0.16"/>'
    + '<path d="M18 39 Q16 28 14 21 M34 40 Q33 24 34 15 M50 39 Q52 28 54 22" stroke="#5D8A4D" stroke-width="2.4" fill="none" stroke-linecap="round"/>'
    + '<path d="M18 36 Q10 31 8 26 Q17 28 18 36 Z M34 36 Q24 32 22 26 Q32 28 34 36 Z M50 36 Q60 31 62 26 Q52 28 50 36 Z" fill="#709F5E"/>'
    + '<g transform="translate(14 20)"><circle cx="0" cy="-4.5" r="3.4" fill="#F5C9D7"/><circle cx="-4.3" cy="0" r="3.4" fill="#FBE2EA"/><circle cx="4.3" cy="0" r="3.4" fill="#F5C9D7"/><circle cx="0" cy="4.2" r="3.4" fill="#FBE2EA"/><circle cx="0" cy="0" r="2.6" fill="#F4CC69"/></g>'
    + '<g transform="translate(34 14)"><circle cx="0" cy="-5" r="3.8" fill="#FFF8EC"/><circle cx="-4.8" cy="0" r="3.8" fill="#FFF2DC"/><circle cx="4.8" cy="0" r="3.8" fill="#FFF8EC"/><circle cx="0" cy="4.8" r="3.8" fill="#FFF2DC"/><circle cx="0" cy="0" r="3" fill="#E8AE52"/></g>'
    + '<g transform="translate(54 21) scale(0.9)"><circle cx="0" cy="-4.5" r="3.4" fill="#FBE29D"/><circle cx="-4.3" cy="0" r="3.4" fill="#FFF3C8"/><circle cx="4.3" cy="0" r="3.4" fill="#FBE29D"/><circle cx="0" cy="4.2" r="3.4" fill="#FFF3C8"/><circle cx="0" cy="0" r="2.6" fill="#D58F48"/></g></svg>';
}
function renderDecorations() {
  const field = $("decorField");
  if (!field) return;
  field.innerHTML = "";
  state.decorations.placed.filter((d) => d.kind !== "pond").forEach((d) => { // pond visual is the SVG landmark
    const el = document.createElement("div");
    el.className = "farm-decor decor-" + d.kind +
      (placement.mode === "edit" ? " move-selectable" : "") +
      (placement.decorKind === d.kind ? " is-selected" : "");
    el.style.left = d.x + "%";
    el.style.bottom = d.y + "%";
    el.innerHTML = decorSVG(d.kind);
    el.setAttribute("data-decor-kind", d.kind);
    el.setAttribute("aria-label", t("decor" + d.kind.charAt(0).toUpperCase() + d.kind.slice(1)));
    if (placement.mode !== "edit") {
      // Inspect popover for every decoration (flowers also burst petals).
      el.classList.add("decor-tappable");
      if (d.kind === "flowers") el.classList.add("flowers-tappable");
      el.setAttribute("role", "button"); el.setAttribute("tabindex", "0");
      if (d.kind === "flowers") el.setAttribute("aria-label", t("flowersTapLabel"));
      const inspect = () => {
        if (d.kind === "flowers") petalBurst(d.x, d.y + 4);
        showDecorPopover(d.kind, el); buzz(12);
      };
      el.addEventListener("click", inspect);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inspect(); } });
    }
    if (placement.mode === "edit") {
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      const pick = () => {
        placement.decorKind = placement.decorKind === d.kind ? null : d.kind;
        placement.treeId = null;
        renderFarm(false); renderDashboard();
      };
      el.addEventListener("click", pick);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
    }
    field.appendChild(el);
  });
}
function plantAt(spot) {
  if (state.inventory.length <= 0 || spotOccupied(spot, null)) return false;
  const before = totals();
  const idx = Math.max(0, state.inventory.findIndex((i) => i.id === placement.inventoryId));
  const item = state.inventory.splice(idx, 1)[0]; // same id: planting never re-mints
  const used = new Set(state.trees.map((tr) => tr.plot));
  let plot = 0; while (used.has(plot)) plot += 1;
  state.trees.push({ id: item.id, earnedAt: item.earnedAt, plot, spot: spot.id,
    x: spot.x, y: spot.y, species: validSpecies(item.species), plantedAt: Date.now() });
  syncInventoryCount(state);
  assertNoMint(before, "planting");
  const rec = dayRecord(today()); rec.planted += 1; rec.checkin = true;
  placement = { mode: null, treeId: null, decorKind: null, inventoryId: null };
  save(); // persists immediately, outside Edit Mode
  renderFarm(true); renderDashboard(); renderProgress();
  chime([523.25, 659.25, 783.99, 1046.5]); buzz([30, 40, 30]); leaves();
  toast("🌳 " + t(CONGRATS[earnedTrees() % CONGRATS.length]) + " " + t("plantedToast", { amount: moneyCents(balanceCents()) }));
  maybeJournalMilestones();
  setTimeout(checkUnlocks, 3800);
  return true;
}
function moveTreeTo(spot) {
  const tree = state.trees.find((tr) => tr.id === placement.treeId);
  if (!tree || spotOccupied(spot, tree.id)) return false;
  const before = totals();
  tree.spot = spot.id; tree.x = spot.x; tree.y = spot.y; // position only
  assertNoMint(before, "moving a tree");
  placement.treeId = null;
  if (placement.mode !== "edit") { save(); toast(t("movedToast")); }
  renderFarm(false); renderDashboard();
  chime([659.25, 783.99]); buzz(25);
  return true;
}
function placeDecorAt(slot) {
  const kind = placement.decorKind;
  if (!kind || !decorUnlocked(kind) || decorSlotOccupied(slot, kind)) return false;
  const before = totals();
  if (kind === "pond" && !slot.fixed) return false;
  if (kind !== "pond" && slot.fixed) return false;
  const existing = state.decorations.placed.find((d) => d.kind === kind);
  if (existing) { existing.slot = slot.id; existing.x = slot.x; existing.y = slot.y; }
  else state.decorations.placed.push({ id: "decor-" + kind, kind, slot: slot.id, x: slot.x, y: slot.y });
  state.decor[kind] = true; // Settings toggle mirrors placement
  assertNoMint(before, "placing a decoration");
  placement.decorKind = null;
  if (placement.mode !== "edit") {
    placement.mode = null;
    save(); toast(t("decorPlacedToast"));
  }
  renderFarm(false); renderDashboard(); renderProfile();
  chime([659.25, 783.99]); buzz(20);
  return true;
}
function returnSelectedToInventory() {
  const before = totals();
  if (placement.treeId) {
    const idx = state.trees.findIndex((tr) => tr.id === placement.treeId);
    if (idx < 0) return false;
    const tree = state.trees.splice(idx, 1)[0];
    state.inventory.push({ id: tree.id, earnedAt: tree.earnedAt, species: validSpecies(tree.species) }); // identity + variety preserved
    state.inventory.sort((a, b) => a.earnedAt - b.earnedAt);
    syncInventoryCount(state);
    placement.treeId = null;
  } else if (placement.decorKind) {
    state.decorations.placed = state.decorations.placed.filter((d) => d.kind !== placement.decorKind);
    state.decor[placement.decorKind] = false;
    placement.decorKind = null;
  } else return false;
  assertNoMint(before, "returning to inventory");
  hideTreePopover();
  renderFarm(false); renderDashboard();
  buzz(20);
  return true;
}
/* ---------- Edit Mode: transactional draft/commit buffer ----------
   committed = deep snapshot of the live placement map on entry.
   draft     = the working copy the UI mutates (state.trees /
               state.inventory / state.decorations point at it).
   save() is blocked while a session is open, so localStorage still
   holds the committed map. Confirm swaps draft in and persists in
   ONE localStorage write (atomic); Cancel discards the draft and
   restores committed untouched. */
function placementSnapshot() {
  return JSON.parse(JSON.stringify({
    trees: state.trees, inventory: state.inventory,
    decorations: state.decorations, decor: state.decor,
  }));
}
function enterEditMode() {
  if (placement.mode === "edit") return;
  editSession = { committed: placementSnapshot(), draft: null };
  editSession.draft = placementSnapshot();
  state.trees = editSession.draft.trees;
  state.inventory = editSession.draft.inventory;
  state.decorations = editSession.draft.decorations;
  state.decor = editSession.draft.decor;
  placement = { mode: "edit", treeId: null, decorKind: null, inventoryId: null };
  hideTreePopover();
  renderFarm(false); renderDashboard();
  $("farmScene").scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "center" });
}
function confirmEdit() {
  if (!editSession) return;
  // Commit: draft becomes the live map, persisted in one write.
  state.trees = editSession.draft.trees;
  state.inventory = editSession.draft.inventory;
  state.decorations = editSession.draft.decorations;
  state.decor = editSession.draft.decor;
  syncInventoryCount(state);
  editSession = null; // clear first so save() persists the session
  placement = { mode: null, treeId: null, decorKind: null, inventoryId: null };
  hideTreePopover();
  save();
  collectEarned(); // anything that became due during editing
  renderFarm(false); renderDashboard();
  toast(t("editSavedToast"));
  chime([659.25, 783.99]); buzz(25);
}
function cancelEdit() {
  if (!editSession) return;
  state.trees = editSession.committed.trees;
  state.inventory = editSession.committed.inventory;
  state.decorations = editSession.committed.decorations;
  state.decor = editSession.committed.decor;
  syncInventoryCount(state);
  editSession = null;
  placement = { mode: null, treeId: null, decorKind: null, inventoryId: null };
  hideTreePopover();
  save(); // re-persist the restored farm (unchanged values)
  collectEarned();
  renderFarm(false); renderDashboard();
  toast(t("editCancelledToast"));
}
function enterPlantMode(inventoryId) {
  if (state.inventory.length <= 0) return;
  if (placement.mode === "edit") return;
  const same = placement.mode === "plant" && placement.inventoryId === (inventoryId || null);
  placement = same
    ? { mode: null, treeId: null, decorKind: null, inventoryId: null }
    : { mode: "plant", treeId: null, decorKind: null, inventoryId: inventoryId || null };
  renderFarm(false); renderDashboard();
  if (placement.mode === "plant") $("farmScene").scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "center" });
}
function plantOne() { enterPlantMode(null); } // legacy entry (button + deep link)
window.__hfEditBuffer = () => editSession;
window.__hfPlacementMap = placementMap;
window.__hfDecorPlacementMap = decorPlacementMap;

function startStreak(headStartMs) {
  const now = Date.now(), elapsed = headStartMs || 0;
  const banked = Math.floor(elapsed / TREE_MS);
  state.onboarded = true;
  state.streakStart = now - elapsed;
  const taken = new Set([...state.trees.map((t) => t.id), ...state.inventory.map((i) => i.id)]);
  for (let i = 0; i < banked; i++) {
    const earnedAt = state.streakStart + (i + 1) * TREE_MS; // scheduled, deterministic
    state.inventory.push({ id: uniqueTreeId(earnedAt, taken), earnedAt, species: currentVariety() });
  }
  syncInventoryCount(state);
  state.nextTreeAt = state.streakStart + (banked + 1) * TREE_MS;
  dayRecord(today()).checkin = true;
  save(); renderAll(false);
  if (banked > 0) { leaves(); toast(t("bankedToast", { n: num(banked) })); }
}

function setback() {
  // Progression Engine rule: a setback resets ONLY the streak timer.
  // Earned trees (planted + inventory), balance and history are permanent.
  const before = totals();
  state.bestStreakMs = Math.max(state.bestStreakMs || 0, streakMs());
  state.setbacks += 1;
  state.streakStart = Date.now();
  state.nextTreeAt = state.streakStart + TREE_MS;
  dayRecord(today()).checkin = true;
  assertNoMint(before, "a setback");
  save(); renderAll(false);
  toast(t("setbackToast"));
}

/* ---------- reminders ---------- */
function notify(title, body) {
  if (!state.reminders || !("Notification" in window) || Notification.permission !== "granted") return;
  const opts = { body, icon: "icons/icon-192.png", badge: "icons/icon-192.png", tag: "healing-farm" };
  if (navigator.serviceWorker && navigator.serviceWorker.ready) {
    navigator.serviceWorker.ready.then((reg) => reg.showNotification(title, opts)).catch(() => {
      try { new Notification(title, opts); } catch (e) { /* ignore */ }
    });
  } else { try { new Notification(title, opts); } catch (e) { /* ignore */ } }
}
function maybeNotifyTreeReady() {
  if (state.unplanted > 0 && state.notifiedFor !== state.nextTreeAt) {
    state.notifiedFor = state.nextTreeAt; save();
    notify(t("notifyTreeTitle"), t("notifyTreeBody", { amount: moneyCents(TREE_VALUE_CENTS) }));
  }
}
function maybeDailyNote() {
  const t = new Date().toDateString();
  if (state.onboarded && state.lastDailyNote !== t) {
    state.lastDailyNote = t; save();
    notify(t("notifyDailyTitle"), t("notifyDailyBody", { time: fmtDuration(streakMs()) }));
  }
}
async function toggleReminders() {
  if (state.reminders) { state.reminders = false; save(); renderProfile(); toast(t("remindersOff")); return; }
  if (!("Notification" in window)) { toast(t("remindersUnsupported")); return; }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") { toast(t("remindersAllow")); return; }
  state.reminders = true; save(); renderProfile();
  toast(t("remindersOn"));
  notify(t("notifyTreeTitle"), t("remindersOnBody"));
}

/* ---------- rendering: farm ---------- */
function skyClass() {
  const h = new Date().getHours();
  if (h >= 5 && h < 8) return "sky-dawn";
  if (h >= 8 && h < 17) return "sky-day";
  if (h >= 17 && h < 20) return "sky-dusk";
  return "sky-night";
}
/* Compact tree popover (not a modal): type, stage, planted date,
   plus Move/Return actions while in Edit Mode. */
let popoverTreeId = null;
/* The popover lives OUTSIDE .farm-world (HUD layer), so it is placed
   from the tapped element's on-screen rect — correct at any pan/zoom. */
function positionPopoverNear(el) {
  const pop = $("treePopover"), scene = $("farmScene");
  if (!pop || !scene || !el || !el.getBoundingClientRect) return;
  const sr = scene.getBoundingClientRect(), er = el.getBoundingClientRect();
  if (!sr.width || !sr.height) return;
  const cx = er.left + er.width / 2 - sr.left;
  const half = Math.min((pop.offsetWidth || 192) / 2, sr.width / 2);
  pop.style.left = clampNum(cx, half, Math.max(half, sr.width - half)) + "px";
  const above = er.top - sr.top - 8;
  if (above > 110) { pop.style.top = above + "px"; pop.classList.remove("popover-below"); }
  else { pop.style.top = (er.bottom - sr.top + 8) + "px"; pop.classList.add("popover-below"); }
  pop.style.bottom = "auto";
}
function showTreePopover(tree, info) {
  const pop = $("treePopover");
  if (!pop) return;
  popoverTreeId = tree.id;
  $("treePopoverText").textContent = "🌳 " + info + " · " +
    new Date(tree.plantedAt).toLocaleDateString(lang, { dateStyle: "medium" });
  $("treePopoverActions").hidden = placement.mode !== "edit";
  pop.hidden = false;
  positionPopoverNear(document.querySelector('[data-tree-id="' + tree.id + '"]'));
}
function showDecorPopover(kind, el) {
  const pop = $("treePopover");
  if (!pop) return;
  popoverTreeId = null;
  $("treePopoverText").textContent = DECOR_ICON[kind] + " " + t("decorInspectText", {
    name: t("decor" + kind.charAt(0).toUpperCase() + kind.slice(1)) });
  $("treePopoverActions").hidden = true;
  pop.hidden = false;
  positionPopoverNear(el);
}
function hideTreePopover() {
  popoverTreeId = null;
  const pop = $("treePopover");
  if (pop) { pop.hidden = true; pop.classList.remove("popover-below"); }
  const card = $("treeInfo");
  if (card) card.hidden = true;
}
function renderFarm(justPlanted) {
  const scene = $("farmScene");
  const month = new Date().getMonth();
  const season = month >= 2 && month <= 4 ? " season-spring" : month >= 5 && month <= 7 ? " season-summer" : month >= 8 && month <= 10 ? " season-autumn" : " season-winter";
  scene.className = "farm-scene " + skyClass() + season;
  const n = state.trees.length, st = stage();
  // Stage is earned-based (stage()); "trees to next stage" must use the
  // same earned count, not the planted count.
  $("stageLabel").textContent = st.name + " · " + (st.next ? t("stageNext", { n: num(Math.max(0, st.next - earnedTrees())) }) : t("stageFull"));
  $("farmTitle").textContent = state.farmName ? state.farmName : t("yourFarm");
  $("treeCount").textContent = num(n);
  $("farmSub").textContent = state.unplanted > 0 ? t("farmSubReady", { n: num(state.unplanted) }) : t("farmSubDefault");
  $("greeting").textContent = t(state.focus === "recovery" ? "greetingRecovery" : state.focus === "growth" ? "greetingGrowth" : "greetingBoth");
  const night = skyClass() === "sky-night";
  const mins = new Date().getMinutes();
  // Ambient life, occasional and calm: birds visit part of each hour
  // once the farm is growing; butterflies drift on bright days.
  $("birds").hidden = !(!night && mins >= 20 && mins < 45);
  const bf = $("butterflies");
  if (bf) bf.hidden = !(!night && skyClass() !== "sky-dusk" && mins < 30);
  $("pond").hidden = !(earnedTrees() >= DECOR_UNLOCK.pond && state.decorations.placed.some((d) => d.kind === "pond"));
  const pondTap = $("pondTap"); if (pondTap) pondTap.hidden = $("pond").hidden;
  $("bench").hidden = true; // bench is a placed decoration now (renderDecorations)
  $("fireflies").hidden = !night;
  // Wildlife visitors (tap reactions wired in init). They step aside —
  // disabled and deprioritized — while planting/editing/placing decor,
  // so they can never steal a placement tap. Never a pet mechanic.
  const wildlifeBusy = placement.mode !== null;
  const wildlifeVis = {
    wildlifeRabbit: true,
    wildlifeBirds: !$("birds").hidden,
    wildlifeButterflies: !(bf && bf.hidden),
    wildlifeFox: mins < 40 || n >= 5,
  };
  Object.keys(wildlifeVis).forEach((id) => {
    const b = $(id); if (!b) return;
    b.hidden = !wildlifeVis[id];
    b.disabled = wildlifeBusy;
    b.classList.toggle("is-deprioritized", wildlifeBusy);
    if (wildlifeBusy) b.setAttribute("aria-hidden", "true"); else b.removeAttribute("aria-hidden");
  });

  // Progressive natural details: path, stones and grass appear as the
  // farm grows. Pure decoration — setbacks never remove them.
  $("farmPath").hidden = n < 3;
  const stones = $("stones");
  const stoneCount = Math.min(9, Math.floor(n / 3));
  if (stones.dataset.count !== String(stoneCount)) { stones.innerHTML = ""; stones.dataset.count = String(stoneCount);
  for (let i = 0; i < stoneCount; i++) {
    const st2 = document.createElement("i");
    st2.style.left = (6 + seeded(i + 900) * 88) + "%";
    st2.style.bottom = (3 + seeded(i + 1100) * 16) + "%";
    const sz = 7 + seeded(i + 1300) * 10;
    st2.style.width = sz + "px"; st2.style.height = Math.round(sz * 0.62) + "px";
    stones.appendChild(st2);
  } }
  const grass = $("grass");
  const grassCount = Math.min(26, 5 + n * 2);
  if (grass.dataset.count !== String(grassCount)) { grass.innerHTML = ""; grass.dataset.count = String(grassCount);
  for (let i = 0; i < grassCount; i++) {
    const g = document.createElement("span");
    g.className = "tall-grass";
    g.style.animationDelay = (seeded(i + 2100) * 3.5).toFixed(2) + "s";
    const h = 14 + Math.round(seeded(i + 1900) * 10);
    g.innerHTML = '<svg width="16" height="' + h + '" viewBox="0 0 18 22" aria-hidden="true"><path d="M9 21 Q5 11 2 6 M9 21 Q9 9 10 2 M9 21 Q13 12 16 7" fill="none" stroke="#5A834D" stroke-width="2" stroke-linecap="round"/></svg>';
    g.style.left = (seeded(i + 1500) * 94 + 2) + "%";
    g.style.bottom = (seeded(i + 1700) * 28) + "%";
    grass.appendChild(g);
  } }

  const field = $("treeField");
  field.innerHTML = "";
  field.setAttribute("aria-label", t("farmAria", { n: num(n), stage: st.name }));
  if (n === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-farm";
    empty.textContent = t("emptyFarm");
    field.appendChild(empty);
  }
  // Every planted tree appears (capacity is 168 spots). Only the most
  // recent 60 sway — older trees are still, so a full forest stays
  // smooth on a phone (transform animations + drop-shadows are capped).
  const animateFrom = Math.max(0, state.trees.length - 60);
  state.trees.forEach((tree, idx) => {
    const r3 = seeded(tree.plot + 193);
    const depth = Math.min(1, Math.max(0.05, 1 - tree.y / 78)); // front = low y
    const el = document.createElement("div");
    const emerging = justPlanted && Date.now() - tree.plantedAt < 2000;
    el.className = "farm-tree" + (emerging ? " sapling-emerge" : "") + (idx < animateFrom ? " tree-still" : "");
    el.setAttribute("data-tree-id", tree.id);
    el.style.left = tree.x + "%";
    el.style.bottom = tree.y + "%";
    el.style.zIndex = String(Math.round(depth * 100));
    // Distinct growth stages by age: sapling → young → developing → mature.
    const stageInfo = treeStage(tree.plantedAt);
    el.classList.add("tree-" + stageInfo.name);
    el.innerHTML = treeSVG(tree.plot, Math.round((30 + depth * 44 + r3 * 10) * stageInfo.scale), tree.species, stageInfo.name);
    // Gentle sway, staggered per tree (CSS respects reduced motion).
    const svg = el.querySelector("svg");
    if (svg && idx >= animateFrom) { svg.style.animationDelay = (seeded(tree.plot + 31) * 4).toFixed(2) + "s";
      if (stageInfo.name === "mature") svg.style.animationDuration = (6.5 + seeded(tree.plot + 77) * 3).toFixed(2) + "s"; }
    if (emerging) { const soil = document.createElement("i"); soil.className = "soil-puff"; el.appendChild(soil); setTimeout(() => soil.remove(), 1200); }
    el.title = t("treeTapHint");
    if (placement.mode !== "edit") {
      // Tap a tree to see its story: species, growth stage, age.
      el.classList.add("tree-tappable");
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      const stageKey = "treeStage" + stageInfo.name.charAt(0).toUpperCase() + stageInfo.name.slice(1);
      const ageDays = Math.floor((Date.now() - tree.plantedAt) / (24 * HOUR));
      const info = t("treeInfo", {
        species: t(tree.species === "pine" ? "varietyPine" : tree.species === "blossom" ? "varietyBlossom" : "varietyOak"),
        stage: t(stageKey),
        age: (ageDays < 1 ? t("treeAgeToday") : t("treeAgeDays", { n: num(ageDays) })) + " · " + new Date(tree.plantedAt).toLocaleDateString(lang),
      });
      el.setAttribute("aria-label", info);
      const showInfo = () => { el.classList.remove("tap-bounce"); void el.offsetWidth; el.classList.add("tap-bounce"); setTimeout(() => el.classList.remove("tap-bounce"), 700); showTreePopover(tree, info); buzz(15); };
      el.addEventListener("click", showInfo);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showInfo(); } });
    }
    if (placement.mode === "edit") {
      el.classList.add("move-selectable");
      if (placement.treeId === tree.id) el.classList.add("is-selected");
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-label", t("moveChooseTree"));
      const pick = () => {
        placement.treeId = placement.treeId === tree.id ? null : tree.id;
        placement.decorKind = null;
        const stageKey2 = "treeStage" + stageInfo.name.charAt(0).toUpperCase() + stageInfo.name.slice(1);
        const ageDays2 = Math.floor((Date.now() - tree.plantedAt) / (24 * HOUR));
        showTreePopover(tree, t("treeInfo", {
          species: t(tree.species === "pine" ? "varietyPine" : tree.species === "blossom" ? "varietyBlossom" : "varietyOak"),
          stage: t(stageKey2),
          age: (ageDays2 < 1 ? t("treeAgeToday") : t("treeAgeDays", { n: num(ageDays2) })) + " · " + new Date(tree.plantedAt).toLocaleDateString(lang),
        }));
        renderFarm(false); renderDashboard();
      };
      el.addEventListener("click", pick);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
    }
    field.appendChild(el);
  });
  renderSpots();
  renderDecorations();

  const flowers = $("flowers");
  flowers.innerHTML = "";
  flowers.hidden = true; // flowers are a placed decoration now
  if (false) {
    const count = Math.min(26, 6 + n);
    for (let i = 0; i < count; i++) {
      const f = document.createElement("span");
      f.textContent = ["🌼", "🌸", "🌷", "✿"][i % 4];
      f.style.left = (seeded(i + 500) * 96) + "%";
      f.style.bottom = (seeded(i + 700) * 30) + "px";
      flowers.appendChild(f);
    }
  }
}

/* Inventory UI: tap a waiting tree -> empty plots highlight -> tap a
   plot to plant (persists immediately). Tap an unlocked decoration
   -> decoration slots highlight -> tap to place. Locked decorations
   show their unlock threshold; nothing is ever bought. */
let inventoryShown = 24; // paginated: a 167-tree inventory stays usable
function renderInventoryItems() {
  const wrap = $("inventoryItems");
  if (!wrap) return;
  wrap.innerHTML = "";
  if (state.inventory.length <= 24) inventoryShown = 24;
  state.inventory.slice(0, inventoryShown).forEach((item) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "inventory-item" + (placement.inventoryId === item.id && placement.mode === "plant" ? " is-chosen" : "");
    b.textContent = "🌱 " + t(validSpecies(item.species) === "pine" ? "varietyPine" : validSpecies(item.species) === "blossom" ? "varietyBlossom" : "varietyOak");
    b.setAttribute("aria-pressed", String(placement.inventoryId === item.id && placement.mode === "plant"));
    b.addEventListener("click", () => enterPlantMode(item.id));
    wrap.appendChild(b);
  });
  if (state.inventory.length > inventoryShown) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "inventory-item inventory-more";
    more.textContent = t("inventoryShowMore", { n: num(Math.min(24, state.inventory.length - inventoryShown)) });
    more.addEventListener("click", () => { inventoryShown += 24; renderInventoryItems(); });
    wrap.appendChild(more);
  }
  DECOR_KINDS.forEach((kind) => {
    const placed = state.decorations.placed.some((d) => d.kind === kind);
    if (placed) return;
    const b = document.createElement("button");
    b.type = "button";
    const unlocked = decorUnlocked(kind);
    b.className = "inventory-item decor-item" + (placement.decorKind === kind && placement.mode === "decor" ? " is-chosen" : "");
    b.disabled = !unlocked;
    b.textContent = DECOR_ICON[kind] + " " + t("decor" + kind.charAt(0).toUpperCase() + kind.slice(1)) +
      (unlocked ? "" : " · " + t("unlockAt", { n: num(DECOR_UNLOCK[kind]) }));
    b.setAttribute("aria-pressed", String(placement.decorKind === kind && placement.mode === "decor"));
    b.addEventListener("click", () => {
      if (placement.mode === "edit") return;
      const same = placement.mode === "decor" && placement.decorKind === kind;
      placement = same
        ? { mode: null, treeId: null, decorKind: null, inventoryId: null }
        : { mode: "decor", treeId: null, decorKind: kind, inventoryId: null };
      renderFarm(false); renderDashboard();
      if (placement.mode === "decor") $("farmScene").scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "center" });
    });
    wrap.appendChild(b);
  });
}
function renderDashboard() {
  $("streakText").textContent = fmtDuration(streakMs());
  $("bestText").textContent = bestMs() > 0 ? fmtDuration(bestMs()) : "—";
  $("balanceText").textContent = moneyCents(balanceCents());
  const btn = $("plantBtn");
  btn.textContent = placement.mode === "plant" ? t("plantCancel") : t("plantBtn");
  $("inventoryCount").textContent = state.unplanted > 0
    ? t("inventoryCount", { n: num(state.unplanted) }) : t("inventoryEmpty");
  const seeds = $("inventorySeeds");
  if (seeds) {
    // One little seedling per waiting tree (capped), so the inventory
    // is visible at a glance. Balance already counts these trees.
    const shown = Math.min(state.unplanted, 12);
    seeds.textContent = "🌱".repeat(shown) + (state.unplanted > shown ? " +" + num(state.unplanted - shown) : "");
    seeds.hidden = state.unplanted <= 0;
    seeds.setAttribute("aria-label", t("inventorySeedsAria", { n: num(state.unplanted) }));
    seeds.removeAttribute("aria-hidden");
    seeds.setAttribute("role", "img");
  }
  renderInventoryItems();
  const hint = $("placementHint");
  const hintText = placement.mode === "plant" ? t("plantChooseSpot")
    : placement.mode === "decor" ? t("decorChooseSpot")
    : placement.mode === "edit" ? t(placement.treeId ? "moveChooseSpot"
        : placement.decorKind ? "decorChooseSpot" : "editHint") : "";
  hint.hidden = !hintText; hint.textContent = hintText;
  $("moveBtn").disabled = state.trees.length === 0 && state.decorations.placed.length === 0;
  $("moveBtn").textContent = placement.mode === "edit" ? t("editModeOn") : t("editMode");
  const cancelBtn = $("placementCancelBtn");
  cancelBtn.hidden = placement.mode === null || placement.mode === "edit";
  cancelBtn.textContent = t("plantCancel");
  const editBar = $("editBar");
  if (editBar) {
    editBar.hidden = placement.mode !== "edit";
    $("editReturnBtn").disabled = !placement.treeId && !placement.decorKind;
    const mv = $("editMoveBtn"); if (mv) mv.disabled = !placement.treeId && !placement.decorKind;
  }
  if (!state.onboarded) {
    btn.disabled = true; btn.classList.remove("ready");
    $("plantNote").textContent = t("plantNoteBegin");
    $("countdownText").textContent = "—";
  } else if (state.unplanted > 0) {
    btn.disabled = false; btn.classList.add("ready");
    $("plantNote").textContent = t("plantNoteReady", { n: num(state.unplanted) });
    $("countdownText").textContent = t("ready");
    $("progressFill").style.width = "100%";
    $("progressWrap").setAttribute("aria-valuenow", "100");
  } else {
    btn.disabled = true; btn.classList.remove("ready");
    const remain = state.nextTreeAt ? state.nextTreeAt - Date.now() : TREE_MS;
    $("countdownText").textContent = fmtCountdown(remain);
    $("plantNote").textContent = t("plantNoteNext", { time: fmtCountdown(remain) });
    const pct = Math.min(100, Math.max(0, (1 - remain / TREE_MS) * 100));
    $("progressFill").style.width = pct + "%";
    $("progressWrap").setAttribute("aria-valuenow", String(Math.round(pct)));
  }
  renderHud();
}

/* ---------- Main Meadow HUD shell ----------
   Visual overlay only: every button delegates to the existing
   planting / move / inventory / profile actions above. */
function renderHud() {
  const streak = $("hudStreak");
  if (streak) streak.textContent = t("hudStreak", { time: fmtDuration(streakMs()) });
  const plant = $("hudPlantBtn");
  if (plant) {
    plant.disabled = !state.onboarded || state.unplanted <= 0;
    plant.setAttribute("aria-pressed", String(placement.mode === "plant"));
  }
  const edit = $("hudEditBtn");
  if (edit) {
    edit.disabled = state.trees.length === 0 && state.decorations.placed.length === 0;
    edit.setAttribute("aria-pressed", String(placement.mode === "edit"));
  }
  const badge = $("hudInventoryBadge");
  if (badge) { badge.hidden = state.unplanted <= 0; badge.textContent = num(state.unplanted); }
}

/* Timer tick isolation: the 1s interval updates ONLY countdown /
   progress / streak text. It never re-renders the SVG farm, trees,
   or inventory — full renders happen on real state changes only. */
function tickCountdown() {
  const setText = (id, val) => { const el = $(id); if (el && el.textContent !== val) el.textContent = val; };
  setText("streakText", fmtDuration(streakMs()));
  const hud = $("hudStreak");
  if (hud) { const v = t("hudStreak", { time: fmtDuration(streakMs()) }); if (hud.textContent !== v) hud.textContent = v; }
  if (!state.onboarded || state.unplanted > 0) return;
  const remain = state.nextTreeAt ? state.nextTreeAt - Date.now() : TREE_MS;
  setText("countdownText", fmtCountdown(remain));
  setText("plantNote", t("plantNoteNext", { time: fmtCountdown(remain) }));
  const pct = Math.min(100, Math.max(0, (1 - remain / TREE_MS) * 100));
  const fill = $("progressFill");
  if (fill) fill.style.width = pct + "%";
  const wrap = $("progressWrap");
  if (wrap) wrap.setAttribute("aria-valuenow", String(Math.round(pct)));
}

/* ---------- daily check-in ----------
   One honest moment per day: mood + energy. Stored per-day, shown on the
   calendar (check-in dot) and in Progress consistency. It NEVER touches
   the tree timer, streak, or balance. */
let checkinDraft = { mood: null, note: null };
function checkinStreakDays() {
  let streak = 0;
  const d = new Date();
  if (!state.checkins[dateKey(d)]) d.setDate(d.getDate() - 1); // today pending doesn't break it
  while (state.checkins[dateKey(d)]) { streak += 1; d.setDate(d.getDate() - 1); }
  return streak;
}
function renderCheckin() {
  const rec = state.checkins[today()];
  if (rec && checkinDraft.mood === null && checkinDraft.note === null) {
    checkinDraft = { mood: rec.mood, note: rec.note || "" };
  }
  document.querySelectorAll("#moodRow .chip").forEach((c) => {
    const on = c.getAttribute("data-mood") === checkinDraft.mood;
    c.classList.toggle("is-chosen", on); c.setAttribute("aria-pressed", String(on));
  });
  const noteEl = $("checkinNote");
  if (document.activeElement !== noteEl) noteEl.value = checkinDraft.note || (rec && rec.note) || "";
  $("checkinText").textContent = rec ? t("checkinDone") : t("checkinText");
  $("checkinBtn").textContent = rec ? t("checkinUpdate") : t("checkinBtn");
  const streak = checkinStreakDays();
  const badge = $("checkinStreakBadge");
  badge.hidden = streak === 0;
  badge.textContent = "💚 " + t("checkinStreakDays", { n: num(streak) });
}
function saveCheckin() {
  const prev = state.checkins[today()] || {};
  state.checkins[today()] = { mood: checkinDraft.mood,
    note: ($("checkinNote").value || "").trim().slice(0, 140),
    energy: prev.energy, ts: Date.now() }; // energy preserved from older records
  dayRecord(today()).checkin = true;
  save(); renderCheckin(); renderProgress();
  chime([659.25, 783.99]); buzz(20); leaves();
  toast(t("checkinSaved"));
}

/* ---------- Today's Growth ---------- */
function growthToday() {
  const k = today();
  if (!state.growth[k]) state.growth[k] = { done: [], reflection: { feeling: "", went: "", improve: "" } };
  return state.growth[k];
}
function renderGrowth() {
  const g = growthToday();
  const list = $("activityList");
  list.innerHTML = "";
  const order = ACTIVITY_ORDER[state.focus] || ACTIVITY_ORDER.both;
  const sorted = ACTIVITIES.slice().sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  sorted.forEach((a) => {
    const li = document.createElement("li");
    if (g.done.includes(a.id)) li.className = "done";
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox"; box.checked = g.done.includes(a.id);
    box.addEventListener("change", () => {
      const rec = growthToday();
      if (box.checked && !rec.done.includes(a.id)) rec.done.push(a.id);
      if (!box.checked) rec.done = rec.done.filter((x) => x !== a.id);
      dayRecord(today()).activities = rec.done.length;
      dayRecord(today()).checkin = true;
      save(); renderGrowth();
      if (box.checked) { chime([783.99]); buzz(15); }
    });
    const span = document.createElement("span"); span.textContent = t(a.key);
    label.appendChild(box); label.appendChild(span); li.appendChild(label); list.appendChild(li);
  });
  $("growthCount").textContent = t("growthCount", { done: num(g.done.length), total: num(ACTIVITIES.length) });
  if (document.activeElement !== $("goalInput")) $("goalInput").value = state.personalGoal || "";
  if (document.activeElement !== $("intentionInput")) $("intentionInput").value = state.intentions[today()] || "";
  if (document.activeElement !== $("reflectFeeling")) $("reflectFeeling").value = g.reflection.feeling || "";
  if (document.activeElement !== $("reflectWent")) $("reflectWent").value = g.reflection.went || "";
  if (document.activeElement !== $("reflectImprove")) $("reflectImprove").value = g.reflection.improve || "";
}

/* ---------- progress ---------- */
/* Each milestone also carries current/target numbers so Progress can
   show "next milestone" progress, not just locked/unlocked. */
const MILESTONES = [
  { badge: "🌱", titleKey: "msFirstTree", descKey: "msFirstTreeD", test: () => earnedTrees() >= 1 , current: () => earnedTrees(), target: 1 },
  { badge: "🌿", titleKey: "msGrowing", descKey: "msGrowingD", test: () => earnedTrees() >= 5 , current: () => earnedTrees(), target: 5 },
  { badge: "🌳", titleKey: "msTen", descKey: "msTenD", test: () => earnedTrees() >= 10 , current: () => earnedTrees(), target: 10 },
  { badge: "🌸", titleKey: "msFlourishing", descKey: "msFlourishingD", test: () => earnedTrees() >= 25 , current: () => earnedTrees(), target: 25 },
  { badge: "🌲", titleKey: "msFifty", descKey: "msFiftyD", test: () => earnedTrees() >= 50 , current: () => earnedTrees(), target: 50 },
  { badge: "🏞️", titleKey: "msForest", descKey: "msForestD", test: () => earnedTrees() >= 75 , current: () => earnedTrees(), target: 75 },
  { badge: "☀️", titleKey: "msDay", descKey: "msDayD", test: () => bestMs() >= 24 * HOUR , current: () => Math.floor(bestMs()/HOUR), target: 24 },
  { badge: "🌙", titleKey: "msThreeDays", descKey: "msThreeDaysD", test: () => bestMs() >= 72 * HOUR , current: () => Math.floor(bestMs()/HOUR), target: 72 },
  { badge: "⭐", titleKey: "msWeek", descKey: "msWeekD", test: () => bestMs() >= 168 * HOUR , current: () => Math.floor(bestMs()/HOUR), target: 168 },
  { badge: "🏆", titleKey: "msThirty", descKey: "msThirtyD", test: () => bestMs() >= 720 * HOUR , current: () => Math.floor(bestMs()/HOUR), target: 720 },
  { badge: "💚", titleKey: "msDollar", descKey: "msDollarD", test: () => balanceCents() >= 100 , current: () => balanceCents(), target: 100 },
  { badge: "🎉", titleKey: "msThreshold", descKey: "msThresholdD", test: () => balanceCents() >= THRESHOLD_CENTS , current: () => balanceCents(), target: THRESHOLD_CENTS },
];
function renderProgress() {
  $("pTrees").textContent = num(earnedTrees());
  $("pStage").textContent = t("stageSuffix", { stage: stage().name });
  $("pStreak").textContent = fmtDuration(streakMs());
  $("pBest").textContent = t("bestStreak") + ": " + (bestMs() > 0 ? fmtDuration(bestMs()) : "—");
  $("pBalance").textContent = moneyCents(balanceCents());
  $("pThresholdOf").textContent = t("ofThreshold", { amount: moneyCents(THRESHOLD_CENTS) });
  $("pSetbacks").textContent = num(state.setbacks);
  $("thresholdTitle").textContent = t("thresholdTitle", { amount: moneyCents(THRESHOLD_CENTS) });
  // Weekly summary: last 7 days from history
  let weekTrees = 0, weekDays = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const rec = state.history[dateKey(d)];
    if (rec) { weekTrees += rec.planted || 0; if (rec.checkin || rec.planted > 0 || rec.activities > 0) weekDays += 1; }
  }
  $("weekTrees").textContent = num(weekTrees);
  $("weekDays").textContent = num(weekDays);
  // Habit consistency: days with at least one Daily Growth activity done.
  const habitDays = (span) => {
    let days = 0;
    for (let i = 0; i < span; i++) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const k = dateKey(d);
      const g = state.growth[k], h = state.history[k];
      if ((g && g.done && g.done.length > 0) || (h && h.activities > 0)) days += 1;
    }
    return days;
  };
  $("consistency7").textContent = num(habitDays(7)) + "/" + num(7);
  $("consistency30").textContent = num(habitDays(30)) + "/" + num(30);
  $("checkinStreak").textContent = num(checkinStreakDays());
  // Next milestone: the incomplete one closest to completion.
  const pending = MILESTONES.filter((ms) => !ms.test())
    .sort((a, b) => (b.current() / b.target) - (a.current() / a.target))[0];
  if (pending) {
    const pctMs = Math.min(99, Math.floor((pending.current() / pending.target) * 100)); // never a rounded-up 100%
    $("nextMilestoneText").textContent = t("nextMilestoneText", {
      title: t(pending.titleKey), current: num(pending.current()), target: num(pending.target) });
    $("nextMilestonePct").textContent = num(pctMs) + "%";
    $("nextMilestoneFill").style.width = pctMs + "%";
    $("nextMilestoneWrap").setAttribute("aria-valuenow", String(pctMs));
  } else {
    $("nextMilestoneText").textContent = t("milestoneAllDone");
    $("nextMilestonePct").textContent = num(100) + "%";
    $("nextMilestoneFill").style.width = "100%";
    $("nextMilestoneWrap").setAttribute("aria-valuenow", "100");
  }
  const pct = thresholdPct(); // integer %, capped at 99 until reached
  $("thresholdPct").textContent = num(pct) + "%";
  $("thresholdFill").style.width = pct + "%";
  $("thresholdWrap").setAttribute("aria-valuenow", String(pct));

  // Calendar
  const y = calendarCursor.getFullYear(), m = calendarCursor.getMonth();
  $("monthLabel").textContent = calendarCursor.toLocaleDateString(lang, { month: "long", year: "numeric" });
  const cal = $("calendar"); cal.innerHTML = "";
  const weekdayFmt = new Intl.DateTimeFormat(lang, { weekday: "narrow" });
  [0,1,2,3,4,5,6].map((dow) => weekdayFmt.format(new Date(2026, 11, 20 + dow))).forEach((d) => {
    const h = document.createElement("div"); h.className = "cal-head"; h.textContent = d; cal.appendChild(h);
  });
  const firstDow = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  for (let i = 0; i < firstDow; i++) cal.appendChild(document.createElement("div"));
  let anyActivity = false;
  for (let d = 1; d <= days; d++) {
    const key = dateKey(new Date(y, m, d));
    const rec = state.history[key];
    const cell = document.createElement("div");
    cell.className = "cal-day";
    if (key === today()) cell.classList.add("today");
    if (rec && rec.planted > 0) { cell.classList.add("has-tree"); anyActivity = true; }
    if (rec && (rec.checkin || rec.activities > 0)) anyActivity = true;
    cell.textContent = num(d);
    cell.setAttribute("role", "gridcell");
    cell.setAttribute("aria-label", new Date(y, m, d).toLocaleDateString(lang) + (rec && rec.planted ? ", " + t("calAriaPlanted", { n: num(rec.planted) }) : "") + (rec && rec.checkin ? ", " + t("calAriaCheckin") : ""));
    if (rec && (rec.planted > 0 || rec.checkin)) {
      const marks = document.createElement("span"); marks.className = "marks";
      if (rec.planted > 0) { const dot = document.createElement("i"); dot.className = "dot dot-tree"; marks.appendChild(dot); }
      if (rec.checkin) { const dot = document.createElement("i"); dot.className = "dot dot-check"; marks.appendChild(dot); }
      cell.appendChild(marks);
    }
    cal.appendChild(cell);
  }
  $("calendarEmpty").hidden = anyActivity;

  const list = $("milestoneList"); list.innerHTML = "";
  const ordered = MILESTONES.slice();
  if (state.focus === "recovery") ordered.sort((a, b) => (a.titleKey.startsWith("msDay")||a.titleKey.startsWith("msThree")||a.titleKey.startsWith("msWeek")||a.titleKey.startsWith("msThirty") ? 0 : 1) - (b.titleKey.startsWith("msDay")||b.titleKey.startsWith("msThree")||b.titleKey.startsWith("msWeek")||b.titleKey.startsWith("msThirty") ? 0 : 1));
  ordered.forEach((ms) => {
    const li = document.createElement("li");
    if (ms.test()) li.className = "unlocked";
    const badge = document.createElement("span"); badge.className = "badge"; badge.textContent = ms.badge;
    const text = document.createElement("div");
    const strong = document.createElement("strong"); strong.textContent = t(ms.titleKey) + (ms.test() ? " ✓" : "");
    const small = document.createElement("small"); small.textContent = t(ms.descKey);
    text.appendChild(strong); text.appendChild(small);
    li.appendChild(badge); li.appendChild(text); list.appendChild(li);
  });
}

/* ---------- support: breathing, distraction, journal ---------- */
function stopBreathing() {
  breathTimers.forEach(clearTimeout); breathTimers = [];
  $("breathCircle").className = "breath-circle";
}
function startBreathing() {
  stopBreathing();
  const circle = $("breathCircle"), text = $("breathText");
  let cycle = 0;
  const step = () => {
    if (cycle >= 4) {
      text.textContent = t("breathDone");
      circle.className = "breath-circle";
      chime([659.25, 523.25]); buzz(30);
      return;
    }
    cycle += 1;
    text.textContent = t("breathIn", { n: num(cycle) });
    circle.className = "breath-circle in";
    breathTimers.push(setTimeout(() => {
      text.textContent = t("breathHold");
      breathTimers.push(setTimeout(() => {
        text.textContent = t("breathOut");
        circle.className = "breath-circle out";
        breathTimers.push(setTimeout(step, 4200));
      }, 2000));
    }, 4200));
  };
  step();
}
function renderDistract() {
  const list = $("distractList"); list.innerHTML = "";
  DISTRACTIONS.forEach((d) => {
    const li = document.createElement("li");
    const label = document.createElement("label");
    const box = document.createElement("input"); box.type = "checkbox";
    box.addEventListener("change", () => { li.className = box.checked ? "done" : ""; if (box.checked) buzz(15); });
    const span = document.createElement("span"); span.textContent = t(d.key);
    label.appendChild(box); label.appendChild(span); li.appendChild(label); list.appendChild(li);
  });
  updateDistractTimer();
}
function updateDistractTimer() {
  const m = Math.floor(distract.remain / 60), s = distract.remain % 60;
  $("distractTimer").textContent = m + ":" + String(s).padStart(2, "0");
}
function toggleDistract() {
  if (distract.timer) {
    clearInterval(distract.timer); distract.timer = null;
    $("distractStart").textContent = t("distractResume");
    return;
  }
  $("distractStart").textContent = t("distractPause");
  $("distractMsg").textContent = t("distractMsgStart");
  distract.timer = setInterval(() => {
    distract.remain -= 1;
    if (distract.remain <= 0) {
      distract.remain = 0;
      clearInterval(distract.timer); distract.timer = null;
      $("distractStart").textContent = t("distractStart");
      $("distractMsg").textContent = t("distractMsgDone");
      chime([659.25, 783.99]); buzz([40, 60, 40]);
    }
    updateDistractTimer();
  }, 1000);
}
function renderJournal() {
  const list = $("journalList"); list.innerHTML = "";
  const entries = state.journal.slice().reverse();
  $("journalEmpty").hidden = entries.length > 0;
  entries.forEach((e) => {
    const li = document.createElement("li");
    if (e.milestone) li.className = "milestone-entry";
    const time = document.createElement("time");
    time.dateTime = new Date(e.ts).toISOString();
    time.textContent = new Date(e.ts).toLocaleString(lang, { dateStyle: "medium", timeStyle: "short" });
    const p = document.createElement("p"); p.textContent = e.text;
    const del = document.createElement("button");
    del.type = "button"; del.className = "journal-delete"; del.textContent = t("journalDelete");
    del.addEventListener("click", () => {
      state.journal = state.journal.filter((x) => x.id !== e.id);
      save(); renderJournal(); toast(t("journalDeleted"));
    });
    li.appendChild(time); li.appendChild(p); li.appendChild(del); list.appendChild(li);
  });
}

/* ---------- SOS anchor: personal goal + own reminder ----------
   In a hard moment, the user's own words and goal are shown first. */
function renderSosAnchor() {
  const goal = (state.personalGoal || "").trim();
  $("sosGoalText").textContent = goal ? "🎯 " + goal : t("sosGoalEmpty");
  $("sosGoalBtn").hidden = !!goal;
  const reminder = (state.sosReminder || "").trim();
  $("sosReminderText").textContent = reminder ? "💚 " + reminder : t("sosReminderEmpty");
  if (document.activeElement !== $("reminderInput")) $("reminderInput").value = reminder;
}

/* ---------- profile ---------- */
function renderProfile() {
  $("profileBalance").textContent = moneyCents(balanceCents());
  $("balanceNote").textContent = t("balanceNote", { amount: moneyCents(TREE_VALUE_CENTS), threshold: moneyCents(THRESHOLD_CENTS) });
  ensureLangOptions();
  $("focusSelect").value = state.focus || "both";
  const n = earnedTrees(); // variety unlocks by EARNED trees, like currentVariety()
  const varietySel = $("varietySelect");
  Array.from(varietySel.options).forEach((o) => { o.disabled = n < VARIETY_UNLOCK[o.value]; });
  varietySel.value = n >= VARIETY_UNLOCK[state.treeVariety] ? state.treeVariety : "oak";
  const nextVariety = ["pine","blossom"].find((v) => n < VARIETY_UNLOCK[v]);
  $("varietyHint").textContent = nextVariety ? t("unlockAt", { n: num(VARIETY_UNLOCK[nextVariety]) }) + " · " + t(nextVariety === "pine" ? "varietyPine" : "varietyBlossom") : "";
  document.querySelectorAll(".decor-toggle").forEach((btn) => {
    const kind = btn.getAttribute("data-decor");
    const unlocked = earnedTrees() >= DECOR_UNLOCK[kind];
    btn.disabled = !unlocked;
    const on = DECOR_KINDS.includes(kind)
      ? state.decorations.placed.some((d) => d.kind === kind)
      : state.decor[kind];
    btn.setAttribute("aria-checked", String(unlocked && on));
    const hint = document.querySelector('[data-decor-hint="' + kind + '"]');
    if (hint) hint.textContent = unlocked ? "" : t("unlockAt", { n: num(DECOR_UNLOCK[kind]) });
  });
  $("plusInterestBtn").textContent = state.plusInterest ? t("plusInterested") : t("plusInterest");
  $("plusInterestBtn").disabled = !!state.plusInterest;
  $("soundToggle").setAttribute("aria-checked", String(!state.muted));
  const amb = $("ambientToggle"); if (amb) amb.setAttribute("aria-checked", String(!!state.ambientSound));
  $("remindToggle").setAttribute("aria-checked", String(state.reminders));
  const muteBtn = $("muteBtn");
  muteBtn.textContent = state.muted ? "🔇" : "♪";
  muteBtn.setAttribute("aria-pressed", String(state.muted));
  if (document.activeElement !== $("farmNameInput")) $("farmNameInput").value = state.farmName || "";
}

function renderAll(justPlanted) {
  renderFarm(justPlanted); renderDashboard(); renderCheckin(); renderGrowth(); renderSosAnchor();
  renderProgress(); renderJournal(); renderProfile();
  if (window.renderCommunity) window.renderCommunity();
  // Support ordering by focus: recovery -> SOS first; growth -> journal first.
  const stack = $("supportStack");
  if (stack) {
    const order = ["sos","distract","setback"];
    order.forEach((kind) => {
      const el = stack.querySelector('[data-support="' + kind + '"]');
      if (el) stack.appendChild(el);
    });
  }
  $("focusPanel").hidden = !(state.onboarded && !state.focus && !state.focusAsked);
  $("breathText").textContent = $("breathText").textContent || t("breathReady");
}

function setFocus(focus) {
  state.focus = focus; state.focusAsked = true; save(); renderAll(false);
}
function setLanguage(code, manual) {
  if (!SUPPORTED.includes(code)) code = "en";
  lang = code;
  if (manual) { state.lang = code; save(); }
  applyI18n(); renderAll(false); renderDistract(); renderGames();
  if (!$("installBtn").hidden) $("installBtn").textContent = t("installBtn");
}
const JOURNAL_MILESTONES = [
  { id: "first", key: "jmFirst", test: () => earnedTrees() >= 1 },
  { id: "t10", key: "jm10", test: () => earnedTrees() >= 10 },
  { id: "t25", key: "jm25", test: () => earnedTrees() >= 25 },
  { id: "t50", key: "jm50", test: () => earnedTrees() >= 50 },
  { id: "t100", key: "jm100", test: () => earnedTrees() >= 100 },
  { id: "week", key: "jmWeek", test: () => bestMs() >= 168 * HOUR },
];
function maybeJournalMilestones() {
  let added = false;
  JOURNAL_MILESTONES.forEach((m) => {
    if (m.test() && !state.journalMilestones.includes(m.id)) {
      state.journalMilestones.push(m.id);
      state.journal.push({ id: "ms-" + m.id + "-" + Date.now(), ts: Date.now(), text: t(m.key), milestone: m.id });
      added = true;
    }
  });
  if (added) { save(); renderJournal(); }
}
async function shareFarm() {
  const text = t("shareMsg", { n: num(earnedTrees()), stage: stage().name });
  try {
    if (navigator.share) { await navigator.share({ title: "Healing Farm", text, url: "https://healingfarm.pages.dev" }); return; }
    throw new Error("no share");
  } catch (e) {
    if (e && e.name === "AbortError") return;
    try { await navigator.clipboard.writeText(text); toast(t("shareCopied")); }
    catch (err) { toast(text); }
  }
}


/* ---------- Play: Memory Garden + Puzzle Meadow ----------
   Optional calm mini-games. They never affect trees, timer, or balance. */
const MEMORY_FACES = ["🌸","🌻","🍎","🌿","🍓","🌳","🦋","🍄"];
let memory = { diff: "medium", cards: [], open: [], matched: 0, moves: 0, startedAt: null, timer: null, seconds: 0, lock: false };
function memoryPairs() { return memory.diff === "easy" ? 4 : memory.diff === "hard" ? 8 : 6; }
function startMemory() {
  clearInterval(memory.timer);
  const faces = MEMORY_FACES.slice(0, memoryPairs());
  const deck = faces.concat(faces).map((face, i) => ({ face, id: i, up: false, done: false }));
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  memory = { ...memory, cards: deck, open: [], matched: 0, moves: 0, startedAt: null, seconds: 0, lock: false, timer: null };
  $("memoryMsg").textContent = "";
  renderMemory();
}
function renderMemory() {
  const grid = $("memoryGrid");
  grid.className = "memory-grid cols-" + (memoryPairs() <= 4 ? 4 : 4);
  grid.innerHTML = "";
  memory.cards.forEach((card, idx) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "memory-card" + (card.up || card.done ? " is-up" : "") + (card.done ? " is-done" : "");
    b.textContent = card.up || card.done ? card.face : "🌱";
    b.setAttribute("aria-label", card.up || card.done ? card.face : t("memoryCardAria"));
    b.disabled = card.done;
    b.addEventListener("click", () => flipMemory(idx));
    grid.appendChild(b);
  });
  $("memoryStats").textContent = t("gameMoves", { n: num(memory.moves) }) + " · " + t("gameTime", { n: num(memory.seconds) });
  document.querySelectorAll("[data-memory-diff]").forEach((c) =>
    c.classList.toggle("is-chosen", c.getAttribute("data-memory-diff") === memory.diff));
}
function flipMemory(idx) {
  const card = memory.cards[idx];
  if (memory.lock || card.up || card.done) return;
  if (!memory.startedAt) {
    memory.startedAt = Date.now();
    memory.timer = setInterval(() => { memory.seconds += 1; renderMemory(); }, 1000);
  }
  card.up = true;
  memory.open.push(idx);
  buzz(10);
  if (memory.open.length === 2) {
    memory.moves += 1;
    const [a, b] = memory.open.map((i) => memory.cards[i]);
    if (a.face === b.face) {
      a.done = b.done = true; memory.matched += 1; memory.open = [];
      chime([783.99, 1046.5]); buzz(20);
      if (memory.matched === memoryPairs()) {
        clearInterval(memory.timer);
        $("memoryMsg").textContent = t("memoryWin", { moves: num(memory.moves) });
        chime([523.25, 659.25, 783.99]); leaves();
      }
    } else {
      memory.lock = true;
      setTimeout(() => { a.up = b.up = false; memory.open = []; memory.lock = false; renderMemory(); }, REDUCED ? 350 : 750);
    }
  }
  renderMemory();
}

const PUZZLE_FACES = ["☀️","🌳","🏡","🌻","🦋","🌸","🍎","🌿","💧","🐝","🌷","🦊","🍄","🌼","🪨","🌱"];
let puzzle = { diff: "easy", tiles: [], selected: null, moves: 0, solved: false };
function puzzleSize() { return puzzle.diff === "hard" ? 4 : 3; }
function startPuzzle() {
  const n = puzzleSize() * puzzleSize();
  let tiles;
  do {
    tiles = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [tiles[i], tiles[j]] = [tiles[j], tiles[i]]; }
  } while (tiles.every((v, i) => v === i));
  puzzle = { ...puzzle, tiles, selected: null, moves: 0, solved: false };
  $("puzzleMsg").textContent = "";
  renderPuzzle();
}
function renderPuzzle() {
  const size = puzzleSize();
  const grid = $("puzzleGrid");
  grid.className = "puzzle-grid" + (puzzle.solved ? " is-solved" : "");
  grid.style.gridTemplateColumns = "repeat(" + size + ", 1fr)";
  grid.innerHTML = "";
  puzzle.tiles.forEach((tile, idx) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "puzzle-tile" + (puzzle.selected === idx ? " is-selected" : "") + (tile === idx ? " is-home" : "");
    // Each tile is a slice of one meadow scene: background position by
    // its home cell, so the picture assembles as tiles come home.
    const hx = tile % size, hy = Math.floor(tile / size);
    b.style.backgroundPosition = (size === 1 ? 0 : (hx / (size - 1)) * 100) + "% " + (size === 1 ? 0 : (hy / (size - 1)) * 100) + "%";
    b.style.backgroundSize = (size * 100) + "% " + (size * 100) + "%";
    b.textContent = PUZZLE_FACES[tile % PUZZLE_FACES.length];
    b.setAttribute("aria-label", t("puzzleTileAria"));
    b.setAttribute("aria-pressed", String(puzzle.selected === idx));
    b.addEventListener("click", () => tapPuzzle(idx));
    grid.appendChild(b);
  });
  $("puzzleStats").textContent = t("gameMoves", { n: num(puzzle.moves) });
  document.querySelectorAll("[data-puzzle-diff]").forEach((c) =>
    c.classList.toggle("is-chosen", c.getAttribute("data-puzzle-diff") === puzzle.diff));
}
function tapPuzzle(idx) {
  if (puzzle.solved) return;
  if (puzzle.selected === null) { puzzle.selected = idx; buzz(10); renderPuzzle(); return; }
  if (puzzle.selected === idx) { puzzle.selected = null; renderPuzzle(); return; }
  const a = puzzle.selected;
  [puzzle.tiles[a], puzzle.tiles[idx]] = [puzzle.tiles[idx], puzzle.tiles[a]];
  puzzle.selected = null;
  puzzle.moves += 1;
  buzz(15);
  if (puzzle.tiles.every((v, i) => v === i)) {
    puzzle.solved = true;
    $("puzzleMsg").textContent = t("puzzleWin", { moves: num(puzzle.moves) });
    chime([523.25, 659.25, 783.99, 1046.5]); leaves();
  }
  renderPuzzle();
}
function renderGames() { renderMemory(); renderPuzzle(); }

/* ---------- navigation ---------- */
const SUBVIEWS = ["progress", "growth", "support", "journal", "profile"];
let currentSubview = "progress";
function showSubview(name) {
  if (!SUBVIEWS.includes(name)) name = "progress";
  currentSubview = name;
  SUBVIEWS.forEach((v) => {
    $("view-" + v).hidden = v !== name;
    $("view-" + v).classList.toggle("is-active", v === name);
  });
  document.querySelectorAll(".subtab").forEach((b) => {
    const active = b.getAttribute("data-subview") === name;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-selected", String(active));
  });
  if (name !== "support") stopBreathing();
  if (name === "progress") renderProgress();
  if (name === "profile") renderProfile();
  if (name === "growth") renderGrowth();
  if (name === "journal") renderJournal();
}
function showView(name) {
  // Legacy/internal names (progress/support/growth/journal/profile)
  // open More on the right sub-tab — no feature is lost in the move.
  if (SUBVIEWS.includes(name)) {
    showView("more");
    showSubview(name);
    return;
  }
  ["farm", "community", "play", "more"].forEach((v) => {
    $("view-" + v).hidden = v !== name;
    $("view-" + v).classList.toggle("is-active", v === name);
  });
  document.querySelectorAll(".nav-item").forEach((b) => {
    const active = b.getAttribute("data-view") === name;
    b.classList.toggle("is-active", active);
    if (active) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  if (name === "more") showSubview(currentSubview);
  else stopBreathing();
  if (name === "community" && window.initCommunity) window.initCommunity();
  window.scrollTo({ top: 0, behavior: REDUCED ? "auto" : "smooth" });
}


/* ---------- farm camera: pan / pinch-zoom over .farm-world ----------
   The world is 160% x 160% of the scene and carries every spatial
   layer (SVG, trees, spots, decorations, wildlife, ambient). HUD,
   popover and camera controls live outside it and never move.
   Transform lives ONLY on .farm-world, so renderFarm rebuilding tree
   DOM (or overwriting the scene className) can never wipe the camera.
   - drag pans after an 8px threshold; the click that follows a drag
     is suppressed, a clean tap still fires (planting stays tappable)
   - pinch zooms around the midpoint, clamped 1..2.5; pan is clamped
     so the world always covers the scene
   - reset button + keyboard +/-/0; no inertia, and no animated
     reset/zoom under prefers-reduced-motion
   - the world is dir=ltr: RTL never mirrors the scene */
let camera = { scale: 1, tx: 0, ty: 0 };
let cameraReady = false;
function clampCamera(cam, sceneW, sceneH, worldW, worldH) {
  const scale = clampNum(isFiniteNum(cam && cam.scale) ? cam.scale : 1, 1, 2.5);
  const axis = (v, scene, world) => {
    const scaled = world * scale;
    if (scaled <= scene) return (scene - scaled) / 2;
    return clampNum(isFiniteNum(v) ? v : 0, scene - scaled, 0);
  };
  return { scale, tx: axis(cam && cam.tx, sceneW, worldW), ty: axis(cam && cam.ty, sceneH, worldH) };
}
function defaultCamera(sceneW, sceneH, worldW, worldH) {
  // Opening framing: sky, misty mountains, cottage, waterfall and open
  // sunlit meadow clearing all visible; pan/zoom explores the whole valley.
  return clampCamera({ scale: 1, tx: (sceneW - worldW) / 2, ty: -(worldH - sceneH) * 0.38 },
    sceneW, sceneH, worldW, worldH);
}
function zoomCameraAt(cam, factor, cx, cy, sceneW, sceneH, worldW, worldH) {
  const scale = clampNum(cam.scale * (isFiniteNum(factor) ? factor : 1), 1, 2.5);
  const ratio = scale / cam.scale;
  return clampCamera({ scale, tx: cx - (cx - cam.tx) * ratio, ty: cy - (cy - cam.ty) * ratio },
    sceneW, sceneH, worldW, worldH);
}
function cameraDims() {
  const scene = $("farmScene"), world = $("farmWorld");
  if (!scene || !world) return null;
  return { scene, world, sceneW: scene.clientWidth, sceneH: scene.clientHeight,
           worldW: world.offsetWidth, worldH: world.offsetHeight };
}
function applyCamera(animate) {
  const d = cameraDims(); if (!d || !d.sceneW) return;
  camera = clampCamera(camera, d.sceneW, d.sceneH, d.worldW, d.worldH);
  d.world.style.transition = animate && !REDUCED ? "transform .45s ease" : "none";
  d.world.style.transform = "translate3d(" + camera.tx + "px," + camera.ty + "px,0) scale(" + camera.scale + ")";
  const zin = $("cameraZoomIn"), zout = $("cameraZoomOut");
  if (zin) zin.disabled = camera.scale >= 2.5;
  if (zout) zout.disabled = camera.scale <= 1;
}
function resetCamera(animate) {
  const d = cameraDims(); if (!d || !d.sceneW) return;
  camera = defaultCamera(d.sceneW, d.sceneH, d.worldW, d.worldH);
  applyCamera(animate);
}
function zoomCameraStep(factor) {
  const d = cameraDims(); if (!d || !d.sceneW) return;
  camera = zoomCameraAt(camera, factor, d.sceneW / 2, d.sceneH / 2, d.sceneW, d.sceneH, d.worldW, d.worldH);
  applyCamera(true);
}
function initCamera() {
  if (cameraReady) return;
  const d = cameraDims(); if (!d) return;
  cameraReady = true;
  const scene = d.scene;
  resetCamera(false);
  const pointers = new Map();
  let drag = null, pinchDist = 0, suppressClickUntil = 0;
  const scenePoint = (e) => {
    const r = scene.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  scene.addEventListener("pointerdown", (e) => {
    if (e.target.closest && e.target.closest(".camera-controls,.hud-bottom,.hud-top,.tree-popover")) return;
    pointers.set(e.pointerId, scenePoint(e));
    if (pointers.size === 1) {
      const p = scenePoint(e);
      drag = { startX: p.x, startY: p.y, tx: camera.tx, ty: camera.ty, moved: false };
    } else if (pointers.size === 2) {
      const pts = [...pointers.values()];
      pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (drag) drag.moved = true;
    }
  });
  window.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, scenePoint(e));
    const dims = cameraDims(); if (!dims) return;
    if (pointers.size === 2) {
      const pts = [...pointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      if (pinchDist > 0 && dist > 0) {
        camera = zoomCameraAt(camera, dist / pinchDist, mid.x, mid.y,
          dims.sceneW, dims.sceneH, dims.worldW, dims.worldH);
        applyCamera(false);
      }
      pinchDist = dist;
      if (drag) drag.moved = true;
    } else if (pointers.size === 1 && drag) {
      const p = scenePoint(e);
      const dx = p.x - drag.startX, dy = p.y - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < 8) return; // clean tap: let the click fire
      drag.moved = true;
      camera = clampCamera({ scale: camera.scale, tx: drag.tx + dx, ty: drag.ty + dy },
        dims.sceneW, dims.sceneH, dims.worldW, dims.worldH);
      applyCamera(false);
    }
  }, { passive: true });
  const endPointer = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (drag && drag.moved) suppressClickUntil = Date.now() + 350;
    if (pointers.size < 2) pinchDist = 0;
    if (pointers.size === 0) drag = null;
    else if (pointers.size === 1) { // pinch -> one finger: re-anchor, no jump
      const p = [...pointers.values()][0];
      drag = { startX: p.x, startY: p.y, tx: camera.tx, ty: camera.ty, moved: true };
    }
  };
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);
  // A drag must not plant/select/inspect on release; a clean tap must.
  scene.addEventListener("click", (e) => {
    if (Date.now() < suppressClickUntil) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  scene.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return; // plain wheel still scrolls the page
    e.preventDefault();
    const dims = cameraDims(); if (!dims) return;
    const p = scenePoint(e);
    camera = zoomCameraAt(camera, e.deltaY < 0 ? 1.12 : 0.89, p.x, p.y,
      dims.sceneW, dims.sceneH, dims.worldW, dims.worldH);
    applyCamera(false);
  }, { passive: false });
  scene.addEventListener("keydown", (e) => {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" ||
        e.target.tagName === "SELECT" || e.target.isContentEditable)) return;
    if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomCameraStep(1.25); }
    else if (e.key === "-" || e.key === "_") { e.preventDefault(); zoomCameraStep(0.8); }
    else if (e.key === "0") { e.preventDefault(); resetCamera(true); }
  });
  // Keyboard focus inside the world pans the focused tree/spot into view.
  scene.addEventListener("focusin", (e) => {
    const world = $("farmWorld");
    if (!world || !e.target || !world.contains(e.target)) return;
    try { if (e.target.matches && !e.target.matches(":focus-visible")) return; } catch (err) { /* older browser: pan anyway */ }
    const dims = cameraDims(); if (!dims || !e.target.getBoundingClientRect) return;
    const sr = scene.getBoundingClientRect(), er = e.target.getBoundingClientRect();
    let dx = 0, dy = 0;
    if (er.left < sr.left + 8) dx = sr.left + 8 - er.left;
    else if (er.right > sr.right - 8) dx = sr.right - 8 - er.right;
    if (er.top < sr.top + 64) dy = sr.top + 64 - er.top;
    else if (er.bottom > sr.bottom - 88) dy = sr.bottom - 88 - er.bottom;
    if (dx || dy) {
      camera = clampCamera({ scale: camera.scale, tx: camera.tx + dx, ty: camera.ty + dy },
        dims.sceneW, dims.sceneH, dims.worldW, dims.worldH);
      applyCamera(false);
    }
  });
  const zin = $("cameraZoomIn"), zout = $("cameraZoomOut"), zreset = $("cameraReset");
  if (zin) zin.addEventListener("click", () => zoomCameraStep(1.25));
  if (zout) zout.addEventListener("click", () => zoomCameraStep(0.8));
  if (zreset) zreset.addEventListener("click", () => resetCamera(true));
  window.addEventListener("resize", () => applyCamera(false));
}

/* ---------- wiring ---------- */
function openModal(id) { $(id).hidden = false; }
function closeModal(id) { $(id).hidden = true; }

function init() {
  lang = state.lang || detectLang();
  applyI18n();
  $("donateBtn").href = DONATION_URL;
  const ff = $("fireflies");
  for (let i = 0; i < 18; i++) {
    const f = document.createElement("i");
    f.style.left = Math.random() * 96 + "%";
    f.style.top = 45 + Math.random() * 50 + "%";
    f.style.animationDelay = (Math.random() * 3) + "s";
    ff.appendChild(f);
  }
  const stars = $("stars");
  for (let i = 0; i < 40; i++) {
    const s = document.createElement("i");
    s.style.left = Math.random() * 100 + "%";
    s.style.top = Math.random() * 55 + "%";
    s.style.animationDelay = (Math.random() * 2.4) + "s";
    stars.appendChild(s);
  }

  document.querySelectorAll(".nav-item").forEach((b) =>
    b.addEventListener("click", () => showView(b.getAttribute("data-view"))));

  initCamera();
  // Wildlife tap reactions: a hop/flutter + a kind line. Disabled in
  // plant/edit/decor modes by renderFarm, so they never steal a tap.
  [["wildlifeRabbit", "rabbitToast"], ["wildlifeBirds", "birdsToast"],
   ["wildlifeButterflies", "butterfliesToast"], ["wildlifeFox", "foxToast"]].forEach(([id, key]) => {
    const b = $(id); if (!b) return;
    b.addEventListener("click", () => {
      b.classList.remove("wildlife-react"); void b.offsetWidth; b.classList.add("wildlife-react");
      setTimeout(() => b.classList.remove("wildlife-react"), 900);
      toast(t(key)); buzz(15); chime([880, 1174.66]);
    });
  });
  $("plantBtn").addEventListener("click", plantOne);
  // HUD buttons delegate to the same actions as the dashboard buttons.
  $("hudPlantBtn").addEventListener("click", plantOne);
  $("hudEditBtn").addEventListener("click", () => $("moveBtn").click());
  $("hudInventoryBtn").addEventListener("click", () => {
    document.querySelector(".inventory").scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "center" });
  });
  $("hudSettingsBtn").addEventListener("click", () => showView("profile"));
  $("moveBtn").addEventListener("click", () => {
    if (placement.mode === "edit") confirmEdit(); else enterEditMode();
  });
  $("placementCancelBtn").addEventListener("click", () => {
    placement = { mode: null, treeId: null, decorKind: null, inventoryId: null };
    hideTreePopover();
    renderFarm(false); renderDashboard();
  });
  $("editConfirmBtn").addEventListener("click", confirmEdit);
  $("editCancelBtn").addEventListener("click", cancelEdit);
  $("editReturnBtn").addEventListener("click", returnSelectedToInventory);
  const editMoveBtn = $("editMoveBtn");
  if (editMoveBtn) editMoveBtn.addEventListener("click", () => {
    // Move = show empty spots for the selected tree/decoration.
    renderFarm(false); renderDashboard();
    $("farmScene").scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "center" });
  });
  $("treePopoverClose").addEventListener("click", hideTreePopover);
  $("treePopoverReturn").addEventListener("click", returnSelectedToInventory);
  $("treePopoverMove").addEventListener("click", () => { hideTreePopover(); renderFarm(false); renderDashboard(); });
  document.querySelectorAll(".subtab").forEach((b) =>
    b.addEventListener("click", () => showSubview(b.getAttribute("data-subview"))));
  document.querySelectorAll("[data-memory-diff]").forEach((c) =>
    c.addEventListener("click", () => { memory.diff = c.getAttribute("data-memory-diff"); startMemory(); }));
  document.querySelectorAll("[data-puzzle-diff]").forEach((c) =>
    c.addEventListener("click", () => { puzzle.diff = c.getAttribute("data-puzzle-diff"); startPuzzle(); }));
  $("memoryRestart").addEventListener("click", startMemory);
  $("puzzleRestart").addEventListener("click", startPuzzle);
  document.querySelectorAll("#moodRow .chip").forEach((c) =>
    c.addEventListener("click", () => { checkinDraft.mood = c.getAttribute("data-mood"); renderCheckin(); }));
  $("checkinNote").addEventListener("input", (e) => { checkinDraft.note = e.target.value; });
  $("checkinBtn").addEventListener("click", saveCheckin);
  $("sosGoalBtn").addEventListener("click", () => { showView("growth"); $("goalInput").focus(); });
  $("reminderSave").addEventListener("click", () => {
    state.sosReminder = $("reminderInput").value.trim().slice(0, 200);
    save(); renderSosAnchor();
    $("reminderSaved").textContent = t("reminderSaved");
    chime([659.25]); buzz(15);
  });
  $("sosQuickBtn").addEventListener("click", () => showView("support"));
  $("setbackQuickBtn").addEventListener("click", () => openModal("setbackModal"));
  document.querySelectorAll("[data-focus]").forEach((b) =>
    b.addEventListener("click", () => setFocus(b.getAttribute("data-focus"))));
  $("focusLaterBtn").addEventListener("click", () => { state.focusAsked = true; if (!state.focus) state.focus = "both"; save(); renderAll(false); });
  document.querySelectorAll("[data-focus-choice]").forEach((b) =>
    b.addEventListener("click", () => {
      setFocus(b.getAttribute("data-focus-choice"));
      document.querySelectorAll("[data-focus-choice]").forEach((x) => x.classList.toggle("is-chosen", x === b));
    }));
  $("langSelect").addEventListener("change", (e) => setLanguage(e.target.value, true));
  $("focusSelect").addEventListener("change", (e) => setFocus(e.target.value));
  $("varietySelect").addEventListener("change", (e) => { state.treeVariety = e.target.value; save(); renderProfile(); });
  document.querySelectorAll(".decor-toggle").forEach((btn) =>
    btn.addEventListener("click", () => {
      const kind = btn.getAttribute("data-decor");
      if (DECOR_KINDS.includes(kind)) {
        // Toggle = place at default slot / return to inventory.
        const placed = state.decorations.placed.some((d) => d.kind === kind);
        if (placed) state.decorations.placed = state.decorations.placed.filter((d) => d.kind !== kind);
        else if (decorUnlocked(kind)) {
          const slot = DECOR_SLOTS.find((sl) => sl.id === DECOR_DEFAULT_SLOT[kind] && !decorSlotOccupied(sl, kind))
            || DECOR_SLOTS.find((sl) => !decorSlotOccupied(sl, kind) && (kind === "pond" ? sl.fixed : !sl.fixed));
          if (slot) state.decorations.placed.push({ id: "decor-" + kind, kind, slot: slot.id, x: slot.x, y: slot.y });
        }
        state.decor[kind] = !placed;
      } else {
        state.decor[kind] = !state.decor[kind];
      }
      save(); renderFarm(false); renderDashboard(); renderProfile();
    }));
  $("plusInterestBtn").addEventListener("click", () => { state.plusInterest = true; save(); renderProfile(); });
  $("shareBtn").addEventListener("click", shareFarm);
  $("goalSave").addEventListener("click", () => {
    state.personalGoal = $("goalInput").value.trim().slice(0, 120);
    state.intentions[today()] = $("intentionInput").value.trim().slice(0, 120);
    dayRecord(today()).checkin = true; save();
    $("goalSaved").textContent = t("goalSaved"); chime([659.25]); buzz(15); renderSosAnchor();
  });
  const toggleMute = () => {
    state.muted = !state.muted; save(); renderProfile(); syncAmbient();
    if (!state.muted) chime([783.99]);
  };
  $("muteBtn").addEventListener("click", toggleMute);
  $("soundToggle").addEventListener("click", toggleMute);
  const ambientToggle = $("ambientToggle");
  if (ambientToggle) ambientToggle.addEventListener("click", () => {
    state.ambientSound = !state.ambientSound;
    if (state.ambientSound) state.muted = false; // explicit opt-in unmutes master
    save(); renderProfile(); syncAmbient();
    if (state.ambientSound) waterPlip();
  });
  const pondTap = $("pondTap");
  if (pondTap) pondTap.addEventListener("click", () => {
    if (placement.mode === "edit") {
      placement.decorKind = placement.decorKind === "pond" ? null : "pond";
      placement.treeId = null;
      renderFarm(false); renderDashboard(); buzz(15); return;
    }
    pondRipple(true); showDecorPopover("pond", pondTap); buzz(10);
  });
  $("remindToggle").addEventListener("click", toggleReminders);
  $("farmNameSave").addEventListener("click", () => {
    state.farmName = $("farmNameInput").value.trim().slice(0, 28);
    save(); renderFarm(false); toast(state.farmName ? t("farmNameSaved", { name: state.farmName }) : t("farmNameCleared"));
  });

  $("reflectionSave").addEventListener("click", () => {
    const g = growthToday();
    g.reflection = {
      feeling: $("reflectFeeling").value.trim(),
      went: $("reflectWent").value.trim(),
      improve: $("reflectImprove").value.trim(),
    };
    dayRecord(today()).checkin = true;
    save();
    $("reflectionSaved").textContent = t("reflectionSaved");
    chime([659.25]); buzz(15);
  });

  $("monthPrev").addEventListener("click", () => { calendarCursor.setMonth(calendarCursor.getMonth() - 1); renderProgress(); });
  $("monthNext").addEventListener("click", () => { calendarCursor.setMonth(calendarCursor.getMonth() + 1); renderProgress(); });

  $("breathStartBtn").addEventListener("click", startBreathing);
  $("distractStart").addEventListener("click", toggleDistract);
  $("distractReset").addEventListener("click", () => {
    clearInterval(distract.timer); distract.timer = null; distract.remain = 300;
    $("distractStart").textContent = t("distractStart");
    $("distractMsg").textContent = "";
    renderDistract();
  });
  $("setbackBtn").addEventListener("click", () => openModal("setbackModal"));
  $("setbackConfirm").addEventListener("click", () => { closeModal("setbackModal"); setback(); showView("farm"); });
  document.querySelectorAll("[data-close]").forEach((b) =>
    b.addEventListener("click", () => closeModal(b.getAttribute("data-close"))));
  document.querySelectorAll(".modal-backdrop").forEach((m) =>
    m.addEventListener("click", (e) => { if (e.target === m && m.id !== "welcomeModal") closeModal(m.id); }));

  $("journalSave").addEventListener("click", () => {
    const text = $("journalInput").value.trim();
    if (!text) { toast(t("journalWriteFirst")); return; }
    state.journal.push({ id: Date.now() + "-" + Math.random().toString(36).slice(2, 7), ts: Date.now(), text });
    dayRecord(today()).checkin = true;
    save();
    $("journalInput").value = "";
    renderJournal();
    toast(t("journalSaved"));
  });

  $("startBtn").addEventListener("click", () => { closeModal("welcomeModal"); startStreak(0); });
  $("headStartBtn").addEventListener("click", () => { $("headStartBox").hidden = false; });
  $("headStartConfirm").addEventListener("click", () => {
    const days = Math.max(0, Math.min(3650, parseInt($("headStartDays").value, 10) || 0));
    closeModal("welcomeModal");
    startStreak(days * 24 * HOUR);
  });

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); deferredInstallPrompt = e; $("installBtn").hidden = false;
  });
  $("installBtn").addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null; $("installBtn").hidden = true;
  });
  if (window.matchMedia("(display-mode: standalone)").matches) {
    $("installHint").textContent = t("installedHint");
  }

  // Deep-link shortcuts: ?action=plant / ?action=sos
  const action = new URLSearchParams(location.search).get("action");
  if (action === "sos") showView("support");
  if (action === "plant" && state.unplanted > 0) setTimeout(plantOne, 600);

  /* Note: merely opening the app does not mark a check-in anymore —
     the daily check-in button does, so the calendar stays honest. */
  if (!state.onboarded) openModal("welcomeModal");

  startMemory(); startPuzzle();
  collectEarned();
  maybeJournalMilestones();
  renderAll(false);
  renderDistract();
  maybeDailyNote();

  setInterval(() => { if (collectEarned() === 0) tickCountdown(); }, 1000);
  setInterval(() => { maybeNotifyTreeReady(); maybeDailyNote(); }, 60000);
  document.addEventListener("visibilitychange", () => {
    // Pause all ambient animation + sound while hidden; resume clean.
    document.body.classList.toggle("anim-paused", document.hidden);
    if (document.hidden) stopAmbient();
    else { syncAmbient(); checkinDraft = { mood: null, note: null }; collectEarned(); renderAll(false); maybeNotifyTreeReady(); }
  });
  startAmbientLife();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => { /* offline support optional */ });
  }
}

/* Exposed for logic tests (same pattern as __hfMigrateState above). */
window.__hfStage1 = {
  SPOTS, TREE_VALUE_CENTS, THRESHOLD_CENTS, MAX_COLLECT_PER_CHECK,
  balanceCents, thresholdPct, earnedTrees, collectEarned, plantAt, emptySpots,
  migrateState, mergeFarmState, enterEditMode, confirmEdit, cancelEdit,
  moveTreeTo, setback, currentVariety, stage, moneyCents, t,
  clampCamera, zoomCameraAt, defaultCamera,
  getState: () => state, setState: (s) => { state = s; },
  getPlacement: () => placement, setPlacement: (p) => { placement = p; },
  setLang: (c) => { lang = c; applyI18n(); },
  getCamera: () => camera,
};
document.addEventListener("DOMContentLoaded", init);
