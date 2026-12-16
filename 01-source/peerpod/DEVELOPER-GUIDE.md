# Peerpod – Developer & IT Guide

Peerpod is a safe chat-and-learning app for Australian children aged 10–15. Parents set up every account, every message is checked **before** it is delivered, and the app is built around school learning rather than a social feed.

This guide explains **what every part does, why it exists, and where the code is**, then how to run, deploy and launch it.

---

## 1. Why the app is shaped this way (read first)

Australia's **social media minimum age law** (Online Safety Act, in force 10 Dec 2025) requires "age-restricted social media platforms" to stop under-16s having accounts. **Parental consent does not override this.** Services whose main purpose is **messaging, education or health** are excluded under the Online Safety (Age-Restricted Social Media Platforms) Rules 2025, but eSafety warns that messaging apps with social-media-style features can still be caught.

So Peerpod deliberately has **no** public feed, posts, followers, likes, recommendations, stranger search, infinite scroll or ads. **Do not add these without a fresh legal opinion.** Every "missing" feature below is missing on purpose.

Other laws the design follows:

- **Privacy Act 1988 and the Children's Online Privacy Code** (to be registered by 10 Dec 2026): collect minimal data, high privacy by default, no ad targeting.
- **Spam Act 2003**: marketing emails only with opt-in consent, sender identification and a working unsubscribe.
- **Advertising codes for children**: no advertising to children and no "pester power".
- **Australian Consumer Law**: clear subscription terms and renewal reminders.
- **COPPA (US)**: relevant if the app launches in the US. The parent-consent design is built to meet it.

None of this is legal advice. A lawyer must sign off before launch (see section 9).

---

## 2. How it fits together

```
 iPhone / Android app (Expo, React Native)        Safety team
   ├─ Parent mode                                  └─ Web console  /console
   ├─ Child mode (phone signed in by parent)
   └─ Teacher mode (also runs in a web browser)
            │  HTTPS JSON API + WebSocket (/realtime)
            ▼
 Peerpod server (Node.js 22 + Express)  ──►  PostgreSQL (hosted in Australia)
   ├─ Pre-delivery moderation (/shared/moderation.ts + AI classifiers)
   ├─ Email outbox (SMTP)
   └─ Webhooks in:  ID/age-check provider · subscription billing service
```

| Folder | What it is |
|---|---|
| `App.tsx`, `src/` | The phone app (one codebase for iOS, Android and web) |
| `src/api/` | API client, secure sign-in storage, live updates |
| `src/screens/` | Auth, ParentSetup, ParentHome, ChildHome, ChatScreen, TeacherHome |
| `shared/moderation.ts` | Message-checking rules used by **both** app and server |
| `server/src/` | The API server |
| `server/src/schema.sql` | Database tables (with comments explaining each) |
| `server/src/messaging.ts` | The core send-and-check pipeline |
| `server/src/routes/` | API endpoints by user type |
| `server/src/console.html` | Safety team console |
| `server/test/api.test.ts` | 16 end-to-end tests against a real database |

---

## 3. Every feature: what it does and why

### 3.1 Parent sign-up and verification

| Feature | What it does | Why | Code |
|---|---|---|---|
| Parent account | Name, email, mobile, password (10+ chars, scrypt-hashed) | A responsible adult owns every child account | `routes/parents.ts` `/register` |
| Email confirmation | 6-digit code, 30-minute expiry | Safety alerts must reach a real inbox | `/verify-email` |
| Adult ID check | Parent is sent to an accredited provider (Digital ID, or licence/passport + live selfie). The provider returns only pass/fail and a reference | Proves an adult set the account up. **We never store ID documents or selfies**, which removes a major data-breach risk | `providers/idv.ts`, `/verification/start`, `/webhooks/idv` |
| Learning-offers opt-in | Off by default; can be switched on at sign-up or later | Spam Act: marketing needs consent | `parents.offers_opt_in` |
| Timezone | Saved from the phone | Quiet hours work in local time | `parents.timezone` |

### 3.2 Children

| Feature | What it does | Why | Code |
|---|---|---|---|
| Ages 10–15 only | Server rejects other birth years | The product and its legal position are built for this age range | `services.ts` `MIN_AGE/MAX_AGE` |
| Guardian declaration | Parent must confirm they're the parent or legal guardian | Consent comes from the right person | `/children` (`guardianConfirmed: true`) |
| Face age check | Provider estimates the child is under 16; the image is deleted by the provider | Stops adults posing as children | `/children/:id/age-check/start`, webhook |
| Minimal profile | First name and avatar only; no photo, surname or school shown | Data minimisation and child safety | `children` table |
| Phone pairing code | Parent generates an 8-character, single-use code (15 minutes) and the child types it on their phone | Kids never need a password or email; the parent controls which devices are signed in | `/pairing-code`, `/child/pair` |
| Sign out devices | Parent can sign out all of a child's phones | Lost or shared phones | `/sign-out-devices` |
| Quiet hours | Friend and group chats are off overnight (class chats stay open) | Sleep and wellbeing | `messaging.ts` `assertCanPost` |
| Daily time limit | Stored per child | Screen-time control. **Not yet enforced; see section 8** | `children.daily_limit_mins` |

### 3.3 Friends and chats

| Feature | What it does | Why | Code |
|---|---|---|---|
| Friend codes | Each child has a code to show a friend in person | No stranger search or "people you may know" (recommender features can bring the app under the age law) | `children.invite_code`, `/child/friends` |
| Two-parent approval | A friendship only activates when **both** families approve | Neither family can be overruled; stops grooming via friend requests | `/parent/approvals` |
| Friend (1-to-1) chat | Created automatically when approved | Core messaging | `chats` kind `friend` |
| Group chats | Only with approved friends, max 30 people | Small, known groups, which limits pile-on bullying | `/child/groups` |
| Class chats | One per class; teacher plus enrolled students; visible to teacher and parents | Learning, with no private teacher–student channel | `chats` kind `class` |
| Photos | Up to 5 MB; checked before delivery; served only to chat members | Photo sharing is expected; image abuse is the biggest risk | `chats.ts`, `classifiers.ts` |
| Report a message | Press and hold a message; opens a case and tells the parent | Kids need a simple way to flag things | `/messages/:id/report` |
| Live updates | WebSocket pushes "something changed" events | Messages and alerts appear instantly | `realtime.ts`, `useRealtime` |
| No disappearing messages | Messages are kept (see retention) | Moderation and parent review need a record | by design |

### 3.4 Pre-delivery moderation (the core safety promise)

Every message goes through `server/src/messaging.ts › sendMessage` **before anyone receives it**:

1. **Built-in rules** (`shared/moderation.ts`): normalises tricks (`sh1t`, `shiiiit`, `k1ll`), joins spaced or dotted letters (`s t f u`, `w.t.f`), then matches tiered patterns.
2. **AI text classifier** (optional; `TEXT_CLASSIFIER_URL`): runs only when the rules let a message through, to catch context and new slang.
3. **Image classifier** (`IMAGE_CLASSIFIER_URL`): nudity, violence, and hash-matching against known child-abuse material. **In production, photos are refused if this isn't configured.**

| Tier | Examples | What happens instantly | Then |
|---|---|---|---|
| Critical | Nudity, grooming ("send me a pic", "don't tell your mum"), known abuse material | Not delivered; sender **suspended**; both families alerted by email + app | Human review **within 1 hour**; report to police where required |
| High | Hate speech, threats ("kys") | Same as critical | Review within 24 hours |
| Stop | Aggressive abbreviations (stfu, gtfo, fu, idgaf…) | Not delivered; sender's messaging **stopped** until their parent reviews and unlocks with Face ID | The other child's parent can **report** it, so the sender must delete it and apologise (section 3.14) |
| Medium | Swearing, insults, mild abbreviations (wtf, lmao, af…) | Delivered with words masked (`s•••`); sender gets a strike | **3 strikes in 30 days** → suspension + parent alert |
| Support | Self-harm or suicide talk | Delivered **with Kids Helpline shown**; sender is **not** punished | Wellbeing alert to parent; urgent 1-hour case |

Other rules:

- Recipients see only a placeholder ("A message from Jake was blocked. You did nothing wrong.").
- Parents can read the **text** of a blocked message about their own child. **Blocked photos are never shown to parents or attached to emails**, because forwarding sexual images of minors can itself be an offence.
- Suspension happens first and a human confirms before any permanent ban. Automated filters make mistakes, so a single false match shouldn't permanently ban an innocent child.
- Blocked and reported messages are marked `held` and are kept as evidence, even after retention or account deletion.

### 3.5 Parent alerts

| Feature | What it does | Why |
|---|---|---|
| In-app alert feed | Every safety, wellbeing, approval and account event | One place to see everything |
| Email alerts | Safety and wellbeing alerts are emailed straight away. Emails go through an outbox table, so a mail outage never loses an alert | Parents asked for email; the outbox gives an audit trail |
| No content in emails | Emails describe what happened, never the content | Legal and safety reasons (see above) |
| Block a friend for good | One tap from the Family tab | Parents have the final say |

### 3.6 Teachers and classes

| Feature | What it does | Why | Code |
|---|---|---|---|
| Teacher sign-up | Name, school email, state registration number, school, and a principal or office email | Teachers get access to children, so they must be real, registered and employed | `routes/teachers.ts` |
| Two-step approval | Peerpod staff check the state teacher register **and** get the school's confirmation (an email goes to the school automatically) | Registration includes criminal history screening; school confirmation proves employment | `/admin/teachers/:id` |
| Classes | Teacher creates a class and gets a 6-character join code; **parents** enrol their child with it | Parents control which classes their child joins | `/teacher/classes`, `/parent/children/:id/classes` |
| Class posts | Lessons, assignments (with due date), announcements; kids tick off assignments | The education purpose that supports the legal exclusion | `class_posts`, `post_done` |
| Roster | Teacher sees first names and avatars only | Data minimisation | `/teacher/classes/:id` |
| No private teacher–student chat | Teachers can only post to the whole class | Child-safe standards; grooming prevention | `assertCanPost` |
| Teacher moderation | Teacher messages pass through the same checks; a blocked teacher is suspended | Same rules for every adult | `messaging.ts` |

### 3.7 Learning Library and partner offers (revenue)

| Feature | What it does | Why |
|---|---|---|
| Verified publishers | Peerpod records each publisher's ABN and contact, and verifies them before anything is listed | Only real, accountable education businesses |
| Library items | Books and courses with price, year level and subject; approved by Peerpod | Curated quality |
| Teacher assignment | Only a **teacher** can put a resource in front of students | Children aren't advertised to |
| Child view | Children see title, subject and "From Ms Nguyen". **No price, no buy button** | Advertising rules for children |
| "Let my parent know" | Child taps once and the parent gets a note in the app. Works **only** for teacher-assigned items | Lets learning reach home without "pester power" marketing |
| Parent Library | Parents browse everything with prices, labelled "Paid partner" | Clear disclosure |
| Learning offers | Publishers pay a plan; Peerpod sends their offer to **opted-in** parents (filtered by estimated year level) or teachers. Publishers get **counts only**, never names or emails | Spam Act and Privacy Act (APP 7) |
| Monthly caps | Starter 1, Growth 3, School Partner 3 offers a month (`OFFER_CAPS`) | Stops offers turning into spam |
| One-click unsubscribe | Link in every offer email | Spam Act requirement |

### 3.8 Family subscription

| Feature | What it does | Why |
|---|---|---|
| Plans | $4.99/month or $49/year, 14-day free trial (set the trial in App Store Connect / Play Console) | Covers moderation and ID-check costs without ads |
| Store billing | Apple and Google handle payment, GST and renewals | Required for digital subscriptions sold in apps |
| Webhook | Billing service → `/webhooks/subscriptions` turns access on or off | The server is the source of truth |
| Renewal reminder | Peerpod emails 7 days before every renewal, once per period | Australian Consumer Law good practice |
| Expiry | When a plan ends, children can still read but can't send or add friends | Fair lockout without deleting anything |

### 3.9 Privacy and data rights

| Feature | What it does |
|---|---|
| Export | Parent downloads all family data as JSON |
| Delete child or account | Removes accounts, messages and photos (except evidence held for an open safety case) and signs out devices |
| Retention | Messages are deleted after 365 days unless held (`MESSAGE_RETENTION_DAYS`) |
| Audit log | Key actions recorded (`audit_log`) |
| Secure tokens | Phone sign-in stored in Keychain (iOS) / Keystore (Android); the server stores only hashes |
| No tracking | No analytics, ad IDs or third-party SDKs that profile children |

### 3.10 Classroom: hand-ins, quizzes, marks

| Feature | What it does | Why |
|---|---|---|
| Assignments with hand-ins | Student types an answer and/or adds a photo; can change it until marked | Real coursework strengthens the **education** purpose |
| Safety check on homework | Same rules as messages; unsafe work is refused and the parent alerted; nude/violent photos are kept as evidence and never shown | Homework is another way to send content |
| Teacher marking | Mark (e.g. `8/10`) + written feedback, which is itself safety-checked | Same rules for every adult |
| Quizzes | Multiple choice, marked instantly, **one attempt**; answers are **never sent to the phone** until the quiz is done | Stops cheating by inspecting the app |
| Lessons | Student ticks "done"; progress bar per class | Shows progress without rankings |
| Parent homework view | To do / overdue / handed in / marked, plus feedback | Parents asked to see schoolwork |
| **Privacy rule** | Work, marks and feedback are visible **only** to the student, their parents and the class teacher. No leaderboards, likes or comments on others' work | Privacy Act / Children's Online Privacy Code, and avoids social-media features |

Code: `server/src/routes/classroom.ts`, `src/screens/ChildLearn.tsx`, `TeacherHome.tsx`, `ParentSchool.tsx`.

### 3.11 School shop and payments

| Feature | What it does | Why |
|---|---|---|
| School is the seller | Each school connects its **own Stripe account**; money goes straight to the school; Peerpod charges schools nothing (keep `PLATFORM_FEE_PERCENT=0`) | Peerpod never holds school money |
| Shop staff | Peerpod marks authorised staff as shop managers (at the school's written request) | Only the school runs its shop |
| Shop switch-on | Needs the school's ABN (shown on receipts) | Tax invoice details |
| Items | Uniforms (sizes), stationery, excursions, camps, events, books, canteen (**allergens required**) | Covers what schools sell |
| "Your school needs" | Items marked *required* show to students **without prices**; the student can tap "Let my parent know" | Lets kids pass on real school needs without "pester power" marketing |
| Parent shop | Only in the parent app; pay with **Face ID**; Stripe Checkout (card, Apple Pay, Google Pay) | Parents buy, children don't |
| Receipts and updates | Email receipt with school name, ABN and items; "ready to collect" and refund emails | Consumer law |
| Staff orders | Paid → ready → collected, or refund (refunds go back through Stripe) | Order fulfilment |

Physical goods and real-world services generally don't have to use Apple/Google in-app purchase. **Re-check current App Store and Google Play rules before launch.** The Stripe calls follow Stripe's documented REST API; verify them against Stripe's current docs when you connect your account. Code: `server/src/routes/shop.ts`, `providers/payments.ts`, `src/screens/ParentSchool.tsx`, `TeacherShop.tsx`.

### 3.12 Face ID for parents

| Feature | What it does | Why |
|---|---|---|
| App lock | Face ID / fingerprint every time the parent app opens | Only the parent sees alerts and pays |
| Sensitive actions | Approving friends, unlocking a child, signing in a child's phone, paying, deleting the account | Stops a child doing these on a parent's phone |
| Device biometrics | Uses the phone's own Face ID or fingerprint (`expo-local-authentication`); **no selfies or face data reach Peerpod** | Biometric data is sensitive information under the Privacy Act |
| Fallback | Parent password, checked by the server (`/parent/confirm-password`) | For phones without Face ID, and the web |

Note: the server trusts the app's Face ID result, because the face check happens on the device. Everything a parent does still needs their signed-in session. Code: `src/lib/parentLock.tsx`.

### 3.13 Safety tiers: put-downs, blame, abbreviations (updated Nov 2026)

All rules are in `shared/moderation.ts` (72 tests in `shared/moderation.test.ts`). The first matching rule wins, most serious first.

| Tier | Examples | What happens |
|---|---|---|
| **Block + suspend** | Telling someone to hurt themselves (`kys`, "unalive yourself", "nobody would miss you", "the world would be better without you"), threats, hate speech, sexual content (`dtf`, `nudes`…), grooming | Not delivered; sender suspended; both families alerted; safety team reviews |
| **Stop + parent review** | Put-downs that attack someone's worth ("you're worthless", "ur so dumb", "nobody likes you", "everyone hates you", "you have no friends", "i hate you", `ihy`, "ugly af"); rude abbreviations (stfu, gtfo, foad, idgaf…) | Not delivered; sender's messaging stopped until their parent reviews (section 3.14); the other parent can require delete + apology |
| **Protect** (`protect`) | Personal details, other apps, links, secrets and meet-ups: "where do you live", "what school do you go to", "add me on snap", phone numbers, street addresses, links, @handles, "meet me at…", "come to my house", "delete this chat", "turn on your location" | Not delivered; the child sees why; both families told (once a day per pair); +3 warning-sign points. Teachers may share links and school details with their class |
| **Think again** (`rethink`) | Blame games and unkind digs ("it's all your fault", "you ruined everything", "because of you we lost", "you suck", "ur so annoying", "who asked", "don't sit with us", "loser") | Nothing is sent. The app asks the child to change it. **Send anyway** delivers it and counts as a warning (3 warnings in 30 days pauses the account and alerts the parent) |
| **Hide + warning** | Swearing and mild abbreviations (wtf, lmao, af…) | Delivered with the word hidden; counts as a warning |
| **Support** | Self-harm, and a child putting **themselves** down ("I'm worthless", "I hate myself", "nobody likes me") | Delivered with Kids Helpline; parent gets a wellbeing alert; never a penalty |
| **New abbreviation** | Textspeak with no vowels that isn't on any list (e.g. a new insult code) | Delivered; the sender's parent is told the word once; the word goes to the safety console's **New words** queue |
| **Allowed** | lol, idk, brb, btw, tbh, ngl, smh, rn, fr, gg, lmk, hw, tmrw… (`SAFE_ABBREVIATIONS`) | Never flagged |

**Keeping up with new slang:** in the safety console, **New words** lists unknown abbreviations by how many children used them, with one example message. Choose Fine / Think again / Hide / Stop / Block, and the rule applies to every message from then on (`term_rules` table, `applyTermRules` in `messaging.ts`), with no app update needed. You can also type in a word you've heard about.

**Limits (be honest with schools):** the new-abbreviation check only spots vowel-free textspeak; new slang that looks like a normal word (e.g. "sus") is only caught once the safety team adds it, a child reports it, or the AI classifier flags it. Sarcasm and context are beyond word rules; that is what the AI classifier (section 5) and reports are for. Over-blocking is deliberately limited: "ur ugly jumper is cool", "your fat cat is cute" and "it's my fault we lost" are allowed (tested).

Homework hand-ins and teacher feedback use the same rules: put-downs and rude abbreviations in homework are stopped and the parent told; teacher feedback must pass every rule.

### 3.14 Stop, review, report, apologise

1. **Stopped:** the message isn't delivered (the friend sees "A message was stopped"). The sender can't message, add friends or make groups. Their parent gets an alert showing exactly what was sent.
2. **Parent review:** the sender's parent taps **Reviewed – unlock with Face ID** in Family.
3. **Report:** the other child's parent gets a **Report** button. Once reported, the sender stays stopped until they:
   - **delete** the message (it disappears from the chat; it's kept privately as evidence), and
   - send an **apology** that says sorry and passes the safety check.

   Unlocking by the sender's own parent does **not** skip the apology.
4. **Both parents are told** when the apology is sent. Teachers who use rude abbreviations are blocked and suspended instead (adults don't get the apology route).

Code: `server/src/routes/holds.ts`, `conduct_holds` table, `HoldSteps` in `ChildHome.tsx`.

### 3.15 Safety console (`https://your-server/console`)

- **Review queue:** cases sorted by deadline, overdue cases highlighted, and the message text shown. Flagged photos are blurred until clicked, and known-abuse matches are **never displayed**. Choose **Confirm breach**, which bans the account and blocks its friendships, or **Dismiss & restore**. Families are notified automatically.
- **Teachers:** approve, reject or suspend; make a teacher a **shop manager**.
- **Schools & shops:** add the school's ABN and Stripe account; turn the shop on or off.
- **Run jobs now:** sends reminders, expires plans, purges old messages and flushes email.
- Publishers, library items and offers are currently managed through the API (section 6.4).

---

## 4. Run it locally (developer)

Requirements: Node.js **22.18+**, PostgreSQL 14+.

```bash
# 1. Database
createdb peerpod

# 2. Server
cd server
npm install
export DATABASE_URL=postgres://localhost/peerpod
npm run create-admin -- admin@you.com "Your Name" "a-long-password"
npm run dev               # http://localhost:4000 , console at /console

# 3. App (new terminal, project root)
npm install
EXPO_PUBLIC_API_URL=http://YOUR-COMPUTER-IP:4000 npx expo start
# Scan the QR code with Expo Go on a phone on the same Wi-Fi.
```

In development, ID checks, age checks and plans are simulated, and emails print in the server terminal (look there for the email code).

**Tests**

```bash
npm test                                        # app: 39 moderation-rule tests
cd server && DATABASE_URL=postgres://localhost/peerpod_test npm test   # 30 end-to-end tests (wipes that DB)
npm run typecheck
```

---

## 4C. Working demo

`demo/` builds a self-contained demo: the real app and the real server running together in one web page, with sample families and a school (PGlite stands in for PostgreSQL). Use it for showing the product to schools, investors and testers. Build with `demo/make-demo.sh`; host the `demo/site` folder on any static host. Details in `demo/README.md`.

While building it, two web-only bugs were fixed in the app: chat photos and homework photos now load on the web (`AuthImage` in `components/ui.tsx`), and the chat box no longer pushes the Send button off narrow screens.

## 4B. Logo and brand files

`assets/brand/` holds the master logo files (vector SVGs with the text converted to shapes, plus PNGs): horizontal, stacked, mark only, dark versions and the app icon. Font: Nunito Black (SIL Open Font License). Colours: navy #0E1A45, purple #8E24AA, blue #0A7CF0, yellow #FBC02D. The app uses `assets/logo-stacked.png` and `assets/logo-horizontal.png`. The original supplied logo is kept unchanged at `assets/peerpod-logo.png` and is no longer used.

## 4A. Public website

`website/` holds the marketing site: one static page (`index.html`) and the original logo. No build step; host on any static host. See `website/README.md` for the go-live steps. The `website/screenshots/` folder shows it at desktop and phone widths.

## 5. Accounts and services you need

| Service | Purpose | Notes |
|---|---|---|
| **Company + ABN** | Store accounts and contracts | |
| **Apple Developer Program** | App Store | Kids/education apps get extra review; complete the privacy "nutrition label" and age rating honestly |
| **Google Play Console** | Play Store | Complete the Families / Data safety forms |
| **Hosting in Australia** | Server + PostgreSQL + photo storage | e.g. AWS Sydney (ECS/App Runner + RDS + S3). Children's data stays in Australia |
| **Domain + HTTPS** | `api.yourdomain` | Required for app store builds |
| **ID & age-assurance provider** | Adult ID check + child face age estimate | Accredited provider. Set `IDV_*`; adapt `providers/idv.ts` + webhook to their API |
| **Image moderation + CSAM hash matching** | Photo checks | **Mandatory before photos go live.** Wrap it to match the contract in `providers/classifiers.ts` |
| **AI text moderation** (recommended) | Context and new slang | Same contract file |
| **Email (SMTP)** | Alerts, codes, reminders | Any transactional email provider; set up SPF/DKIM for your domain |
| **Subscription billing service** | Apple + Google purchases → webhook | The webhook is written for RevenueCat-style events; check field names against their docs |
| **Stripe (Connect)** | School shop payments | Peerpod platform account plus each school's connected account; set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, webhook `https://api.yourdomain/webhooks/payments` (event `checkout.session.completed`) |
| **24/7 safety team** | Review cases within 1 / 24 hours | Working With Children checks for all staff |
| **Expo account** | Cloud builds (EAS) | Free tier is fine to start |

All server settings are listed in `server/.env.example`.

---

## 6. Going to production

### 6.1 Server

```bash
# From the project root (the server image needs /shared too)
docker build -f server/Dockerfile -t peerpod-server .
docker run --env-file server/.env -p 4000:4000 peerpod-server
```

- Run behind HTTPS (load balancer / proxy) with **WebSocket support** for `/realtime`.
- The server creates and updates tables on start (`schema.sql` is idempotent).
- One instance is fine to start. For several instances you'll need to:
  - move rate limiting to Redis or the load balancer;
  - fan out `realtime.ts` publishes (Redis pub/sub);
  - use S3 for photos.
- Back up PostgreSQL daily and test a restore.
- In production the server refuses to start without SMTP, ID-webhook and billing-webhook secrets. Mock ID checks and the dev plan endpoint are disabled.

### 6.2 Payments (needed before release)

1. Create two auto-renewing subscriptions in App Store Connect and Google Play: `peerpod_monthly` ($4.99) and `peerpod_yearly` ($49), with a 14-day free trial.
2. Connect both stores to your billing service, and point its webhook at `https://api.yourdomain/webhooks/subscriptions` with `Authorization: Bearer SUBS_WEBHOOK_SECRET`.
3. Add the billing service's React Native SDK and replace the production branch of `src/lib/billing.ts › purchasePlan`, using the parent's Peerpod id as the app user id.

### 6.3 App builds

```bash
npx eas-cli@latest login
# Put your real API address in eas.json (EXPO_PUBLIC_API_URL)
npx eas-cli@latest build --platform all --profile production
npx eas-cli@latest submit --platform ios
npx eas-cli@latest submit --platform android
```

The bundle id / package is `au.com.peerpod.app` (`app.json`); change it if you own a different domain. Photo-library permission text is set in `app.json`.

### 6.4 Admin API (until the console grows)

Sign in at `POST /admin/login`, then send `Authorization: Bearer <token>`:

- `POST /admin/publishers` `{name, abn (11 digits), contactEmail, plan, verified}`
- `POST /admin/library` `{publisherId, title, subject, yearLevel, format, priceCents, url?, emoji?, approved}`
- `POST /admin/offers` `{publisherId, title, body, audienceRole: parent|teacher, audienceYear?}`, then `POST /admin/offers/:id/send`
- `GET /admin/offers/:id/stats` returns counts only (what you share with publishers)

---

## 7. Security notes

- Passwords: scrypt with salt. Session tokens: 32 random bytes, stored as SHA-256 hashes; 30 days for adults, 180 days for child devices.
- All IDs are UUIDs. Every endpoint checks ownership or membership (a parent can only see their own children; only chat members can read or see photos).
- Webhooks are verified (HMAC for ID checks, bearer secret for billing) with constant-time comparison.
- Rate limits on sign-in, sign-up, pairing, friend requests and messages.
- Security headers, CORS allow-list, 8 MB request cap, 5 MB photo cap.
- **Before launch:** independent penetration test, dependency audit (`npm audit`), and a Privacy Impact Assessment.

### 3.17 Protection against adults posing as children (Nov 2026)

Modelled on what leading child-safety platforms do (Messenger Kids: parent-approved contacts; Roblox and Yubo: selfie age checks and re-checks when an account looks suspicious; Instagram: limits and notices for suspicious adults; Microsoft Project Artemis and Thorn: grooming detection). Constant face scanning was considered and rejected: it collects children's biometric data again and again (very hard to justify under the Privacy Act and the Children's Online Privacy Code), and it wouldn't catch grooming, which happens in the conversation.

- **Grooming moves** ("are you home alone", "are your parents home", "I'll pick you up", "get in my car", "no one has to know", requests for photos of the child): blocked, sender suspended, case due in 1 hour, +10 points.
- **Warning-sign score** (`server/src/risk.ts`, `risk_events` table): personal details or meet-up +3, reported +4, blocked by another family +4, 5 friend requests in a day +4, late-night chat with a friend added this week +2, sign-in on another phone +1. Counted over 30 days, and only since the account last passed a re-check.
- **At 5 points**, children chatting with that account see a "Stay safe" reminder (never the reason).
- **At 10 points**, the account's `age_check_status` is reset and `recheck_reason` is set. Messaging stops (error `age_recheck`), the parent gets an alert and a **Re-check age** card in Family, and the safety team gets a case. A pass clears it. A fail (provider webhook) suspends the account and opens a **critical** case: "possible adult".
- **Other alerts:** sign-in on another phone (with **Sign out all phones** in Family); 5 friend requests in a day (10 a day is the maximum); late-night chat with a brand-new friend.
- **Photos:** GPS and other hidden data are removed from every chat and homework photo (`server/src/images.ts`).
- **AI grooming detection:** connect Project Artemis (free for small companies) or Thorn Safer through the text classifier adapter (`providers/classifiers.ts`, section 5). Return `block` with category `Grooming or sexual contact` so the score and suspension apply.

Tests: `server/test/predator-protection.test.ts` (8 end-to-end tests) and the grooming and personal-details cases in `shared/moderation.test.ts`.

### 3.16 Safety & security page (app and website)

`shared/safety-facts.json` is the single list of every safety and security measure, written for parents, schools and teachers, and government and regulators. Each item is marked **built** or **launch** (to be done before launch). The app shows it in **Account › See safety & security** (parents) and **Safety** (teachers), via `src/screens/SafetyInfo.tsx`. The website page `website/safety.html` is generated from the same file: run `python3 website/build-safety.py` after editing. When a launch item is finished, change its status to `built`. Never mark something built before it is, because the page is a public statement under consumer law.

---

## 8. Known gaps (honest list, not done yet)

| Gap | Impact | Suggested fix |
|---|---|---|
| **Push notifications** | Alerts arrive by email and live in the app, but not as phone push notifications when the app is closed | Add `expo-notifications`, store push tokens, send on alert and message events |
| **Daily time limit not enforced** | The setting is saved but not applied | Track usage time in the app and lock chats past the limit; report usage to the parent |
| **QR code scanning** | Friends type the code instead of scanning it | Add `expo-camera` barcode scanning and show the code as a QR |
| **In-app purchases** | Production purchase isn't wired yet (section 6.2) | Billing SDK |
| **Real ID/age provider** | Adapter + webhook exist; the provider's actual API needs mapping | Choose a provider, adapt `idv.ts` and the webhook |
| **AI grooming detection** | Built-in rules and warning signs only | Sign up for Project Artemis (Microsoft) or Thorn Safer, connect via `providers/classifiers.ts` (section 3.17) |
| **Real AI moderation** | Built-in rules only until classifiers are connected; photos are refused in production until then | Connect providers (section 5) |
| **Word lists** | English only; new slang that looks like a normal word, and emoji codes, get through until added in **New words** | AI classifier; per-language lists; review the New words queue daily |
| **Live payments untested** | Stripe Checkout, refunds and the webhook signature are built and unit-tested, but not run against a real Stripe account | Test in Stripe test mode before going live |
| **Face ID on real phones** | Tested through the password fallback in a browser only | Test on real iPhones and Android phones |
| **Admin console** | Cases + teachers only; publishers/offers via API | Extend `console.html` |
| **Teacher web portal** | Teachers use the same app (works in a browser via `npx expo export --platform web`) | Host the web build at e.g. `teachers.yourdomain` |
| **Splash screen** | New logo mark is in `assets/splash-icon.png` but the `expo-splash-screen` plugin isn't configured | Add the plugin in `app.json` with a white background |
| **Lint** | `npx expo lint` not run yet | Run it and fix any warnings |
| **Scale-out** | Rate limits and live updates are single-instance. Rate limits now count per person, not per internet address, so a whole school on one wifi works (tested: 30 families signing up and 90 class messages a minute from one address) | Redis for rate limits and live updates once you run more than one server (section 6.1); load test before term 1 |
| **Teacher approval workload** | Every teacher is approved by Peerpod's safety team by hand | Phase 2: a school admin role so the principal approves their own staff (the School Agreement already expects this) |
| **Bulk class set-up** | Teachers create classes one at a time; parents join with a class code | Phase 2: class lists imported from the school's system |
| **Accessibility** | Not audited | WCAG 2.2 AA review, screen-reader pass |
| **Website waitlist form** | `website/index.html` form isn't connected and saves nothing | POST to the server or an email-list provider; record consent |
| **Website legal links** | Footer Terms / Privacy / Child Safe links are placeholders | Host the legal docs as pages and link them |

---

## 9. Launch checklist

- [ ] Written legal opinion: online safety minimum age exclusions (messaging / education, Rules as amended March 2026), Children's Online Privacy Code, Spam Act, advertising to children, consumer law
- [ ] Self-assessment against s63C of the Online Safety Act and the amended Rules, with evidence, offered to eSafety (eSafety recommends this)
- [ ] Children's Online Privacy Code: read the final Code once registered (due by 10 Dec 2026) and update the Privacy Policy and app to match
- [ ] Subscription rules under the Unfair Trading Practices Act 2026 (start 1 July 2027): check trial and renewal reminders, cancellation steps and pricing displays against the final requirements
- [ ] Digital Duty of Care Bill (introduced 15 Oct 2026): track it; if passed there is a 12-month transition
- [ ] Trademark search and filing for "Peerpod" (classes 9, 38, 41, 42)
- [x] Privacy policy and terms drafted (plain-English versions for kids and parents). Lawyer review still needed
- [ ] Public website (`website/`) live: placeholders filled, waitlist connected, legal pages linked
- [ ] Privacy Impact Assessment
- [ ] ID/age provider, image + text moderation, email and billing all connected and tested
- [ ] 24/7 safety team trained, with Working With Children checks; written escalation procedure (police / ACCCE for child exploitation; Kids Helpline)
- [ ] Child-safe policy aligned with the National Principles for Child Safe Organisations
- [ ] eSafety Safety by Design self-assessment
- [ ] Penetration test, then fix findings
- [ ] Push notifications and time-limit enforcement (section 8)
- [x] New logo (option C) approved and installed: app icon, Android adaptive icons and favicon. Masters are in `assets/brand/`
- [ ] Testing on real iPhones and Android phones; pilot with 1–2 schools for a term
- [ ] App Store and Google Play submissions (privacy labels, age rating, Families policy)
