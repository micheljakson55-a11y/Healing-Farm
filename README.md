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
- Daily check-in (mood/energy), Today's Growth activities, journal and
  SOS never change the tree timer or balance. Essential support is free
  forever and never conditional on ads or payment.

## How it is built (beginner-friendly, no build step)

Vanilla HTML/CSS/JS. No frameworks, no external APIs. Google Fonts only
(DM Serif Display, Manrope, IBM Plex Sans Arabic) with system fallbacks.

| File | What it does |
|---|---|
| `index.html` | All 5 sections: Farm / Progress / Support / Daily Growth / Profile |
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
