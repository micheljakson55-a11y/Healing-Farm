# Healing Farm

A cozy, interactive 2D virtual farm for recovery & rebuilding and personal
growth. As you take care of yourself in real life, your farm grows.
Live: https://healingfarm.pages.dev

## Core mechanics (do not break these)

- **1 tree every 3 clean hours**, timestamp-based — closing the app never
  loses progress; earned trees wait until you plant them.
- **$0.05 virtual per tree**, **$5 intended future threshold**. Virtual
  means a symbol of progress, *not real money and not a guaranteed
  payout*. Rewards cannot currently be withdrawn; that only changes if
  genuine, funded payment infrastructure is built. Keep this transparent
  everywhere the balance appears.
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
| `community.js` | Gathering Grove: Supabase auth + English Grove realtime chat, reactions, replies, report/block |
| `i18n.js` | Every interface text in en/ar/es/fr/pt/de. Add new keys to **every** language |
| `sw.js` | Service worker: offline app shell + font caching. Bump `CACHE` version when files change |
| `manifest.webmanifest` | PWA install metadata + shortcuts |
| `generate-icons.py` | Regenerates `icons/*.png` (run by the Cloudflare build) |

Farm data lives only on the user's device in `localStorage`
(`healingFarmV1`) — the farm is fully anonymous, account or not.
Clearing browser data removes a user's farm; cloud sync is a future
step (see below), not implemented yet. Chat data (account email,
username/avatar, messages, reactions, reports, blocks) lives in
Supabase, protected by Row Level Security (authenticated-only).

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

## Community (Gathering Grove) — LIVE, English Grove first

Real chat, no simulation. **English Grove is open**; Arabic and Spanish
groves show "opening soon, after the English Grove is tested" and open
only after auth/moderation/messaging are validated with real people.

- **Backend:** Supabase project `xdlxmcoxzsadyitodjfs`. Tables:
  `profiles(id, username unique, avatar)`,
  `messages(id, grove en/ar/es, user_id, body, reply_to, deleted, created_at)`,
  `reactions(message_id, user_id, emoji)`,
  `reports(reporter_id, message_id, reason)`,
  `blocks(blocker_id, blocked_id)`. RLS is authenticated-only;
  Realtime is on for `messages` + `reactions`.
- **Keys:** only the public **publishable** key is in `community.js`
  (safe in frontend code because RLS enforces access). A secret /
  service-role key must **never** be added to frontend code.
- **Accounts are optional.** Farm, games, SOS work anonymously.
  Email+password account → choose username + avatar emoji → chat.
  Session persists on the device; sign out is in the chat header.
- **Chat features:** last 100 messages, realtime updates, replies,
  emoji reactions (tap to toggle), delete own message (soft delete),
  report message, block user (their messages hidden for you + recorded),
  timestamps, spam guard (max 500 chars, min 2s between messages,
  duplicate guard). No private DMs.
- **Moderation (owner):** review `reports` in the Supabase dashboard
  (Table Editor → reports, join `messages` by `message_id`); soft-delete
  a message by setting `messages.deleted = true`; remove/ban a user via
  Authentication → Users. There is no in-app admin UI yet.
- **⚠️ Owner setup still needed in Supabase dashboard:**
  Authentication → URL Configuration → set Site URL to
  `https://healingfarm.pages.dev` and add it (plus
  `https://healingfarm.pages.dev/**`) to Redirect URLs, so email
  confirmation links return to the site. If email confirmation is ON
  (Authentication → Providers → Email), new users must confirm by email
  before signing in — the app shows a "check your email" state for this.
- **Cloud sync:** NOT implemented — there is no farm table yet, and the
  UI does not pretend otherwise. Next step: add a `farm_snapshots`
  table (user_id, state jsonb, updated_at, RLS owner-only), offer
  "save farm to account" on login, and merge idempotently (keyed by
  tree plantedAt+spot) so no tree/reward is duplicated or lost.
- **Opening Arabic/Spanish:** change the grove gating in
  `community.js`/`index.html` once English Grove moderation is proven;
  messages already carry a `grove` column (`ar`/`es` ready).
