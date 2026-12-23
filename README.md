# Healing Farm

A cozy, interactive 2D virtual farm for recovery & rebuilding and personal
growth. As you take care of yourself in real life, your farm grows.
Live: https://healingfarm.pages.dev

## Core mechanics (do not break these)

- **1 tree every 3 clean hours**, timestamp-based — closing the app never
  loses progress; earned trees wait until you plant them.
- **$0.03 virtual reward accounting per tree** (integer cents
  internally: `TREE_VALUE_CENTS = 3`, `THRESHOLD_CENTS = 500`; balance
  is derived from earned trees, never stored), **$5 intended future
  threshold — 167 trees = $5.01**. Virtual means a symbol of progress,
  *not real money and not a guaranteed payout*. Rewards are **not
  withdrawable** until a funded reward pool, server-side accounting,
  payment, fraud checks and legal review exist. Keep this transparent
  everywhere the balance appears. Existing balances recalculate at the
  $0.03 rate (the balance note in the app says so). Threshold progress
  caps at 99% until the threshold is actually reached.
- **Setbacks reset only the current streak.** Trees, balance, journal,
  check-ins and history are always preserved. Never shame the user.
- Daily check-in ("How's your day growing?" — mood + optional note),
  Today's Growth activities, journal, SOS and Play games never change
  the tree timer or balance. Essential support is free forever and
  never conditional on ads or payment.
- **Earning ≠ planting.** A tree is earned by time into the inventory;
  the virtual balance counts *earned* trees (planted + waiting).
  Planting = tapping a glowing spot to choose where it grows; it
  consumes one inventory tree and does not change the balance. Moving
  a tree changes only its position — never creates a tree, never
  changes the reward. Trees show growth stages by age
  (sapling → young → developing → mature).

## How it is built (beginner-friendly, no build step)

Vanilla HTML/CSS/JS. No frameworks. Google Fonts (DM Serif Display,
Manrope, IBM Plex Sans Arabic) with system fallbacks, plus Supabase for
the Gathering Grove chat only (library lazy-loaded from CDN when the
Community tab first opens, so the farm stays fast).

| File | What it does |
|---|---|
| `index.html` | 4 destinations: Farm / Community / Play / More (More = Progress, Daily Growth, Support, Journal, Profile sub-tabs) |
| `styles.css` | Palette (cream `#F5F2E9`, sage `#DDE8D5`, leaf `#78966C`, forest `#354B3A`, beige `#C99A63`), farm scenery, RTL rules |
| `app.js` | State, 3-hour timer, rendering, interactions. Start with the architecture comment at the top |
| `community.js` | Gathering Grove: guest-first Supabase chat, all three groves realtime, reactions, replies, report/block |
| `i18n.js` | Every interface text in en/ar/es/fr/pt/de. Add new keys to **every** language |
| `sw.js` | Service worker: offline app shell + font caching. Bump `CACHE` version when files change |
| `manifest.webmanifest` | PWA install metadata + shortcuts |
| `generate-icons.py` | Regenerates `icons/*.png` (run by the Cloudflare build) |

Farm data lives on the user's device in `localStorage`
(`healingFarmV1`) — the farm is fully anonymous, account or not.
Clearing browser data removes a guest's farm. Email-account users
additionally sync a farm snapshot to Supabase (see Cloud sync below).
Chat data (guest/account identity, username/avatar, messages,
reactions, reports, blocks) lives in Supabase, protected by Row
Level Security (authenticated-only; guests are anonymous-auth users).

## Editing & deploying

1. Edit files in this folder.
2. Test locally: `python3 -m http.server` in this folder, open the page,
   check mobile width, Arabic RTL, and that old progress still loads.
3. Push to GitHub (`micheljakson55-a11y/Healing-Farm`, branch `main`).
   Cloudflare Pages auto-deploys to https://healingfarm.pages.dev
   (build command: `python3 generate-icons.py`, output: repo root).
4. Returning visitors may need one reload for the new service worker.

## Money-related placeholders (honest status)

- **Donations:** `DONATION_URL` at the top of `app.js` currently points to
  `https://ko-fi.com/healingfarm` — a **placeholder**. Claim that Ko-fi
  username or replace the URL with the real donation page before
  advertising, otherwise donations go nowhere (or to a stranger).
- **Healing Farm Plus:** interest card only. No payments implemented.
- **Ads:** none. `REWARDED_ADS_ENABLED = false` in `app.js` marks where a
  future *optional* rewarded-ad feature would hook in. If ever built:
  optional only, never during SOS, never guilt-based.
- **Reminders:** Notification API only, no push server — they fire while
  the app is open/recently used or on reopen. No PWA home-screen widget
  API exists; install + shortcuts + reminders are the substitute.

## Community (Gathering Grove) — LIVE, all three groves, guest-first

Real chat, no simulation. **English, Arabic and Spanish groves are
all open**, picked from the obvious picker at the top of Community.
**Anyone chats instantly with no account**: opening Community signs
the visitor in anonymously (Supabase `signInAnonymously`), auto-creates
a profile with a random friendly username (e.g. `GentleFern123`) and
default 🌱 avatar, and drops them straight into the group chat.
Guests can change name/avatar anytime (Edit name). An email account
is **optional**, only to keep identity + farm across devices:
"Save my identity" converts the anonymous user into a permanent
account via `updateUser({email, password})` — same user id, so the
profile and messages are kept (with email confirmation on, they stay
a guest until they confirm and can keep chatting meanwhile). Signing
into a *different* existing account replaces the guest identity
(the app confirms first). Sign out returns to a fresh guest.

- **⚠️ Owner must enable anonymous sign-ins** in the Supabase
  dashboard: Authentication → Providers → **Anonymous sign-ins** → on.
  Until then guests see an honest "guest chat is not switched on yet"
  message and can still sign in with an email account. (This is a
  dashboard toggle; it cannot be done from frontend code or SQL.)
- **Backend:** Supabase project `xdlxmcoxzsadyitodjfs`. Tables:
  `profiles(id, username unique, avatar)`,
  `messages(id, grove en/ar/es, user_id, body, reply_to, deleted, created_at)`,
  `reactions(message_id, user_id, emoji)`,
  `reports(reporter_id, message_id, reason)`,
  `blocks(blocker_id, blocked_id)`. RLS is authenticated-only —
  anonymous users carry the `authenticated` role, so the existing
  own-row policies work for guests unchanged. Realtime is on for
  `messages` + `reactions`, subscribed per-grove; the Arabic grove
  message area is RTL.
- **Keys:** only the public **publishable** key is in `community.js`
  (safe in frontend code because RLS enforces access). A secret /
  service-role key must **never** be added to frontend code.
- **Chat features:** last 100 messages per grove, realtime updates,
  replies, emoji reactions (tap to toggle), delete own message (soft
  delete), report message, block user (their messages hidden for you
  + recorded), timestamps, spam guard (max 500 chars, min 2s between
  messages, duplicate guard). No private DMs.
- **Moderation (owner):** review `reports` in the Supabase dashboard
  (Table Editor → reports, join `messages` by `message_id`); soft-delete
  a message by setting `messages.deleted = true`; remove/ban a user via
  Authentication → Users. There is no in-app admin UI yet. Guest
  accounts are real auth users, so banning works the same way.
- **Auth URLs:** Site URL `https://healingfarm.pages.dev` and Redirect
  URL `https://healingfarm.pages.dev/**` are set in Authentication →
  URL Configuration, so email confirmation links return to the site.

## Cloud farm sync (email accounts) — client ready, one SQL to run

Client code is implemented (`mergeFarmState` + `hfOnAccountUser` in
`app.js`): when a permanent email account is signed in, the farm
snapshot is loaded, merged idempotently with the local farm (trees
unioned by `plantedAt`, total earned = max of both sides so no tree
or reward can duplicate, journal/check-ins/history unioned), saved
locally, and kept backed up (debounced) on every change. Guests never
sync. If the table below does not exist yet, sync disables itself
silently and the farm works exactly as before.

**Owner: run this once in Supabase → SQL Editor:**

```sql
create table if not exists public.farm_snapshots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.farm_snapshots enable row level security;
create policy "own farm snapshot select" on public.farm_snapshots
  for select to authenticated using (auth.uid() = user_id);
create policy "own farm snapshot insert" on public.farm_snapshots
  for insert to authenticated with check (auth.uid() = user_id);
create policy "own farm snapshot update" on public.farm_snapshots
  for update to authenticated using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
```

Note: anonymous guests technically could write a snapshot row under
these policies, but the client only syncs permanent email accounts.

## Main Meadow farm canvas, expanded world & camera (Stage 1)
The farm scene in `index.html` is one layered inline SVG
(background hills → midground cottage/fences/pond/path → foreground
meadow with planting beds, bushes/mushrooms/rocks/flower clusters →
grain texture), with dynamic layers (trees, planting spots,
decorations) and a minimal HUD overlay (top: tree count/streak/
settings; bottom: Plant/Edit/Inventory) styled at the end of
`styles.css`. HUD buttons delegate to the existing actions in
`app.js` (`renderHud` syncs their state).

**Capacity:** 168 planting spots (14 × 12 grid), so the full
167-tree path to the $5 threshold can actually be planted. Spots live
in `.farm-world`, a 160% × 160% spatial layer inside the scene with a
pan/pinch-zoom camera (drag after an 8px threshold with click
suppression so clean taps still plant, pinch/buttons/keyboard
`+`/`-`/`0` zoom clamped 1–2.5, pan clamped, reset-view button, no
inertia and no animated reset under `prefers-reduced-motion`). The
camera transform lives only on `.farm-world`; HUD, tree/decoration
popover and camera controls stay outside it, and the world is
`dir=ltr` so Arabic RTL never mirrors the scene. Legacy trees are
remapped to the nearest spot in migration (position kept). Every
planted tree renders; only the most recent 60 sway (animation cap),
and the inventory list paginates 24 at a time.

**Living farm:** drifting clouds, SVG bushes/mushrooms/rocks/flower
clusters, animated pond (shimmer, lilies, reeds, ripples), swaying
grass/flowers, and tappable wildlife — rabbit, birds, butterflies,
fox — with hop/flutter reactions. Wildlife is disabled and
deprioritized during plant/edit/decor placement so it can never
steal a placement tap. Clouds/SVG details/wildlife are a persistent
ambient layer that `renderFarm` does not rebuild. Decorations
(including the pond) open an inspect popover outside edit mode.

## State schema v2 & migration (Stage 2)

Local-first in `localStorage["healingFarmV1"]`. Three separate systems:

1. **Progression Engine** — `streakStart`/`nextTreeAt` timestamps only;
   1 tree per 3 clean hours. Setbacks reset the streak timer only.
2. **Inventory** — `inventory: [{id, earnedAt}]` unplaced earned trees
   (`unplanted` is a mirror of its length) plus unlocked decorations
   (stones 3, flowers 5, bench 10, lanterns 15 earned trees) not placed.
3. **Placement Map** — derived: `trees[]` (`{id, earnedAt, plot, spot,
   x, y, species, plantedAt}`) maps plot/spot → tree id;
   `decorations.placed[]` (`{id, kind, slot, x, y}`) maps decoration
   slot → decoration id. Moving updates position only.

Every earned tree has a **deterministic id** (`tree-<earnedAt>[-index]`)
from its scheduled earning time, so the same tree keeps its identity
across planting, moving, returning to inventory, reloads, and cloud
merge — duplicates are deduped by id and can never mint rewards.

`migrateState(old)` in `app.js` upgrades any older stored object to
`version: 2` without losing trees, streaks, timestamps, journal or
settings: count-only inventories expand into deterministic-id items,
duplicate ids/spots are deduped, and flowers/bench default-place as
the old ambient layers showed them. Edit Mode is a session: nothing
persists until **Confirm**; **Cancel** restores the pre-edit farm.

## Final polish: ambient life, tactile feedback, optional audio
- Ambient: staggered breeze sway (mature trees, tall grass, SVG tufts), occasional falling leaves, 2 drifting butterflies, pond ripples automatically (~22s) and on pond tap. All transform/opacity-only, paused via `body.anim-paused` on `visibilitychange`, disabled under `prefers-reduced-motion`.
- Tactile: tree tap sway+scale bounce, sapling emergence (soil puff → sprout ease-out) on plant, flower tap petal burst, compact unlock toast for new decorations/milestones (seeded silently for existing farms, `unlocksSeen`).
- Audio: ambient wind/water is **off by default** (`state.ambientSound`, Settings toggle); existing mute is the master switch. Web Audio synthesis only, `AudioContext` created/resumed only after an explicit user gesture.
- Performance: the 1s timer tick (`tickCountdown`) updates only countdown/progress/streak text — it never re-renders the SVG farm or inventory. Full renders happen on real state changes.

## State schema v2 + transactional edit buffer
- localStorage key `healingFarmV1`, `state.version=2`. `migrateState(old)` is pure/idempotent: preserves trees, streak timestamps, journal, settings; count-only inventory expands to deterministic-id items; inventory items are `{id, earnedAt, species}` (Oak/Pine/Blossom variety stamped at earning, preserved through plant/return/merge).
- Progression Engine: timestamps only (`streakStart`/`nextTreeAt`, 1 tree/3h); setback resets streak timer only.
- Inventory: unplaced trees + unlocked decorations (Flowers, Bench, Pond, Lanterns, Stones). Pond is a fixed landmark slot (id 8); Settings toggles mirror placement.
- Placement Map: `trees[]` spot->tree id, `decorations.placed[]` slot->decoration id. Edit Mode is transactional: `editSession={committed, draft}`; UI mutates draft, `save()` blocked so storage holds committed; Confirm commits draft in one localStorage write; Cancel discards draft and restores committed.
