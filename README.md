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

Vanilla HTML/CSS/JS. No frameworks, no external APIs. Google Fonts only
(DM Serif Display, Manrope, IBM Plex Sans Arabic) with system fallbacks.

| File | What it does |
|---|---|
| `index.html` | 4 destinations: Farm / Community / Play / More (More = Progress, Daily Growth, Support, Journal, Profile sub-tabs) |
| `styles.css` | Palette (cream `#F5F2E9`, sage `#DDE8D5`, leaf `#78966C`, forest `#354B3A`, beige `#C99A63`), farm scenery, RTL rules |
| `app.js` | State, 3-hour timer, rendering, interactions. Start with the architecture comment at the top |
| `i18n.js` | Every interface text in en/ar/es/fr/pt/de. Add new keys to **every** language |
| `sw.js` | Service worker: offline app shell + font caching. Bump `CACHE` version when files change |
| `manifest.webmanifest` | PWA install metadata + shortcuts |
| `generate-icons.py` | Regenerates `icons/*.png` (run by the Cloudflare build) |

Data lives only on the user's device in `localStorage` (`healingFarmV1`).
No accounts, no server, nothing is sent anywhere. Clearing browser data
removes a user's farm — cloud sync would need a backend (future, needs
owner approval and a privacy design first).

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

## Community (Gathering Grove) & accounts — planned, NOT connected

The Community tab shows the three planned groves (English / Arabic /
Spanish), guidelines, and an honest "not open yet" status. There is
**no simulated chat** — no fake messages, users, or online counts.
The interest button only saves a flag on the user's own device.

To make it real (needs owner approval before connecting anything):

1. **Backend:** Supabase free tier is the planned choice — Auth,
   Postgres, Realtime. Only the public anon key + URL would go in
   `COMMUNITY_CONFIG` in `app.js`; privileged/service keys must never
   be in frontend code.
2. **Data model:** `profiles` (username, avatar, language),
   `groves`, `messages` (with reply-to + reactions), `reports`,
   `blocks`, moderator role. Row Level Security on every table:
   users read/write only what they should; blocked users' messages
   hidden; reporters anonymous to the reported.
3. **Safety:** community guidelines acceptance, report/block in UI,
   moderator review queue, spam rate-limits, no private DMs in v1.
4. **Rollout:** interface shows all three groves from the start, but
   enable **one** language grove first, validate auth, moderation and
   messaging with a small group, then open the other two.
5. **Accounts are optional.** The farm works anonymously with local
   storage forever. An account would unlock cloud sync + community.
   On sign-up, migrate local progress once with an idempotent merge
   (keyed by tree `plantedAt`+spot) so no tree/reward is duplicated
   or lost, and sync conflicts resolve without progress loss.
