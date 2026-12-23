"use strict";
/* =====================================================================
   Healing Farm — The Gathering Grove (real community chat)
   Backend: Supabase (Auth + Postgres + Realtime), Row Level Security
   authenticated-only. Only the PUBLIC publishable key lives here —
   it is safe in frontend code because RLS decides what each signed-in
   user may read/write. NEVER put a secret/service key in this file.

   GUEST-FIRST (owner direction): anyone can chat instantly with NO
   account. Opening Community signs the visitor in anonymously
   (Supabase signInAnonymously — must be enabled in the dashboard:
   Authentication -> Providers -> Anonymous sign-ins) and auto-creates
   a profile with a random friendly username + default avatar. The
   guest can change name/avatar anytime. An email account is OPTIONAL:
   "Save my identity" converts the anonymous user into a permanent
   account (updateUser email+password, same user id, so the profile,
   messages and farm identity are kept). Signing into a different
   existing account replaces the guest identity (we confirm first).
   Anonymous users carry the `authenticated` role, so the existing
   RLS policies (own-row writes, authenticated reads) apply unchanged.

   ALL THREE groves are open: English / Arabic / Spanish group chats,
   picked from the obvious picker at the top of Community. Realtime is
   per-grove; the Arabic grove message area is RTL.

   The farm itself stays anonymous/local; cloud farm sync for email
   accounts is handled in app.js via window.hfOnAccountUser(sb, user).
   The Supabase library is lazy-loaded from CDN the first time the
   Community tab opens, so farm performance is unaffected. If the CDN
   or anonymous sign-in fails, the Grove shows an honest error — never
   fake chat, never simulated users.
   ===================================================================== */
const SUPABASE_URL = "https://xdlxmcoxzsadyitodjfs.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_RotTgjDup9tixgEQhCwzjw_LHb5jnXo";
const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";
const GROVES = ["en", "ar", "es"];        // all three open
const GROVE_NAME_KEY = { en: "groveEnglish", ar: "groveArabic", es: "groveSpanish" };
const GROVE_ICON = { en: "🌳", ar: "🌴", es: "🌻" };
const GROVE_GUIDE = {
  en: "Kind, respectful space — encouragement, milestones, and honest recovery talk in English.",
  ar: "مساحة لطيفة ومحترمة — تشجيع وإنجازات وحديث صادق عن التعافي باللغة العربية.",
  es: "Un espacio amable y respetuoso — ánimo, logros y conversación honesta en español.",
};
const GROVE_EMPTY = {
  en: "No messages yet in English Grove. Say hello and start the conversation.",
  ar: "لا توجد رسائل بعد في واحة العربية. ابدأ المحادثة بكلمة طيبة.",
  es: "Aún no hay mensajes en el Bosque Español. Saluda y comienza la conversación.",
};
const MAX_MSG = 500;
const MIN_SEND_MS = 2000;                 // spam guard: one message / 2s
const REACTION_EMOJIS = ["❤️", "🌱", "👏", "😂"];
const AVATARS = ["🌱", "🌳", "🌻", "🦊", "🐝", "🍎", "🌸", "🦋"];
const DEFAULT_AVATAR = "🌱";              // guests start with no profile picture

const grove = {
  started: false, loading: false, refreshing: false, sb: null,
  user: null, profile: null,
  current: defaultGrove(),                // en | ar | es
  drafts: { en: "", ar: "", es: "" },     // independent draft per room
  liveState: "connecting",                // connecting | live | offline
  pendingConfirm: null,                   // inline confirm/report action
  authMode: "signup", avatar: DEFAULT_AVATAR,
  messages: [], profiles: {}, reactions: {}, blocked: new Set(),
  replyTo: null, lastSentAt: 0, lastBody: "", lastBodyAt: 0, channel: null,
  anonDisabled: false,
};
const g$ = (id) => document.getElementById(id);
// t() and lang come from app.js (same page, loaded before this file).
const gt = (key, vars) => (typeof t === "function" ? t(key, vars) : key);

function defaultGrove() {
  try {
    const saved = localStorage.getItem("hfGrove");
    if (GROVES.includes(saved)) return saved;
  } catch (e) { /* storage blocked */ }
  const ui = (typeof lang !== "undefined" ? lang : "en");
  return GROVES.includes(ui) ? ui : "en";
}
function isGuest() {
  return !!(grove.user && grove.user.is_anonymous);
}
function loadSupabaseLib() {
  if (window.supabase && window.supabase.createClient) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SUPABASE_CDN;
    s.onload = () => (window.supabase ? resolve() : reject(new Error("lib")));
    s.onerror = () => reject(new Error("cdn"));
    document.head.appendChild(s);
  });
}

async function initCommunity() {
  if (grove.started || grove.loading) { if (grove.sb) refreshGrove(); return; }
  grove.loading = true;
  try {
    await loadSupabaseLib();
    grove.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
    grove.started = true;
    grove.sb.auth.onAuthStateChange((_event, session) => {
      const next = session ? session.user : null;
      const changed = (next && next.id) !== (grove.user && grove.user.id) ||
        (!!next && !!grove.user && !!next.is_anonymous !== !!grove.user.is_anonymous);
      grove.user = next;
      if (changed) refreshGrove();
    });
    const { data } = await grove.sb.auth.getSession();
    grove.user = data && data.session ? data.session.user : null;
    await refreshGrove();
  } catch (e) {
    showGroveError(gt("chatLoadError"));
  } finally {
    grove.loading = false;
  }
}

/* Instant guest access: no session -> anonymous sign-in, no forms. */
async function ensureSession() {
  if (grove.user) return true;
  const { data, error } = await grove.sb.auth.signInAnonymously();
  if (error) {
    // Most likely cause: anonymous sign-ins not enabled in dashboard.
    grove.anonDisabled = true;
    showGroveError(gt("authAnonDisabled"));
    return false;
  }
  grove.user = data.user;
  return true;
}

/* Random friendly guest name, e.g. GentleFern123 (fits 3–24 chars,
   letters/numbers/underscore, matching the profile check). */
function randomUsername() {
  const adj = ["Gentle", "Quiet", "Sunny", "Calm", "Brave", "Kind", "Happy", "Patient", "Steady", "Golden"];
  const noun = ["Fern", "Sprout", "Willow", "Meadow", "Clover", "Pine", "Bloom", "River", "Garden", "Leaf"];
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  return pick(adj) + pick(noun) + Math.floor(100 + Math.random() * 900);
}
async function ensureProfile() {
  const { data: profile, error } = await grove.sb
    .from("profiles").select("id,username,avatar").eq("id", grove.user.id).maybeSingle();
  if (error) throw error;
  if (profile) { grove.profile = profile; return; }
  // First visit (guest or account): auto-create, retrying on name clash.
  for (let attempt = 0; attempt < 10; attempt++) {
    const username = randomUsername();
    const { data, error: insErr } = await grove.sb.from("profiles")
      .insert({ id: grove.user.id, username, avatar: DEFAULT_AVATAR })
      .select("id,username,avatar").single();
    if (!insErr) { grove.profile = data; return; }
    if (insErr.code !== "23505") throw insErr;   // 23505 = username taken
  }
  throw new Error("username");
}

async function refreshGrove() {
  if (!grove.sb || grove.refreshing) return;
  grove.refreshing = true;
  try {
    if (!(await ensureSession())) return;
    await ensureProfile();
    grove.profiles[grove.profile.id] = grove.profile;
    grove.avatar = grove.profile.avatar || DEFAULT_AVATAR;
    g$("groveError").hidden = true;
    g$("groveChat").hidden = false;
    renderGroveChrome();
    await loadChat();
    // Optional account -> farm cloud sync lives in app.js. Guests skip it.
    if (window.hfOnAccountUser) window.hfOnAccountUser(grove.sb, grove.user);
  } catch (e) {
    if (!grove.anonDisabled) showGroveError(gt("chatLoadError"));
  } finally {
    grove.refreshing = false;
  }
}
function showGroveError(text) {
  const err = g$("groveError");
  if (err) { g$("groveErrorText").textContent = text; err.hidden = false; }
  const chat = g$("groveChat"); if (chat) chat.hidden = true;
}
function setLiveState(next) {
  grove.liveState = next;
  const dot = g$("groveLiveDot"), label = g$("groveLiveLabel");
  if (dot) dot.className = "grove-live-dot is-" + next;
  if (label) {
    label.textContent = gt(next === "live" ? "groveLive" : next === "offline" ? "groveOffline" : "groveConnecting");
  }
}
function updateCharCount() {
  const input = g$("chatInput"), counter = g$("chatCharCount");
  if (!input || !counter) return;
  const len = input.value.length;
  counter.textContent = len + "/" + MAX_MSG;
  counter.classList.toggle("is-near-limit", len >= MAX_MSG - 40);
}
function updateMsgCount() {
  const badge = g$("groveMsgCount");
  if (!badge) return;
  const count = grove.messages.filter((m) => !grove.blocked.has(m.user_id) && !m.deleted).length;
  badge.hidden = count === 0;
  if (count > 0) badge.textContent = gt("groveMsgCount", { n: count });
}
function hideInlineConfirm() {
  grove.pendingConfirm = null;
  const box = g$("chatInlineConfirm");
  if (box) box.hidden = true;
  const inp = g$("chatConfirmInput");
  if (inp) { inp.value = ""; inp.hidden = true; }
}
function showInlineConfirm({ text, withInput = false, placeholder = "", okLabel, onConfirm }) {
  const box = g$("chatInlineConfirm");
  if (!box) return;
  grove.pendingConfirm = onConfirm;
  g$("chatConfirmText").textContent = text;
  const inp = g$("chatConfirmInput");
  inp.hidden = !withInput;
  inp.value = "";
  inp.placeholder = placeholder;
  g$("chatConfirmOk").textContent = okLabel || gt("chatConfirmBtn");
  box.hidden = false;
  if (withInput) inp.focus();
}
function teardownChat() {
  if (grove.channel && grove.sb) { grove.sb.removeChannel(grove.channel); grove.channel = null; }
  grove.messages = []; grove.reactions = {}; grove.replyTo = null;
  hideInlineConfirm();
  const bar = g$("replyBar"); if (bar) bar.hidden = true;
  updateMsgCount();
}

/* ---------- grove picker + chat chrome ---------- */
function renderGroveChrome() {
  document.querySelectorAll(".grove-pick").forEach((b) => {
    const on = b.getAttribute("data-grove") === grove.current;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  const panel = g$("groveChat");
  if (panel) {
    panel.classList.remove("grove-room-en", "grove-room-ar", "grove-room-es");
    panel.classList.add("grove-room-" + grove.current);
  }
  const badge = g$("groveRoomBadge");
  if (badge) badge.textContent = GROVE_ICON[grove.current] || "🌳";
  const name = gt(GROVE_NAME_KEY[grove.current]);
  g$("groveChatTitle").textContent = name;
  const box = g$("chatMessages");
  box.setAttribute("aria-label", gt("groveChatAria", { name }));
  // Arabic grove reads right-to-left; the other groves left-to-right,
  // whatever the interface language is.
  const rtl = grove.current === "ar";
  box.dir = rtl ? "rtl" : "ltr";
  box.lang = grove.current;
  const input = g$("chatInput");
  input.dir = rtl ? "rtl" : "ltr";
  input.lang = grove.current;
  const replyBar = g$("replyBar");
  if (replyBar) { replyBar.dir = rtl ? "rtl" : "ltr"; replyBar.lang = grove.current; }
  const guide = g$("groveGuidelines");
  if (guide) {
    guide.textContent = GROVE_GUIDE[grove.current] || GROVE_GUIDE.en;
    guide.dir = rtl ? "rtl" : "ltr";
    guide.lang = grove.current;
  }
  setLiveState(grove.liveState);
  updateCharCount();
  updateMsgCount();
  if (grove.profile) {
    g$("chatWho").textContent = isGuest()
      ? gt("chatGuestAs", { name: grove.profile.username })
      : gt("chatSignedInAs", { name: grove.profile.username });
  }
  g$("chatIdentityNote").textContent = isGuest() ? gt("chatGuestNote") : gt("chatAccountNote");
  g$("chatSaveIdentity").hidden = !isGuest();
  g$("chatSignOut").hidden = isGuest();
  renderAuthMode();
}
async function switchGrove(code) {
  if (!GROVES.includes(code) || code === grove.current) { renderGroveChrome(); return; }
  // Preserve draft per room so switching between EN/ES/AR never loses text.
  const input = g$("chatInput");
  if (input) grove.drafts[grove.current] = input.value;
  grove.current = code;
  try { localStorage.setItem("hfGrove", code); } catch (e) { /* ignore */ }
  teardownChat();
  setLiveState("connecting");
  if (input) input.value = grove.drafts[code] || "";
  renderGroveChrome();
  if (grove.sb && grove.profile) await loadChat();
  else if (grove.sb) refreshGrove();
}

/* ---------- optional account (save identity) ---------- */
function renderAuthMode() {
  const signin = grove.authMode === "signin";
  const submit = g$("authSubmit"); if (!submit) return;
  submit.textContent = gt(signin ? "authSignIn" : "authSignUp");
  g$("authToggle").textContent = gt(signin ? "authToSignUp" : "authToSignIn");
  g$("authPassword").autocomplete = signin ? "current-password" : "new-password";
}
async function submitAuth(ev) {
  ev.preventDefault();
  const email = g$("authEmail").value.trim();
  const password = g$("authPassword").value;
  const msg = g$("authMsg");
  if (!email || password.length < 6) { msg.textContent = gt("authError"); return; }
  g$("authSubmit").disabled = true;
  msg.textContent = gt("authWorking");
  try {
    if (grove.authMode === "signup" && isGuest()) {
      /* Convert this guest into a permanent account: same user id, so
         profile, messages and identity are kept. With email
         confirmation on, the user stays a guest until they confirm —
         they can keep chatting meanwhile. */
      const { data, error } = await grove.sb.auth.updateUser({ email, password });
      if (error) throw error;
      if (data && data.user) grove.user = data.user;
      msg.textContent = isGuest() ? gt("authLinkCheckEmail") : "";
      if (!isGuest()) { g$("groveAuth").hidden = true; await refreshGrove(); }
      return;
    }
    if (grove.authMode === "signup") {
      const { data, error } = await grove.sb.auth.signUp({ email, password });
      if (error) throw error;
      if (!data.session) {           // email confirmation is on
        msg.textContent = gt("authCheckEmail");
        grove.authMode = "signin"; renderAuthMode();
        return;
      }
      grove.user = data.user;
    } else {
      // Signing into an existing account replaces the guest identity.
      const proceed = async () => {
        const { data, error } = await grove.sb.auth.signInWithPassword({ email, password });
        if (error) { msg.textContent = gt("authError"); return; }
        grove.user = data.user;
        msg.textContent = "";
        g$("groveAuth").hidden = true;
        grove.profile = null;
        await refreshGrove();
      };
      if (isGuest()) {
        msg.textContent = "";
        showInlineConfirm({
          text: gt("authSwitchConfirm"),
          okLabel: gt("authSignIn"),
          onConfirm: () => { hideInlineConfirm(); proceed(); },
        });
        return;
      }
      await proceed();
      return;
    }
    msg.textContent = "";
    g$("groveAuth").hidden = true;
    grove.profile = null;
    await refreshGrove();
  } catch (e) {
    msg.textContent = gt("authError");
  } finally {
    g$("authSubmit").disabled = false;
  }
}

/* ---------- edit name/avatar (guest or account) ---------- */
function renderAvatarRow() {
  const row = g$("avatarRow");
  row.innerHTML = "";
  AVATARS.forEach((a) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip avatar-chip" + (a === grove.avatar ? " is-chosen" : "");
    b.textContent = a;
    b.setAttribute("aria-pressed", String(a === grove.avatar));
    b.setAttribute("aria-label", a);
    b.addEventListener("click", () => { grove.avatar = a; renderAvatarRow(); });
    row.appendChild(b);
  });
}
function toggleProfileEdit() {
  const panel = g$("groveProfileSetup");
  const opening = panel.hidden;
  panel.hidden = !opening;
  if (opening && grove.profile) {
    g$("usernameInput").value = grove.profile.username;
    grove.avatar = grove.profile.avatar || DEFAULT_AVATAR;
    g$("profileMsg").textContent = "";
    renderAvatarRow();
    g$("usernameInput").focus();
  }
}
async function submitProfile(ev) {
  ev.preventDefault();
  const username = g$("usernameInput").value.trim();
  const msg = g$("profileMsg");
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) { msg.textContent = gt("usernameInvalid"); return; }
  g$("profileSubmit").disabled = true;
  try {
    const { data, error } = await grove.sb.from("profiles")
      .upsert({ id: grove.user.id, username, avatar: grove.avatar })
      .select("id,username,avatar").single();
    if (error) {
      msg.textContent = (error.code === "23505") ? gt("usernameTaken") : gt("authError");
      return;
    }
    grove.profile = data;
    grove.profiles[data.id] = data;
    msg.textContent = gt("profileSaved");
    renderGroveChrome();
    renderMessages(false);
    setTimeout(() => { g$("groveProfileSetup").hidden = true; }, 900);
  } catch (e) {
    msg.textContent = gt("authError");
  } finally {
    g$("profileSubmit").disabled = false;
  }
}

/* ---------- chat data (per grove) ---------- */
async function fetchProfiles(ids) {
  const missing = [...new Set(ids)].filter((id) => id && !grove.profiles[id]);
  if (!missing.length) return;
  const { data } = await grove.sb.from("profiles").select("id,username,avatar").in("id", missing);
  (data || []).forEach((p) => { grove.profiles[p.id] = p; });
}
async function loadChat() {
  const status = g$("chatStatus");
  const forGrove = grove.current;
  status.textContent = gt("chatLoading");
  setLiveState("connecting");
  try {
    const [{ data: blocks }, { data: msgs, error }] = await Promise.all([
      grove.sb.from("blocks").select("blocked_id").eq("blocker_id", grove.user.id),
      grove.sb.from("messages").select("*").eq("grove", forGrove)
        .order("created_at", { ascending: false }).limit(100),
    ]);
    if (error) throw error;
    if (forGrove !== grove.current) return;   // user switched grove mid-load
    grove.blocked = new Set((blocks || []).map((b) => b.blocked_id));
    grove.messages = (msgs || []).slice().reverse();
    await fetchProfiles(grove.messages.map((m) => m.user_id));
    if (forGrove !== grove.current) return;   // user switched grove while loading profiles
    const ids = grove.messages.map((m) => m.id);
    grove.reactions = {};
    if (ids.length) {
      const { data: reacts } = await grove.sb.from("reactions")
        .select("message_id,user_id,emoji").in("message_id", ids);
      if (forGrove !== grove.current) return; // user switched grove while loading reactions
      (reacts || []).forEach(addReactionLocal);
    }
    status.textContent = "";
    renderMessages(true);
    subscribeRealtime();
  } catch (e) {
    if (forGrove === grove.current) {
      status.textContent = gt("chatLoadError");
      setLiveState("offline");
    }
  }
}
function isMsgInCurrentRoom(msgId) {
  return !!msgId && grove.messages.some((m) => m.id === msgId);
}
function subscribeRealtime() {
  if (grove.channel) { grove.sb.removeChannel(grove.channel); grove.channel = null; }
  const forGrove = grove.current;
  grove.channel = grove.sb.channel("grove-" + forGrove)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "messages", filter: "grove=eq." + forGrove },
      async (payload) => {
        if (forGrove !== grove.current) return;
        if (payload.eventType === "INSERT") {
          if (grove.messages.some((m) => m.id === payload.new.id)) return;
          await fetchProfiles([payload.new.user_id]);
          if (forGrove !== grove.current) return;
          grove.messages.push(payload.new);
          renderMessages(true);
        } else if (payload.eventType === "UPDATE") {
          const i = grove.messages.findIndex((m) => m.id === payload.new.id);
          if (i >= 0) { grove.messages[i] = payload.new; renderMessages(false); }
        } else if (payload.eventType === "DELETE") {
          grove.messages = grove.messages.filter((m) => m.id !== payload.old.id);
          renderMessages(false);
        }
      })
    .on("postgres_changes",
      { event: "*", schema: "public", table: "reactions" },
      (payload) => {
        if (forGrove !== grove.current) return;
        const row = payload.eventType === "DELETE" ? payload.old : payload.new;
        // Isolate reactions to messages belonging to the currently active room.
        if (!row || !isMsgInCurrentRoom(row.message_id)) return;
        if (payload.eventType === "INSERT") addReactionLocal(row);
        else if (payload.eventType === "DELETE") removeReactionLocal(row);
        else return;
        renderMessages(false);
      })
    .subscribe((status) => {
      if (forGrove !== grove.current) return;
      if (status === "SUBSCRIBED") setLiveState("live");
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setLiveState("offline");
      else setLiveState("connecting");
    });
}
function addReactionLocal(r) {
  const list = grove.reactions[r.message_id] || (grove.reactions[r.message_id] = []);
  if (!list.some((x) => x.user_id === r.user_id && x.emoji === r.emoji)) list.push(r);
}
function removeReactionLocal(r) {
  const list = grove.reactions[r.message_id];
  if (list) grove.reactions[r.message_id] =
    list.filter((x) => !(x.user_id === r.user_id && x.emoji === r.emoji));
}
function authorOf(m) {
  return grove.profiles[m.user_id] || { username: gt("chatUnknownUser"), avatar: DEFAULT_AVATAR };
}
function fmtTime(iso) {
  try {
    return new Intl.DateTimeFormat(typeof lang !== "undefined" ? lang : "en",
      { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  } catch (e) { return ""; }
}

function renderMessages(scrollBottom) {
  const box = g$("chatMessages");
  if (!box) return;
  const visible = grove.messages.filter((m) => !grove.blocked.has(m.user_id));
  box.innerHTML = "";
  updateMsgCount();
  if (!visible.length) {
    const p = document.createElement("p");
    p.className = "empty-note";
    p.textContent = GROVE_EMPTY[grove.current] || gt("chatEmpty");
    box.appendChild(p);
    return;
  }
  visible.forEach((m) => box.appendChild(messageEl(m)));
  if (scrollBottom) box.scrollTop = box.scrollHeight;
}
function messageEl(m) {
  const author = authorOf(m);
  const mine = grove.user && m.user_id === grove.user.id;
  const wrap = document.createElement("article");
  wrap.className = "chat-msg" + (mine ? " is-mine" : "");

  const head = document.createElement("div"); head.className = "chat-msg-head";
  const av = document.createElement("span"); av.className = "chat-avatar"; av.textContent = author.avatar || DEFAULT_AVATAR;
  av.setAttribute("aria-hidden", "true");
  const name = document.createElement("strong"); name.textContent = author.username;
  const time = document.createElement("time"); time.dateTime = m.created_at; time.textContent = fmtTime(m.created_at);
  head.append(av, name, time);
  wrap.appendChild(head);

  if (m.reply_to) {
    const parent = grove.messages.find((x) => x.id === m.reply_to);
    if (parent && !parent.deleted) {
      const q = document.createElement("p"); q.className = "chat-quote";
      q.textContent = authorOf(parent).username + ": " + String(parent.body || "").slice(0, 90);
      wrap.appendChild(q);
    }
  }
  const body = document.createElement("p"); body.className = "chat-body";
  body.textContent = m.deleted ? gt("chatDeleted") : String(m.body || "");
  if (m.deleted) body.classList.add("is-deleted");
  wrap.appendChild(body);

  // reactions
  const reacts = grove.reactions[m.id] || [];
  const rRow = document.createElement("div"); rRow.className = "chat-reactions";
  REACTION_EMOJIS.forEach((emoji) => {
    const mineR = reacts.some((r) => r.emoji === emoji && grove.user && r.user_id === grove.user.id);
    const count = reacts.filter((r) => r.emoji === emoji).length;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "reaction-btn" + (mineR ? " is-mine" : "");
    b.textContent = emoji + (count ? " " + count : "");
    b.setAttribute("aria-pressed", String(mineR));
    b.setAttribute("aria-label", gt("chatReactAria", { emoji }));
    b.addEventListener("click", () => toggleReaction(m, emoji, mineR));
    rRow.appendChild(b);
  });
  wrap.appendChild(rRow);

  // actions
  if (!m.deleted) {
    const actions = document.createElement("div"); actions.className = "chat-actions";
    actions.setAttribute("aria-label", gt("chatActionsAria"));
    const mk = (label, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "chat-action"; b.textContent = label;
      b.addEventListener("click", fn); actions.appendChild(b);
    };
    mk(gt("chatReply"), () => setReply(m));
    if (mine) mk(gt("chatDelete"), () => deleteMessage(m));
    else {
      mk(gt("chatReport"), () => reportMessage(m));
      mk(gt("chatBlock"), () => blockUser(m));
    }
    wrap.appendChild(actions);
  }
  return wrap;
}

function setReply(m) {
  grove.replyTo = m.id;
  g$("replyBarText").textContent = gt("chatReplyingTo", { name: authorOf(m).username }) +
    ": " + String(m.body || "").slice(0, 60);
  g$("replyBar").hidden = false;
  g$("chatInput").focus();
}
function clearReply() { grove.replyTo = null; g$("replyBar").hidden = true; }

async function sendMessage(ev) {
  ev.preventDefault();
  const input = g$("chatInput");
  const body = input.value.trim().slice(0, MAX_MSG);
  const status = g$("chatStatus");
  if (!body || !grove.user) return;
  const now = Date.now();
  if (now - grove.lastSentAt < MIN_SEND_MS ||
      (body === grove.lastBody && now - grove.lastBodyAt < 10000)) {
    status.textContent = gt("chatTooFast"); return;
  }
  const forGrove = grove.current;
  g$("chatSend").disabled = true;
  try {
    const { data, error } = await grove.sb.from("messages")
      .insert({ grove: forGrove, user_id: grove.user.id, body, reply_to: grove.replyTo })
      .select("*").single();
    if (error) throw error;
    grove.lastSentAt = now; grove.lastBody = body; grove.lastBodyAt = now;
    grove.drafts[forGrove] = "";
    if (forGrove !== grove.current) return; // sent to previous room; don't bleed into new room
    input.value = ""; updateCharCount(); clearReply(); status.textContent = "";
    if (data && !grove.messages.some((m) => m.id === data.id)) {
      grove.messages.push(data); renderMessages(true);
    }
  } catch (e) {
    if (forGrove === grove.current) status.textContent = gt("chatSendError");
  } finally {
    g$("chatSend").disabled = false;
  }
}
async function toggleReaction(m, emoji, mineR) {
  try {
    if (mineR) {
      await grove.sb.from("reactions").delete()
        .eq("message_id", m.id).eq("user_id", grove.user.id).eq("emoji", emoji);
      removeReactionLocal({ message_id: m.id, user_id: grove.user.id, emoji });
    } else {
      const { error } = await grove.sb.from("reactions")
        .insert({ message_id: m.id, user_id: grove.user.id, emoji });
      if (error) throw error;
      addReactionLocal({ message_id: m.id, user_id: grove.user.id, emoji });
    }
    renderMessages(false);
  } catch (e) { /* realtime will reconcile */ }
}
async function deleteMessage(m) {
  try {
    const { error } = await grove.sb.from("messages")
      .update({ deleted: true }).eq("id", m.id).eq("user_id", grove.user.id);
    if (error) throw error;
    m.deleted = true; renderMessages(false);
  } catch (e) { g$("chatStatus").textContent = gt("chatSendError"); }
}
function reportMessage(m) {
  showInlineConfirm({
    text: gt("chatReportPrompt"),
    withInput: true,
    placeholder: gt("chatReportPlaceholder"),
    okLabel: gt("chatReport"),
    onConfirm: async (reason) => {
      hideInlineConfirm();
      try {
        const { error } = await grove.sb.from("reports")
          .insert({ reporter_id: grove.user.id, message_id: m.id, reason: String(reason || "").slice(0, 500) });
        if (error) throw error;
        g$("chatStatus").textContent = gt("chatReported");
      } catch (e) { g$("chatStatus").textContent = gt("chatSendError"); }
    },
  });
}
function blockUser(m) {
  const name = authorOf(m).username;
  showInlineConfirm({
    text: gt("chatBlockConfirm", { name }),
    okLabel: gt("chatBlock"),
    onConfirm: async () => {
      hideInlineConfirm();
      try {
        const { error } = await grove.sb.from("blocks")
          .insert({ blocker_id: grove.user.id, blocked_id: m.user_id });
        if (error && error.code !== "23505") throw error;
        grove.blocked.add(m.user_id);
        renderMessages(false);
        g$("chatStatus").textContent = gt("chatBlocked", { name });
      } catch (e) { g$("chatStatus").textContent = gt("chatSendError"); }
    },
  });
}

/* ---------- wiring ---------- */
document.addEventListener("DOMContentLoaded", () => {
  const authForm = g$("authForm"); if (!authForm) return;
  document.querySelectorAll(".grove-pick").forEach((b) => {
    b.addEventListener("click", () => switchGrove(b.getAttribute("data-grove")));
  });
  authForm.addEventListener("submit", submitAuth);
  g$("authToggle").addEventListener("click", () => {
    grove.authMode = grove.authMode === "signin" ? "signup" : "signin";
    g$("authMsg").textContent = ""; renderAuthMode();
  });
  g$("profileForm").addEventListener("submit", submitProfile);
  g$("chatForm").addEventListener("submit", sendMessage);
  g$("replyCancel").addEventListener("click", clearReply);
  g$("chatEditName").addEventListener("click", toggleProfileEdit);
  g$("chatSaveIdentity").addEventListener("click", () => {
    const panel = g$("groveAuth");
    panel.hidden = !panel.hidden;
    if (!panel.hidden) { grove.authMode = "signup"; renderAuthMode(); g$("authEmail").focus(); }
  });
  g$("chatSignOut").addEventListener("click", async () => {
    // Back to instant guest chat with a fresh random name.
    if (grove.sb) await grove.sb.auth.signOut();
    grove.user = null; grove.profile = null; teardownChat();
    if (window.hfOnAccountUser) window.hfOnAccountUser(null, null);
    refreshGrove();
  });
  g$("groveRetry").addEventListener("click", () => {
    grove.anonDisabled = false;
    if (grove.sb) refreshGrove();
    else { grove.started = false; initCommunity(); }
  });
  g$("groveErrorSignIn").addEventListener("click", () => {
    g$("groveAuth").hidden = false;
    grove.authMode = "signin"; renderAuthMode();
    g$("authEmail").focus();
  });
  // Enter sends, Shift+Enter = new line; keep draft synced per room
  g$("chatInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(e); }
  });
  g$("chatInput").addEventListener("input", () => {
    grove.drafts[grove.current] = g$("chatInput").value;
    updateCharCount();
  });
  const cOk = g$("chatConfirmOk"), cCancel = g$("chatConfirmCancel");
  if (cOk) cOk.addEventListener("click", () => {
    const fn = grove.pendingConfirm;
    const inp = g$("chatConfirmInput");
    if (fn) fn(inp && !inp.hidden ? inp.value : "");
  });
  if (cCancel) cCancel.addEventListener("click", hideInlineConfirm);
  renderGroveChrome();
});
// app.js calls this when the Community tab opens (lazy start).
window.initCommunity = initCommunity;
// Re-render dynamic Grove text when language changes.
window.renderCommunity = function () {
  renderGroveChrome();
  if (!grove.started) return;
  if (grove.profile) renderMessages(false);
  if (!g$("groveProfileSetup").hidden) renderAvatarRow();
};
window.openGroveAccount = function () {
  initCommunity();
  const panel = g$("groveAuth");
  if (panel) {
    panel.hidden = false;
    grove.authMode = "signup";
    renderAuthMode();
    panel.scrollIntoView({ behavior: "smooth", block: "center" });
    const email = g$("authEmail");
    if (email) email.focus();
  }
};
