"use strict";
/* =====================================================================
   Healing Farm — premium wellness farm. Vanilla JS, no build step.
   ARCHITECTURE (for the owner, kept deliberately simple):
   - index.html  : all screens (Farm / Progress / Support / Daily Growth /
                   Profile) as sections; only one visible at a time.
   - i18n.js     : every interface text in 6 languages (en/ar/es/fr/pt/de).
   - styles.css  : palette, layout, farm scenery, RTL rules.
   - app.js      : this file — state, timer, rendering, interactions.
   - sw.js       : offline caching (service worker).
   DATA: everything lives in localStorage under "healingFarmV1" on the
   user's device only. No accounts, no server, nothing sent anywhere.
   CORE MECHANIC: 1 tree per 3 clean hours (timestamp-based, so closing
   the app never loses progress), $0.05 VIRTUAL per tree, $5 intended
   future threshold. Virtual means: a symbol of progress, not real money
   and not a guaranteed payout, until real payment infrastructure exists.
   SETBACKS reset only the current streak. Trees, balance, journal and
   history are always preserved — that is the heart of the product.
   FUTURE HOOKS (not implemented, do not pretend otherwise): accounts /
   cloud sync, Healing Farm Plus subscriptions, and optional rewarded
   ads — see REWARDED_ADS below. Essential support must stay free and
   must never be interrupted by ads.
   ===================================================================== */

/* ===== Change this one line to your real donation page ===== */
const DONATION_URL = "https://ko-fi.com/healingfarm";
/* ========================================================== */

const $ = (id) => document.getElementById(id);
const HOUR = 3600 * 1000;
const TREE_MS = 3 * HOUR;            // one tree every 3 clean hours
const TREE_VALUE = 0.05;             // $0.05 virtual per planted tree
const THRESHOLD = 5.00;              // intended future withdrawal threshold
/* Rewarded ads are NOT implemented. This flag + stub only mark where a
   future, optional "watch an ad to protect streak progress" feature
   would hook in. It is never called and there is no button for it, so
   nothing in the app pretends ads exist. If it is ever built: optional
   only, never during SOS, never guilt-based, support stays free. */
const REWARDED_ADS_ENABLED = false;
function maybeProtectStreakWithAd() { return false; } // future hook only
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
function num(n) { try { return new Intl.NumberFormat(lang).format(n); } catch(e){ return String(n); } }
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
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.getAttribute("data-i18n")); });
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
const DECOR_UNLOCK = { flowers: 5, bench: 10, pond: 25 };
const VARIETY_UNLOCK = { oak: 0, pine: 5, blossom: 25 };

function defaultState() {
  return {
    onboarded: false,
    streakStart: null,
    nextTreeAt: null,
    bestStreakMs: 0,
    unplanted: 0,
    trees: [],                 // {plot, species, plantedAt}
    setbacks: 0,
    muted: false,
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
    decor: { flowers: true, bench: true, pond: true },
    personalGoal: "",
    intentions: {},            // date -> text
    plusInterest: false,
    journalMilestones: [],     // milestone ids already auto-journaled
    checkins: {},              // "2026-12-23": {mood, energy, ts} daily check-in
    sosReminder: "",           // user's own encouraging words, shown in SOS
  };
}

let state = loadState();
let deferredInstallPrompt = null;
let breathTimers = [];
let audioCtx = null;
let calendarCursor = new Date(); calendarCursor.setDate(1);
let distract = { remain: 300, timer: null };

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return defaultState();
    const old = JSON.parse(raw);
    const s = Object.assign(defaultState(), old);
    // Migrate older versions: fold waiting/golden trees into `unplanted`,
    // keep every planted tree, streak, and settings. Balance = trees x $0.05.
    s.unplanted = (old.unplanted || 0) + (old.unplantedGolden || 0);
    s.trees = (old.trees || []).map((t, i) => ({
      plot: typeof t.plot === "number" ? t.plot : i,
      species: t.species || "oak",
      plantedAt: t.plantedAt || Date.now(),
    }));
    if (!s.history || typeof s.history !== "object") s.history = {};
    if (!s.growth || typeof s.growth !== "object") s.growth = {};
    if (!Array.isArray(s.journal)) s.journal = [];
    if (!SUPPORTED.includes(s.lang)) s.lang = null;
    if (!["recovery","growth","both"].includes(s.focus)) s.focus = null;
    if (!VARIETY_UNLOCK.hasOwnProperty(s.treeVariety)) s.treeVariety = "oak";
    s.decor = Object.assign({ flowers: true, bench: true, pond: true }, s.decor || {});
    if (!s.intentions || typeof s.intentions !== "object") s.intentions = {};
    if (!Array.isArray(s.journalMilestones)) s.journalMilestones = [];
    if (!s.checkins || typeof s.checkins !== "object") s.checkins = {};
    s.sosReminder = typeof s.sosReminder === "string" ? s.sosReminder : "";
    s.personalGoal = s.personalGoal || "";
    // Backfill history from existing planted trees so the calendar is honest.
    s.trees.forEach((t) => {
      const k = dateKey(new Date(t.plantedAt));
      if (!s.history[k]) s.history[k] = { planted: 0, checkin: true, activities: 0 };
      if (!s.history[k]._backfilled) { s.history[k].planted += 1; }
    });
    Object.values(s.history).forEach((h) => { h._backfilled = true; });
    return s;
  } catch (e) { return defaultState(); }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* storage blocked */ }
}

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
function balance() { return state.trees.length * TREE_VALUE; }
function money(v) {
  try { return new Intl.NumberFormat(lang, { style: "currency", currency: "USD" }).format(v); }
  catch (e) { return "$" + v.toFixed(2); }
}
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
  const n = state.trees.length;
  if (n >= 75) return { key: "stageForest", name: t("stageForest"), next: null };
  if (n >= 25) return { key: "stageFlourishing", name: t("stageFlourishing"), next: 75 };
  if (n >= 5) return { key: "stageGrowing", name: t("stageGrowing"), next: 25 };
  return { key: "stageSeedling", name: t("stageSeedling"), next: 5 };
}
// Deterministic pseudo-random from plot index, so trees stay put between renders.
function seeded(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

/* ---------- sound + haptics ---------- */
function chime(notes) {
  if (state.muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t0 = audioCtx.currentTime;
    notes.forEach((freq, i) => {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.type = "sine"; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.14, t0 + i * 0.09 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.09 + 0.55);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0 + i * 0.09); osc.stop(t0 + i * 0.09 + 0.6);
    });
  } catch (e) { /* audio unavailable */ }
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

/* ---------- core mechanic (timestamp-based) ---------- */
function collectEarned() {
  if (!state.streakStart || !state.nextTreeAt) return 0;
  let earned = 0;
  while (Date.now() >= state.nextTreeAt) {
    state.unplanted += 1;
    state.nextTreeAt += TREE_MS;
    earned += 1;
  }
  if (earned > 0) {
    save();
    chime([659.25, 783.99]); buzz(40);
    toast(t("treeReadyToast", { n: num(earned) }));
    maybeNotifyTreeReady();
    renderFarm(false); renderDashboard();
  }
  return earned;
}

const TREE_ART = [
  // [canopy, trunk] — soft illustrated palette variations
  ["#5d8260", "#8a6844"], ["#78966C", "#7a5a3c"], ["#4f7355", "#8a6844"],
  ["#93b184", "#966f47"], ["#6d9a72", "#7a5a3c"], ["#a8bf97", "#8a6844"],
];
function treeSVG(i, size, species) {
  const [canopy, trunk] = TREE_ART[i % TREE_ART.length];
  let body;
  if (species === "pine") {
    body = '<path d="M20 2 L34 30 H27 L38 50 H2 L13 30 H6 Z" fill="#4f7355"/>';
  } else if (species === "blossom") {
    body = '<circle cx="20" cy="20" r="16" fill="#e8b7c3"/><circle cx="10" cy="28" r="10" fill="#f0c9d4"/><circle cx="30" cy="28" r="10" fill="#e8b7c3"/><circle cx="16" cy="16" r="3" fill="#fff3f6"/><circle cx="26" cy="24" r="3" fill="#fff3f6"/>';
  } else {
    body = '<circle cx="20" cy="20" r="16" fill="' + canopy + '"/><circle cx="10" cy="28" r="10" fill="' + canopy + '" opacity=".85"/><circle cx="30" cy="28" r="10" fill="' + canopy + '" opacity=".85"/>';
  }
  return '<svg width="' + size + '" height="' + Math.round(size * 1.5) + '" viewBox="0 0 40 60" aria-hidden="true">'
    + body + '<rect x="17.5" y="38" width="5" height="18" rx="2" fill="' + trunk + '"/></svg>';
}

function plantOne() {
  if (state.unplanted <= 0) return false;
  const used = new Set(state.trees.map((t) => t.plot));
  let plot = 0; while (used.has(plot)) plot += 1;
  state.trees.push({ plot, species: state.treeVariety || "oak", plantedAt: Date.now() });
  state.unplanted -= 1;
  const rec = dayRecord(today()); rec.planted += 1; rec.checkin = true;
  save();
  renderFarm(true); renderDashboard(); renderProgress();
  chime([523.25, 659.25, 783.99, 1046.5]); buzz([30, 40, 30]); leaves();
  toast("🌳 " + t(CONGRATS[state.trees.length % CONGRATS.length]) + " " + t("plantedToast", { amount: money(balance()) }));
  maybeJournalMilestones();
  return true;
}

function startStreak(headStartMs) {
  const now = Date.now(), elapsed = headStartMs || 0;
  const banked = Math.floor(elapsed / TREE_MS);
  state.onboarded = true;
  state.streakStart = now - elapsed;
  state.unplanted += banked;
  state.nextTreeAt = state.streakStart + (banked + 1) * TREE_MS;
  dayRecord(today()).checkin = true;
  save(); renderAll(false);
  if (banked > 0) { leaves(); toast(t("bankedToast", { n: num(banked) })); }
}

function setback() {
  state.bestStreakMs = Math.max(state.bestStreakMs || 0, streakMs());
  state.setbacks += 1;
  state.streakStart = Date.now();
  state.nextTreeAt = state.streakStart + TREE_MS;
  dayRecord(today()).checkin = true;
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
    notify(t("notifyTreeTitle"), t("notifyTreeBody"));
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
function renderFarm(justPlanted) {
  const scene = $("farmScene");
  const month = new Date().getMonth();
  const season = month >= 2 && month <= 4 ? " season-spring" : month >= 5 && month <= 7 ? " season-summer" : month >= 8 && month <= 10 ? " season-autumn" : " season-winter";
  scene.className = "farm-scene " + skyClass() + season;
  const n = state.trees.length, st = stage();
  $("stageLabel").textContent = st.name + " · " + (st.next ? t("stageNext", { n: num(st.next - n) }) : t("stageFull"));
  $("farmTitle").textContent = state.farmName ? state.farmName : t("yourFarm");
  $("treeCount").textContent = num(n);
  $("farmSub").textContent = state.unplanted > 0 ? t("farmSubReady", { n: num(state.unplanted) }) : t("farmSubDefault");
  $("greeting").textContent = t(state.focus === "recovery" ? "greetingRecovery" : state.focus === "growth" ? "greetingGrowth" : "greetingBoth");
  $("birds").hidden = n < 25;
  $("pond").hidden = !(n >= DECOR_UNLOCK.pond && state.decor.pond);
  $("bench").hidden = !(n >= DECOR_UNLOCK.bench && state.decor.bench);
  const night = skyClass() === "sky-night";
  $("fireflies").hidden = !night;
  // Subtle companion visitor: appears for part of each hour, never a pet mechanic.
  $("companion").hidden = !(n >= 5 && new Date().getMinutes() < 20);

  // Progressive natural details: path, stones and grass appear as the
  // farm grows. Pure decoration — setbacks never remove them.
  $("farmPath").hidden = n < 3;
  const stones = $("stones"); stones.innerHTML = "";
  const stoneCount = Math.min(9, Math.floor(n / 3));
  for (let i = 0; i < stoneCount; i++) {
    const st2 = document.createElement("i");
    st2.style.left = (6 + seeded(i + 900) * 88) + "%";
    st2.style.bottom = (3 + seeded(i + 1100) * 16) + "%";
    const sz = 7 + seeded(i + 1300) * 10;
    st2.style.width = sz + "px"; st2.style.height = Math.round(sz * 0.62) + "px";
    stones.appendChild(st2);
  }
  const grass = $("grass"); grass.innerHTML = "";
  const grassCount = Math.min(30, 4 + n * 2);
  for (let i = 0; i < grassCount; i++) {
    const g = document.createElement("span");
    g.textContent = "🌾";
    g.style.left = (seeded(i + 1500) * 96) + "%";
    g.style.bottom = (seeded(i + 1700) * 22) + "%";
    g.style.fontSize = (10 + seeded(i + 1900) * 7) + "px";
    grass.appendChild(g);
  }

  const field = $("treeField");
  field.innerHTML = "";
  field.setAttribute("aria-label", t("farmAria", { n: num(n), stage: st.name }));
  if (n === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-farm";
    empty.textContent = t("emptyFarm");
    field.appendChild(empty);
  }
  // Every tree appears; beyond 140, older trees form a denser backdrop row.
  const visible = state.trees.slice(-140);
  visible.forEach((t, idx) => {
    const r1 = seeded(t.plot + 1), r2 = seeded(t.plot + 97), r3 = seeded(t.plot + 193);
    const depth = 0.15 + r2 * 0.8;                    // 0 back → 1 front
    const el = document.createElement("div");
    el.className = "farm-tree" + (justPlanted && idx === visible.length - 1 && Date.now() - t.plantedAt < 2000 ? " grow" : "");
    el.style.left = (4 + r1 * 92) + "%";
    el.style.bottom = (2 + (1 - depth) * 52) + "%";
    el.style.zIndex = String(Math.round(depth * 100));
    // Trees mature over days: a freshly planted tree is a small sapling
    // and reaches full size after about a week. Age only affects looks.
    const ageDays = (Date.now() - t.plantedAt) / (24 * HOUR);
    const maturity = ageDays < 1 ? 0.55 : ageDays < 3 ? 0.75 : ageDays < 7 ? 0.9 : 1;
    if (maturity < 1) el.classList.add("sapling");
    el.innerHTML = treeSVG(t.plot, Math.round((30 + depth * 44 + r3 * 10) * maturity), t.species);
    field.appendChild(el);
  });

  const flowers = $("flowers");
  flowers.innerHTML = "";
  flowers.hidden = !(n >= DECOR_UNLOCK.flowers && state.decor.flowers);
  if (n >= DECOR_UNLOCK.flowers && state.decor.flowers) {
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

function renderDashboard() {
  $("streakText").textContent = fmtDuration(streakMs());
  $("bestText").textContent = bestMs() > 0 ? fmtDuration(bestMs()) : "—";
  $("balanceText").textContent = money(balance());
  const btn = $("plantBtn");
  btn.textContent = t("plantBtn", { amount: money(TREE_VALUE) });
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
}

/* ---------- daily check-in ----------
   One honest moment per day: mood + energy. Stored per-day, shown on the
   calendar (check-in dot) and in Progress consistency. It NEVER touches
   the tree timer, streak, or balance. */
let checkinDraft = { mood: null, energy: null };
function checkinStreakDays() {
  let streak = 0;
  const d = new Date();
  if (!state.checkins[dateKey(d)]) d.setDate(d.getDate() - 1); // today pending doesn't break it
  while (state.checkins[dateKey(d)]) { streak += 1; d.setDate(d.getDate() - 1); }
  return streak;
}
function renderCheckin() {
  const rec = state.checkins[today()];
  if (rec && checkinDraft.mood === null && checkinDraft.energy === null) {
    checkinDraft = { mood: rec.mood, energy: rec.energy };
  }
  document.querySelectorAll("#moodRow .chip").forEach((c) => {
    const on = c.getAttribute("data-mood") === checkinDraft.mood;
    c.classList.toggle("is-chosen", on); c.setAttribute("aria-pressed", String(on));
  });
  document.querySelectorAll("#energyRow .chip").forEach((c) => {
    const on = c.getAttribute("data-energy") === checkinDraft.energy;
    c.classList.toggle("is-chosen", on); c.setAttribute("aria-pressed", String(on));
  });
  $("checkinText").textContent = rec ? t("checkinDone") : t("checkinText");
  $("checkinBtn").textContent = rec ? t("checkinUpdate") : t("checkinBtn");
  const streak = checkinStreakDays();
  const badge = $("checkinStreakBadge");
  badge.hidden = streak === 0;
  badge.textContent = "💚 " + t("checkinStreakDays", { n: num(streak) });
}
function saveCheckin() {
  state.checkins[today()] = { mood: checkinDraft.mood, energy: checkinDraft.energy, ts: Date.now() };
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
  { badge: "🌱", titleKey: "msFirstTree", descKey: "msFirstTreeD", test: () => state.trees.length >= 1 , current: () => state.trees.length, target: 1 },
  { badge: "🌿", titleKey: "msGrowing", descKey: "msGrowingD", test: () => state.trees.length >= 5 , current: () => state.trees.length, target: 5 },
  { badge: "🌳", titleKey: "msTen", descKey: "msTenD", test: () => state.trees.length >= 10 , current: () => state.trees.length, target: 10 },
  { badge: "🌸", titleKey: "msFlourishing", descKey: "msFlourishingD", test: () => state.trees.length >= 25 , current: () => state.trees.length, target: 25 },
  { badge: "🌲", titleKey: "msFifty", descKey: "msFiftyD", test: () => state.trees.length >= 50 , current: () => state.trees.length, target: 50 },
  { badge: "🏞️", titleKey: "msForest", descKey: "msForestD", test: () => state.trees.length >= 75 , current: () => state.trees.length, target: 75 },
  { badge: "☀️", titleKey: "msDay", descKey: "msDayD", test: () => bestMs() >= 24 * HOUR , current: () => Math.floor(bestMs()/HOUR), target: 24 },
  { badge: "🌙", titleKey: "msThreeDays", descKey: "msThreeDaysD", test: () => bestMs() >= 72 * HOUR , current: () => Math.floor(bestMs()/HOUR), target: 72 },
  { badge: "⭐", titleKey: "msWeek", descKey: "msWeekD", test: () => bestMs() >= 168 * HOUR , current: () => Math.floor(bestMs()/HOUR), target: 168 },
  { badge: "🏆", titleKey: "msThirty", descKey: "msThirtyD", test: () => bestMs() >= 720 * HOUR , current: () => Math.floor(bestMs()/HOUR), target: 720 },
  { badge: "💚", titleKey: "msDollar", descKey: "msDollarD", test: () => balance() >= 1 , current: () => Math.round(balance()*100), target: 100 },
  { badge: "🎉", titleKey: "msThreshold", descKey: "msThresholdD", test: () => balance() >= THRESHOLD , current: () => Math.round(balance()*100), target: 500 },
];
function renderProgress() {
  $("pTrees").textContent = num(state.trees.length);
  $("pStage").textContent = t("stageSuffix", { stage: stage().name });
  $("pStreak").textContent = fmtDuration(streakMs());
  $("pBest").textContent = t("bestStreak") + ": " + (bestMs() > 0 ? fmtDuration(bestMs()) : "—");
  $("pBalance").textContent = money(balance());
  $("pThresholdOf").textContent = t("ofThreshold", { amount: money(THRESHOLD) });
  $("pSetbacks").textContent = num(state.setbacks);
  $("thresholdTitle").textContent = t("thresholdTitle", { amount: money(THRESHOLD) });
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
    const pctMs = Math.min(100, Math.round((pending.current() / pending.target) * 100));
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
  const pct = Math.min(100, (balance() / THRESHOLD) * 100);
  $("thresholdPct").textContent = num(Math.round(pct)) + "%";
  $("thresholdFill").style.width = pct + "%";
  $("thresholdWrap").setAttribute("aria-valuenow", String(Math.round(pct)));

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
  $("profileBalance").textContent = money(balance());
  $("balanceNote").textContent = t("balanceNote", { amount: money(TREE_VALUE), threshold: money(THRESHOLD) });
  ensureLangOptions();
  $("focusSelect").value = state.focus || "both";
  const n = state.trees.length;
  const varietySel = $("varietySelect");
  Array.from(varietySel.options).forEach((o) => { o.disabled = n < VARIETY_UNLOCK[o.value]; });
  varietySel.value = n >= VARIETY_UNLOCK[state.treeVariety] ? state.treeVariety : "oak";
  const nextVariety = ["pine","blossom"].find((v) => n < VARIETY_UNLOCK[v]);
  $("varietyHint").textContent = nextVariety ? t("unlockAt", { n: num(VARIETY_UNLOCK[nextVariety]) }) + " · " + t(nextVariety === "pine" ? "varietyPine" : "varietyBlossom") : "";
  document.querySelectorAll(".decor-toggle").forEach((btn) => {
    const kind = btn.getAttribute("data-decor");
    const unlocked = n >= DECOR_UNLOCK[kind];
    btn.disabled = !unlocked;
    btn.setAttribute("aria-checked", String(unlocked && state.decor[kind]));
    const hint = document.querySelector('[data-decor-hint="' + kind + '"]');
    if (hint) hint.textContent = unlocked ? "" : t("unlockAt", { n: num(DECOR_UNLOCK[kind]) });
  });
  $("plusInterestBtn").textContent = state.plusInterest ? t("plusInterested") : t("plusInterest");
  $("plusInterestBtn").disabled = !!state.plusInterest;
  $("soundToggle").setAttribute("aria-checked", String(!state.muted));
  $("remindToggle").setAttribute("aria-checked", String(state.reminders));
  const muteBtn = $("muteBtn");
  muteBtn.textContent = state.muted ? "🔇" : "♪";
  muteBtn.setAttribute("aria-pressed", String(state.muted));
  if (document.activeElement !== $("farmNameInput")) $("farmNameInput").value = state.farmName || "";
}

function renderAll(justPlanted) {
  renderFarm(justPlanted); renderDashboard(); renderCheckin(); renderGrowth(); renderSosAnchor();
  renderProgress(); renderJournal(); renderProfile();
  // Support ordering by focus: recovery -> SOS first; growth -> journal first.
  const stack = $("supportStack");
  if (stack) {
    const order = state.focus === "growth" ? ["journal","sos","distract","setback"] : ["sos","distract","setback","journal"];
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
  applyI18n(); renderAll(false); renderDistract();
  if (!$("installBtn").hidden) $("installBtn").textContent = t("installBtn");
}
const JOURNAL_MILESTONES = [
  { id: "first", key: "jmFirst", test: () => state.trees.length >= 1 },
  { id: "t10", key: "jm10", test: () => state.trees.length >= 10 },
  { id: "t25", key: "jm25", test: () => state.trees.length >= 25 },
  { id: "t50", key: "jm50", test: () => state.trees.length >= 50 },
  { id: "t100", key: "jm100", test: () => state.trees.length >= 100 },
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
  const text = t("shareMsg", { n: num(state.trees.length), stage: stage().name });
  try {
    if (navigator.share) { await navigator.share({ title: "Healing Farm", text, url: "https://healingfarm.pages.dev" }); return; }
    throw new Error("no share");
  } catch (e) {
    if (e && e.name === "AbortError") return;
    try { await navigator.clipboard.writeText(text); toast(t("shareCopied")); }
    catch (err) { toast(text); }
  }
}

/* ---------- navigation ---------- */
function showView(name) {
  ["farm", "progress", "support", "growth", "profile"].forEach((v) => {
    $("view-" + v).hidden = v !== name;
    $("view-" + v).classList.toggle("is-active", v === name);
  });
  document.querySelectorAll(".nav-item").forEach((b) => {
    const active = b.getAttribute("data-view") === name;
    b.classList.toggle("is-active", active);
    if (active) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  if (name !== "support") stopBreathing();
  if (name === "progress") renderProgress();
  if (name === "profile") renderProfile();
  if (name === "growth") renderGrowth();
  window.scrollTo({ top: 0, behavior: REDUCED ? "auto" : "smooth" });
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

  $("plantBtn").addEventListener("click", plantOne);
  document.querySelectorAll("#moodRow .chip").forEach((c) =>
    c.addEventListener("click", () => { checkinDraft.mood = c.getAttribute("data-mood"); renderCheckin(); }));
  document.querySelectorAll("#energyRow .chip").forEach((c) =>
    c.addEventListener("click", () => { checkinDraft.energy = c.getAttribute("data-energy"); renderCheckin(); }));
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
      state.decor[kind] = !state.decor[kind]; save(); renderFarm(false); renderProfile();
    }));
  $("plusInterestBtn").addEventListener("click", () => { state.plusInterest = true; save(); renderProfile(); });
  $("shareBtn").addEventListener("click", shareFarm);
  $("goalSave").addEventListener("click", () => {
    state.personalGoal = $("goalInput").value.trim().slice(0, 120);
    state.intentions[today()] = $("intentionInput").value.trim().slice(0, 120);
    dayRecord(today()).checkin = true; save();
    $("goalSaved").textContent = t("goalSaved"); chime([659.25]); buzz(15); renderSosAnchor();
  });
  $("muteBtn").addEventListener("click", () => {
    state.muted = !state.muted; save(); renderProfile();
    if (!state.muted) chime([783.99]);
  });
  $("soundToggle").addEventListener("click", () => {
    state.muted = !state.muted; save(); renderProfile();
    if (!state.muted) chime([783.99]);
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

  collectEarned();
  maybeJournalMilestones();
  renderAll(false);
  renderDistract();
  maybeDailyNote();

  setInterval(() => { collectEarned(); renderDashboard(); }, 1000);
  setInterval(() => { maybeNotifyTreeReady(); maybeDailyNote(); }, 60000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { checkinDraft = { mood: null, energy: null }; collectEarned(); renderAll(false); maybeNotifyTreeReady(); }
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => { /* offline support optional */ });
  }
}

document.addEventListener("DOMContentLoaded", init);
