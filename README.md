# Healing Farm PWA

Vanilla HTML/CSS/JS, no build step, no external APIs/fonts/libraries.
Live: https://healingfarm.pages.dev (Cloudflare Pages Direct Upload of healing-farm-pages.zip)

- Core: 1 tree every 3 clean hours, $0.05 virtual/tree, $5 future threshold (virtual, not withdrawable yet).
- Setbacks reset streak only; trees/balance/history preserved. Data in localStorage `healingFarmV1` (device only).
- i18n: en/ar/es/fr/pt/de in i18n.js, auto-detect + manual selector, Arabic RTL.
- Sections: Farm / Progress / Support / Daily Growth / Profile.
- Donation: DONATION_URL constant at top of app.js (placeholder https://ko-fi.com/healingfarm — claim/confirm).
- Reminders: Notification API, no push server. No home-screen widget API for PWAs.
- Healing Farm Plus: interest card only, no payments. Accounts/cloud sync need a backend + approval.
