# Peerpod – IT handover pack (start here)

Prepared 24 December 2026. This is a technical handover pack, not a declaration of legal or production readiness.

## What's in this pack

| Folder | What it is |
|---|---|
| `01-source/peerpod/` | Full source: app (Expo / React Native), server (Node + PostgreSQL), shared safety rules, demo build scripts, website. No `node_modules` – run `npm install`. |
| `02-guides/DEVELOPER-GUIDE.md` | How every feature works and why, local setup, production setup, security notes, known gaps, launch checklist. **Read sections 1, 5, 6, 8 and 9 first.** |
| `02-guides/STORE-SUBMISSION-GUIDE.md` | Step-by-step: accounts, builds, subscriptions, privacy forms, age ratings, review notes, submission. |
| `03-store-listing/` | Store text (name, descriptions, keywords, review notes) and 5 draft screenshots at 1290 × 2796. |
| `04-legal/LEGAL-DOCUMENTS.md` | Links to the six legal documents and what to do with them (they must be online as web pages before submission). |
| `05-brand/` | Logo pack, master SVGs, the original logo (unchanged). |
| `06-website/` | Seven-page static website; still needs approved business/legal details and production publication. |
| `02-guides/LAUNCH-READINESS-CHECKLIST.md` | Current completed, in-progress, pending and deferred launch work. |
| `04-legal/AUSTRALIA-REGULATORY-RESEARCH.md` | Australian regulatory and platform-policy research with authoritative references and known research limitations. |
| `07-demo/` | Browser demo of the whole app (zip of a static site). |

## Order of work

1. **Accounts** (owner must do these – they need the company's legal details): Apple Developer Program (organisation, needs a D-U-N-S number), Google Play Console (organisation account), Expo account, domain + email, hosting in Australia. Full list: STORE-SUBMISSION-GUIDE.md section 1.
2. **Server** – deploy `server/` with PostgreSQL in an Australian region (DEVELOPER-GUIDE 6.1). Fill in `server/.env.example` → `.env`.
3. **Providers** – ID/age check, AI text + image moderation, email (SMTP), subscriptions (e.g. RevenueCat), Stripe for school shop. The server refuses to start in production without the required ones.
4. **App config** – put real API URLs in `eas.json`; set your EAS project ID; confirm the bundle ID `au.com.peerpod.app` is available in both stores.
5. **Website + legal pages live** – the stores require a working privacy policy URL and support URL.
6. **Internal testing** – TestFlight and Google Play internal testing on real phones (Face ID, photos, payments, alerts).
7. **Store submission** – STORE-SUBMISSION-GUIDE.md sections 4–9.

## Store and legal guidance

- Consult [the Australian research report](04-legal/AUSTRALIA-REGULATORY-RESEARCH.md) for the current review, sources, and unresolved legal questions.
- Platform requirements change frequently. Re-check Apple and Google requirements, SDK/build requirements, age-rating forms, target-audience declarations, and privacy disclosures immediately before account setup and submission.
- The app is designed for children aged 10–15, so Google Families and child-safety requirements require careful review. The exact legal and store classification still needs confirmation.

## Honest status

**Implementation evidence:** the repository contains the mobile app, Node/PostgreSQL server, parent/child controls, approved-contact and classroom flows, safety/reporting features, school shop, and subscription logic. Presence of code does not establish production readiness or legal compliance.

**Locally prepared:** client Expo project linkage and Android Firebase config; Expo push-token registration and server dispatch code; SMTP configuration options; website app-download placeholders; launch checklist and Australian research report.

**Not verified:** live push delivery, production email, cPanel hosting, DNS, production database/backups, photo moderation services, iOS APNs, real-device testing, accessibility, security testing, legal clearance, operational safety coverage, or store submission.

The local server test command is currently blocked because PostgreSQL is unavailable on the configured port 5433. See the [launch checklist](02-guides/LAUNCH-READINESS-CHECKLIST.md) for the full status and blockers.

## Placeholders to replace

Search the code for `peerpod.example`, `CHANGE_ME`, `00 000 000 000` (ABN) and `1 Example St` and replace with real values. The legal documents also have placeholders for company name, ABN and address.

## Do not commit

`.env`, Apple `.p8` keys, Android keystores (`.jks`), Google service account JSON. `.gitignore` already excludes the common ones. Let EAS manage signing credentials.
