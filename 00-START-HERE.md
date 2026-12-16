# Peerpod – IT handover pack (start here)

Prepared 28 November 2026. Everything needed to build Peerpod, run the server and submit the app to the Apple App Store and Google Play.

## What's in this pack

| Folder | What it is |
|---|---|
| `01-source/peerpod/` | Full source: app (Expo / React Native), server (Node + PostgreSQL), shared safety rules, demo build scripts, website. No `node_modules` – run `npm install`. |
| `02-guides/DEVELOPER-GUIDE.md` | How every feature works and why, local setup, production setup, security notes, known gaps, launch checklist. **Read sections 1, 5, 6, 8 and 9 first.** |
| `02-guides/STORE-SUBMISSION-GUIDE.md` | Step-by-step: accounts, builds, subscriptions, privacy forms, age ratings, review notes, submission. |
| `03-store-listing/` | Store text (name, descriptions, keywords, review notes) and 5 draft screenshots at 1290 × 2796. |
| `04-legal/LEGAL-DOCUMENTS.md` | Links to the six legal documents and what to do with them (they must be online as web pages before submission). |
| `05-brand/` | Logo pack, master SVGs, the original logo (unchanged). |
| `06-website/` | Public website (2 pages) ready to host. |
| `07-demo/` | Browser demo of the whole app (zip of a static site). |

## Order of work

1. **Accounts** (owner must do these – they need the company's legal details): Apple Developer Program (organisation, needs a D-U-N-S number), Google Play Console (organisation account), Expo account, domain + email, hosting in Australia. Full list: STORE-SUBMISSION-GUIDE.md section 1.
2. **Server** – deploy `server/` with PostgreSQL in an Australian region (DEVELOPER-GUIDE 6.1). Fill in `server/.env.example` → `.env`.
3. **Providers** – ID/age check, AI text + image moderation, email (SMTP), subscriptions (e.g. RevenueCat), Stripe for school shop. The server refuses to start in production without the required ones.
4. **App config** – put real API URLs in `eas.json`; set your EAS project ID; confirm the bundle ID `au.com.peerpod.app` is available in both stores.
5. **Website + legal pages live** – the stores require a working privacy policy URL and support URL.
6. **Internal testing** – TestFlight and Google Play internal testing on real phones (Face ID, photos, payments, alerts).
7. **Store submission** – STORE-SUBMISSION-GUIDE.md sections 4–9.

## Store rules checked for this pack (November 2026)

- **Google Play:** new apps and updates must target **Android 16 (API 36)** since 31 August 2026.
- **Apple:** uploads must be built with **Xcode 26 / iOS 26 SDK** since 28 April 2026.
- **Apple age ratings** now use 4+, 9+, 13+, 16+, 18+, with new questions (messaging, parental controls, age assurance). Answer them fresh.
- **Google Families policy** applies because the app targets under-13s.
- The project uses **Expo SDK 58**, which meets both build requirements when built with EAS's current build images.

## Honest status

**Built and tested (automated tests pass):** parent sign-up with ID check hooks, Face ID lock, child accounts, parent-approved friends, moderation before delivery (with abbreviations, put-downs, grooming signs, personal details), parent alerts, classroom, school shop, Learning Library, partner offers, subscriptions logic, safety console, risk-based age re-checks, account deletion, data export.

**Not done – must be done before launch** (details in DEVELOPER-GUIDE section 8):
- Push notifications (alerts currently by email and in the app).
- Real in-app purchase SDK wiring (product IDs are set; the purchase call is a stub).
- Real ID/age provider, AI moderation and grooming-detection providers (adapters exist; accounts needed).
- Daily time limit enforcement, splash screen plugin, lint, accessibility audit.
- Website legal pages and waitlist form.
- Real-device testing, penetration test, pilot with 1–2 schools.

**Not IT work, but blocks launch:** lawyer review of all legal documents, 24/7 safety team with Working With Children checks, Privacy Impact Assessment, eSafety self-assessment, trademark filing.

## Placeholders to replace

Search the code for `peerpod.example`, `CHANGE_ME`, `00 000 000 000` (ABN) and `1 Example St` and replace with real values. The legal documents also have placeholders for company name, ABN and address.

## Do not commit

`.env`, Apple `.p8` keys, Android keystores (`.jks`), Google service account JSON. `.gitignore` already excludes the common ones. Let EAS manage signing credentials.
