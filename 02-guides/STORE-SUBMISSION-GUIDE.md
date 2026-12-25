# Peerpod – App Store and Google Play submission guide

App: **Peerpod** · Bundle ID / package: **au.com.peerpod.app** · Version 1.0.0 · Expo SDK 58 (React Native 0.88)
Store rules checked November 2026. Store forms change often – if a question below doesn't match the screen, answer from the facts in section 5.

> **Draft only:** This guide contains unverified pricing, account, legal, data-practice, and feature assumptions. Do not copy answers into App Store Connect or Play Console without checking the current official requirements and matching them to the production build. See [the Australian research report](../04-legal/AUSTRALIA-REGULATORY-RESEARCH.md) and [launch checklist](LAUNCH-READINESS-CHECKLIST.md). Provider-account work and cost verification are deferred at the user's direction.

---

## 1. Accounts and things you need first

| Item | Who | Notes |
|---|---|---|
| Apple Developer Program – **Organisation** | Owner | Confirm current organization eligibility, D-U-N-S/legal-entity requirements, fees and verification directly with Apple before registration. |
| Google Play Console – **Organisation** account | Owner | Confirm current organization eligibility, identity/business verification and fees directly with Google before registration. Account-testing requirements can vary; verify the current Play Console rules. |
| Expo account + EAS | IT | Free tier works; paid tier gives faster builds. |
| Domain, email (support@, privacy@, safety@) | Owner/IT | Store listings need a support URL, privacy policy URL and contact email. |
| Hosting in Australia | IT | Server + PostgreSQL 16 (e.g. AWS Sydney). See DEVELOPER-GUIDE 6.1. |
| Apple Paid Apps agreement, bank and tax details | Owner | Required before subscriptions can be sold. |
| Google Payments profile (merchant) | Owner | Required before subscriptions can be sold. |
| Subscription service (e.g. RevenueCat) | IT | Validates receipts and calls the server webhook. |
| ID/age provider, AI moderation, SMTP, Stripe | Owner signs, IT connects | See DEVELOPER-GUIDE section 5. |

## 2. Build requirements (checked)

- **Apple:** since 28 April 2026, uploads must be built with **Xcode 26 / iOS 26 SDK**. EAS's current macOS images do this; don't pin an old image in `eas.json`.
- **Google:** since 31 August 2026, new apps and updates must **target API 36 (Android 16)**. Expo SDK 58 targets this by default – confirm in the build log or with `npx expo config --type prebuild`.
- Android App Bundle (`.aab`) is required for Google Play; EAS production builds produce it.

## 3. Set up the project

```bash
cd 01-source/peerpod
npm install
npm install -g eas-cli
eas login
eas init                      # adds your EAS projectId to app.json
```

Edit before building:
- `eas.json` → `EXPO_PUBLIC_API_URL` for `preview` (staging) and `production` (live API).
- `app.json` → add the splash plugin (see DEVELOPER-GUIDE section 8), confirm `version` 1.0.0.
- Replace placeholders: search for `peerpod.example`, `CHANGE_ME`.
- Wire the purchase SDK in `src/lib/billing.ts` (the file explains where). The app cannot pass review without working purchases.

Signing: let EAS create and store the iOS certificates/profiles and the Android upload keystore (`eas credentials`). Back up the Android keystore details somewhere safe – losing it blocks updates (Play App Signing reduces this risk; leave it on).

## 4. Build and test

```bash
eas build --platform all --profile preview      # internal test builds (staging server)
eas build --platform all --profile production   # store builds
eas submit --platform ios --latest              # uploads to App Store Connect / TestFlight
eas submit --platform android --latest          # uploads to Google Play (internal testing track first)
```

For `eas submit` to Google Play you need a Google Cloud service-account JSON with Play Console access; the very first Android upload may need to be done by hand in Play Console.

Test on real phones before submitting: parent sign-up, ID check, Face ID unlock and password fallback, adding a child, friend approval, a held message and the parent alert, photo send, class join, school shop checkout (Stripe test mode), subscription purchase, cancel and restore, account deletion.

## 5. Facts for every store form (use these answers)

**Who uses it:** parents (18+), teachers (18+) and children 10–15 whose accounts are created by a verified parent.

**Draft data inventory only — do not submit as a store declaration without auditing the production build, all SDKs, and provider contracts:**

| Data | Whose | Why |
|---|---|---|
| Name, email, mobile | Parent, teacher | Account, safety alerts, receipts |
| ID check result and provider reference | Parent | Verification status. The selected provider may separately process or retain identity documents, selfies or biometric information; confirm its actual data practices and disclosures. |
| Child first name, year of birth, school/class | Child | Account and classroom |
| Messages and homework; photo sharing is not available until required safety services are configured and tested | Child, teacher | App function and safety controls |
| Purchase history | Parent | Subscription and school shop |
| User ID, device sign-in records | All | Security (new-device alerts, sign-out all phones) |

**Current code/config review:** no analytics or advertising SDK is currently identified in the app source. Re-check the release build and provider SDKs; confirm any permissions, device identifiers, payment data and off-device processing before completing store forms.

**Security and residency:** HTTPS must be verified on the live deployment. Production and provider data locations are unconfirmed. The app includes export/deletion flows; validate their production behavior, retained safety records and backup deletion limits.

**Content:** the product is designed around parent-approved contacts and classes, with built-in message checks and report/block controls. Automated checks are not complete protection. Photo sharing must remain unavailable until required image moderation and known-abuse matching are tested. Legal classification under Australian under-16 rules is unresolved.

## 6. Apple – App Store Connect

1. **New app:** name Peerpod, primary language English (Australia), bundle ID au.com.peerpod.app, SKU `peerpod-ios`.
2. **Category:** primary **Education**. Recommendation: **do not opt into the Kids Category** for version 1 – it adds strict rules (no links out, no purchases without a parental gate on every one) that conflict with teacher and parent areas. Revisit later.
3. **Age rating:** answer the new questionnaire from section 5. Key answers: user-generated content and messaging **yes**; **moderated** and limited to approved contacts; parental controls **yes**; age assurance **yes** (parent ID check). Accept the rating Apple calculates and note it in the release log; the Terms say kids 10–15 use it with parent consent.
4. **App Privacy** ("nutrition label"): enter the data types in section 5 as *Data Linked to You*, purposes *App Functionality* (and *Account Management*), **no tracking**.
5. **Subscriptions:** create a subscription group "Peerpod Family" with:
   - Product IDs are listed in project configuration, but pricing, trial length and renewal terms are not approved or verified.
   - Do not activate subscriptions or publish prices until the client approves the commercial terms and legal review is complete.
   Add display names, descriptions and a review screenshot of the paywall for each. Submit them **with** the first app version.
6. **Sign in with Apple:** not required – the app uses only its own email accounts, no Google/Facebook login.
7. **Account deletion:** required by Apple; built (Account → Delete account). Mention it in the review notes.
8. **Encryption:** `ITSAppUsesNonExemptEncryption` is already `false` in `app.json` (HTTPS only).
9. **URLs:** support URL, privacy policy URL (must be live), marketing URL (website).
10. **Review information:** contact name, phone, email, and demo accounts (section 8). Paste the review notes from `03-store-listing/STORE-LISTING.md`.
11. **Screenshots:** 6.9-inch iPhone set required (1320 × 2868 or 1290 × 2796 accepted). Drafts at 1290 × 2796 are in `03-store-listing/screenshots-draft/`. iPad screenshots are needed because `supportsTablet` is true – either add iPad screenshots or set `supportsTablet` to false for version 1.

## 7. Google – Play Console

1. **Create app:** name Peerpod, default language English (Australia), App, Free (with in-app purchases).
2. **App content** section – complete every item:
   - **Privacy policy** URL.
   - **App access:** "All or some functionality is restricted" → give the review demo accounts (section 8).
   - **Ads:** No ads.
   - **Content rating** (IARC questionnaire): category Communication/Social or Education per the form; users can interact/exchange content **yes**, moderated; shares location **no**; digital purchases **yes**.
   - **Target audience and content:** select **9–12, 13–15** and **18 and over** (parents and teachers). This puts the app under the **Families policy**. Requirements we meet: no precise location; no anonymous chat with strangers; adult (parent) action required before a child can talk to anyone or share information; no ad SDKs; children's data handled under the policy. Answer "Does your app unintentionally appeal to children" – not applicable, it's designed for them.
   - **Data safety:** from section 5. Data encrypted in transit: yes. Users can request deletion: yes (in app, plus web URL – use the privacy policy's deletion section or a support page).
   - **Government app:** no. **Financial features:** no (Stripe shop payments are to schools for real-world items). **Health:** no.
3. **Monetisation → Subscriptions:** configure product IDs only after the client approves pricing, trial and renewal terms. None of those commercial terms are confirmed in this guide.
4. **Store listing:** text from STORE-LISTING.md; icon 512 × 512 PNG (`05-brand/`); feature graphic 1024 × 500 (needs making from the brand files); 2–8 phone screenshots (drafts provided).
5. **Testing:** upload to **Internal testing** first, then **Closed testing**, then **Production**. Expect a longer review for a Families app.

## 8. Demo accounts for reviewers (must exist on the live server)

Reviewers can't pass a real ID check. Before submitting:
1. On the **production** server, sign up a parent `review@yourdomain` in the app.
2. Mark that parent verified directly in the database (only for this account):
   ```sql
   UPDATE parents SET idv_status='verified', idv_ref='app-review', idv_verified_at=now()
   WHERE email='review@yourdomain';
   ```
3. Finish setup in the app: add two children, then mark their age checks passed (only these accounts):
   ```sql
   UPDATE children SET age_check_status='passed', age_check_ref='app-review'
   WHERE parent_id=(SELECT id FROM parents WHERE email='review@yourdomain');
   ```
   Name the children e.g. "Review Kid A" and "Review Kid B". Then make them friends, create a teacher account and class if you want the classroom reviewed (teachers need approval in the safety console).
4. Give reviewers: parent email + password (the password also unlocks the parent area when Face ID isn't available), and the child phone set-up codes (made in the parent app under the child). Write the steps in the review notes.
5. Check the child accounts don't hit an age re-check before the review (see DEVELOPER-GUIDE 3.17) and keep the accounts out of any reports.

## 9. Common rejection risks and how we've handled them

| Risk | Status |
|---|---|
| Purchases not working / not using in-app purchase for digital subscription | Must wire the billing SDK (section 3). Family plans **must** use Apple/Google billing. School shop items must stay real-world (excursions, uniforms, events) – those may use Stripe. |
| No account deletion | Built. |
| Broken links (privacy, support) | Make the website and legal pages live first. |
| User-generated-content safety (Apple guideline 1.2) | Code includes report/block and built-in message checks. Do not claim a production contact, response SLA or staffed safety operation until the team, contacts and operational process are confirmed. |
| Families policy (Google) | Built to policy; no ad SDKs. Don't add analytics SDKs without checking Google's Families list. |
| Demo account doesn't work | Test the demo accounts on a fresh install the day you submit. |
| iPad screenshots missing | Add them or turn off tablet support. |

## 10. After approval

- Release manually (not automatically) so the safety team is on duty at launch.
- Staged rollout on Google Play (e.g. 10% → 50% → 100%).
- Updates: `eas build` + `eas submit` again; JavaScript-only fixes can go out with `eas update` (EAS Update) once configured, but safety-rule changes on the server need no app update.
