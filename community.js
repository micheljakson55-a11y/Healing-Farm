"use strict";
/* =====================================================================
   Healing Farm — The Gathering Grove (real community chat)
   Backend: Supabase (Auth + Postgres + Realtime), Row Level Security
   authenticated-only. Only the PUBLIC publishable key lives here —
   it is safe in frontend code because RLS decides what each signed-in
   user may read/write. NEVER put a secret/service key in this file.
   Rollout: English Grove is OPEN. Arabic + Spanish groves are shown
   as "opening soon" until English is tested with real moderation.
   The farm stays fully anonymous/local; an account is only for chat.
   The Supabase library is lazy-loaded from CDN the first time the
   Community tab opens, so farm performance is unaffected. If the CDN
   fails, the Grove shows an honest error + retry — never fake chat.
   ===================================================================== */
const SUPABASE_URL = "https://xdlxmcoxzsadyitodjfs.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_RotTgjDup9tixgEQhCwzjw_LHb5jnXo";
const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";
const GROVE = "en";                       // only open grove in this rollout
const MAX_MSG = 500;
const MIN_SEND_MS = 2000;                 // spam guard: one message / 2s
const REACTION_EMOJIS = ["❤️", "🌱", "👏", "😂"];
const AVATARS = ["🌱", "🌳", "🌻", "🦊", "🐝", "🍎", "🌸", "🦋"];

const grove = {
  started: false, loading: false, sb: null, user: null, profile: null,
  authMode: "signin", avatar: AVATARS[0],
  messages: [], profiles: {}, reactions: {}, blocked: new Set(),
  replyTo: null, lastSentAt: 0, lastBody: "", lastBodyAt: 0, channel: null,
};
const g$ = (id) => document.getElementById(id);
// t() and lang come from app.js (same page, loaded before this file).
const gt = (key, vars) => (typeof t === "function" ? t(key, vars) : key);

function groveShow(id) {
  ["groveAuth", "groveProfileSetup", "groveChat", "groveError"].forEach((x) => {
    const el = g$(x); if (el) el.hidden = x !== id;
  });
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
      grove.user = session ? session.user : null;
      refreshGrove();
    });
    const { data } = await grove.sb.auth.getSession();
    grove.user = data && data.session ? data.session.user : null;
    await refreshGrove();
  } catch (e) {
    groveShow("groveError");
  } finally {
    grove.loading = false;
  }
}

async function refreshGrove() {
  if (!grove.sb) return;
  if (!grove.user) { grove.profile = null; teardownChat(); groveShow("groveAuth"); renderAuthMode(); return; }
  try {
    const { data: profile, error } = await grove.sb
      .from("profiles").select("id,username,avatar").eq("id", grove.user.id).maybeSingle();
    if (error) throw error;
    grove.profile = profile || null;
    if (!grove.profile) { groveShow("groveProfileSetup"); renderAvatarRow(); return; }
    grove.profiles[grove.profile.id] = grove.profile;
    groveShow("groveChat");
    g$("chatWho").textContent = gt("chatSignedInAs", { name: grove.profile.username });
    await loadChat();
  } catch (e) {
    groveShow("groveError");
  }
}
function teardownChat() {
  if (grove.channel && grove.sb) { grove.sb.removeChannel(grove.channel); grove.channel = null; }
  grove.messages = []; grove.reactions = {}; grove.replyTo = null;
}

/* ---------- auth ---------- */
function renderAuthMode() {
  const signin = grove.authMode === "signin";
  g$("authSubmit").textContent = gt(signin ? "authSignIn" : "authSignUp");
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
      const { data, error } = await grove.sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      grove.user = data.user;
    }
    msg.textContent = "";
    await refreshGrove();
  } catch (e) {
    msg.textContent = gt("authError");
  } finally {
    g$("authSubmit").disabled = false;
  }
}

/* ---------- profile setup ---------- */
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
async function submitProfile(ev) {
  ev.preventDefault();
  const username = g$("usernameInput").value.trim();
  const msg = g$("profileMsg");
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) { msg.textContent = gt("usernameInvalid"); return; }
  g$("profileSubmit").disabled = true;
  try {
    const { data, error } = await grove.sb.from("profiles")
      .insert({ id: grove.user.id, username, avatar: grove.avatar })
      .select("id,username,avatar").single();
    if (error) {
      msg.textContent = (error.code === "23505") ? gt("usernameTaken") : gt("authError");
      return;
    }
    grove.profile = data;
    await refreshGrove();
  } catch (e) {
    msg.textContent = gt("authError");
  } finally {
    g$("profileSubmit").disabled = false;
  }
}

/* ---------- chat data ---------- */
async function fetchProfiles(ids) {
  const missing = [...new Set(ids)].filter((id) => id && !grove.profiles[id]);
  if (!missing.length) return;
  const { data } = await grove.sb.from("profiles").select("id,username,avatar").in("id", missing);
  (data || []).forEach((p) => { grove.profiles[p.id] = p; });
}
async function loadChat() {
  const status = g$("chatStatus");
  status.textContent = gt("chatLoading");
  try {
    const [{ data: blocks }, { data: msgs, error }] = await Promise.all([
      grove.sb.from("blocks").select("blocked_id").eq("blocker_id", grove.user.id),
      grove.sb.from("messages").select("*").eq("grove", GROVE)
        .order("created_at", { ascending: false }).limit(100),
    ]);
    if (error) throw error;
    grove.blocked = new Set((blocks || []).map((b) => b.blocked_id));
    grove.messages = (msgs || []).slice().reverse();
    await fetchProfiles(grove.messages.map((m) => m.user_id));
    const ids = grove.messages.map((m) => m.id);
    grove.reactions = {};
    if (ids.length) {
      const { data: reacts } = await grove.sb.from("reactions")
        .select("message_id,user_id,emoji").in("message_id", ids);
      (reacts || []).forEach(addReactionLocal);
    }
    status.textContent = "";
    renderMessages(true);
    subscribeRealtime();
  } catch (e) {
    status.textContent = gt("chatLoadError");
  }
}
function subscribeRealtime() {
  if (grove.channel) return;
  grove.channel = grove.sb.channel("grove-" + GROVE)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "messages", filter: "grove=eq." + GROVE },
      async (payload) => {
        if (payload.eventType === "INSERT") {
          if (grove.messages.some((m) => m.id === payload.new.id)) return;
          await fetchProfiles([payload.new.user_id]);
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
        if (payload.eventType === "INSERT") addReactionLocal(payload.new);
        else if (payload.eventType === "DELETE") removeReactionLocal(payload.old);
        else return;
        renderMessages(false);
      })
    .subscribe();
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
  return grove.profiles[m.user_id] || { username: gt("chatUnknownUser"), avatar: "🌱" };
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
  if (!visible.length) {
    const p = document.createElement("p");
    p.className = "empty-note"; p.textContent = gt("chatEmpty");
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
  const av = document.createElement("span"); av.className = "chat-avatar"; av.textContent = author.avatar || "🌱";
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
  g$("chatSend").disabled = true;
  try {
    const { data, error } = await grove.sb.from("messages")
      .insert({ grove: GROVE, user_id: grove.user.id, body, reply_to: grove.replyTo })
      .select("*").single();
    if (error) throw error;
    grove.lastSentAt = now; grove.lastBody = body; grove.lastBodyAt = now;
    input.value = ""; clearReply(); status.textContent = "";
    if (data && !grove.messages.some((m) => m.id === data.id)) {
      grove.messages.push(data); renderMessages(true);
    }
  } catch (e) {
    status.textContent = gt("chatSendError");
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
async function reportMessage(m) {
  const reason = window.prompt(gt("chatReportPrompt"), "");
  if (reason === null) return;
  try {
    const { error } = await grove.sb.from("reports")
      .insert({ reporter_id: grove.user.id, message_id: m.id, reason: reason.slice(0, 500) });
    if (error) throw error;
    g$("chatStatus").textContent = gt("chatReported");
  } catch (e) { g$("chatStatus").textContent = gt("chatSendError"); }
}
async function blockUser(m) {
  const name = authorOf(m).username;
  if (!window.confirm(gt("chatBlockConfirm", { name }))) return;
  try {
    const { error } = await grove.sb.from("blocks")
      .insert({ blocker_id: grove.user.id, blocked_id: m.user_id });
    if (error && error.code !== "23505") throw error;
    grove.blocked.add(m.user_id);
    renderMessages(false);
    g$("chatStatus").textContent = gt("chatBlocked", { name });
  } catch (e) { g$("chatStatus").textContent = gt("chatSendError"); }
}

/* ---------- wiring ---------- */
document.addEventListener("DOMContentLoaded", () => {
  const authForm = g$("authForm"); if (!authForm) return;
  authForm.addEventListener("submit", submitAuth);
  g$("authToggle").addEventListener("click", () => {
    grove.authMode = grove.authMode === "signin" ? "signup" : "signin";
    g$("authMsg").textContent = ""; renderAuthMode();
  });
  g$("profileForm").addEventListener("submit", submitProfile);
  g$("chatForm").addEventListener("submit", sendMessage);
  g$("replyCancel").addEventListener("click", clearReply);
  g$("chatSignOut").addEventListener("click", async () => {
    if (grove.sb) await grove.sb.auth.signOut();
    grove.user = null; grove.profile = null; teardownChat(); refreshGrove();
  });
  g$("groveRetry").addEventListener("click", () => {
    grove.started = false; grove.sb = null; initCommunity();
  });
  // Enter sends, Shift+Enter = new line
  g$("chatInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(e); }
  });
});
// app.js calls this when the Community tab opens (lazy start).
window.initCommunity = initCommunity;
// Re-render dynamic Grove text when language changes.
window.renderCommunity = function () {
  if (!grove.started) return;
  renderAuthMode();
  if (grove.profile) {
    g$("chatWho").textContent = gt("chatSignedInAs", { name: grove.profile.username });
    renderMessages(false);
  }
  if (!g$("groveProfileSetup").hidden) renderAvatarRow();
};
