# How the Peerpod Mobile App Works

This guide explains **how Peerpod works under the hood** — from opening the app on a phone to authentication, real-time chat, pre-delivery safety checks, school classrooms, and payments.

---

## 1. Big Picture Architecture

Peerpod has **three main parts** inside `01-source/peerpod/`:

```text
┌──────────────────────────────────────────────────────────┐
│  Mobile App (Expo / React Native)  —  App.tsx & src/     │
│   • Parent mode   • Child mode (10–15)   • Teacher mode  │
└──────────────┬───────────────────────────┬───────────────┘
               │ HTTP JSON API             │ WebSocket (/realtime)
               ▼                           ▼
┌──────────────────────────────────────────────────────────┐
│  Backend Server (Node.js 22 + Express)  —  server/src/   │
│   • Auth & Sessions   • Pre-delivery Moderation          │
│   • Classroom & Shop  • Webhooks & Background Jobs       │
│   • Safety Console (/console)                            │
└──────────────────────────┬───────────────────────────────┘
                           │ SQL (pg)
                           ▼
┌──────────────────────────────────────────────────────────┐
│  PostgreSQL Database (server/src/schema.sql)             │
│   + Local/S3 Photo Storage (server/src/providers/)       │
└──────────────────────────────────────────────────────────┘
```

- **One codebase, three experiences:** The same app renders a completely different interface depending on whether the signed-in user's role is `parent`, `child`, or `teacher`.
- **Shared safety rules (`shared/moderation.ts`):** The core text-checking engine lives in `shared/` so both the app/tests and the backend server share the exact same rules.

---

## 2. App Boot, Login Sessions & Biometric Lock

### A. Startup (`App.tsx` & `src/api/session.tsx`)
1. When the app launches, `App.tsx` keeps the splash screen visible until `SessionProvider` finishes loading.
2. `SessionProvider` reads the saved `{ role, token }` session from:
   - **Android / iOS:** Encrypted device keychain (`expo-secure-store`)
   - **Web:** `localStorage`
3. Based on the session, `App.tsx` routes to:
   - **No session (`role === null`):** `Auth` screen (Welcome / Sign up / Sign in / Child phone pairing).
   - **Child (`role === 'child'`):** `ChildHome`.
   - **Teacher (`role === 'teacher'`):** `TeacherHome`.
   - **Parent (`role === 'parent'`):** Wrapped in `ParentLockProvider` → `ParentRoot`.

### B. How the App Connects to the Server (`src/api/client.ts`)
- Every API call (`get`, `post`, `patch`, `del`) goes through `api()` in `src/api/client.ts`, sending `Authorization: Bearer <token>` and `Content-Type: application/json`.
- `API_URL` comes from `EXPO_PUBLIC_API_URL` (or defaults to `http://localhost:4000`, which works over USB when `adb reverse tcp:4000 tcp:4000` is active).
- If `fetch()` cannot reach the server at all, `api()` throws `"Can't reach Peerpod. Check your internet connection."`.
- If the server returns `401 Unauthorized` while a token is set, `onUnauthorised` automatically clears the session and returns the user to `Auth`.

### C. Parent Setup vs. Biometric Lock (`App.tsx` & `src/lib/parentLock.tsx`)
- `ParentRoot` fetches `GET /parent/me` and checks `setupStep(me.data)`:
  - If the parent hasn't finished all 5 setup steps yet, it shows `ParentSetup` (and skips locking immediately after setup finishes).
  - Once setup is complete, opening the parent area shows `LockScreen` first.
- `useConfirmParent()` triggers **on-device Face ID / fingerprint** (`expo-local-authentication`). Peerpod never receives biometric data. If biometrics aren't set up (or on web), a modal prompts for the parent's password and verifies it via `POST /parent/confirm-password`.
- The same lock prompt protects sensitive actions: approving friends, generating a child's pairing code, unlocking held messages, paying in the school shop, cancelling orders, and deleting the account.

---

## 3. Real-Time Updates & Push Notifications

### Live In-App Updates (`useRealtime` in `src/api/session.tsx`, `server/src/realtime.ts`)
- While signed in, the app opens a WebSocket to `ws(s)://<server>/realtime?token=<SESSION_TOKEN>` (auto-reconnecting every 3 seconds if dropped).
- When something changes on the server (a new message, alert, friend approval, class update, or shop update), the server sends a small JSON event (`message:new`, `alert:new`, `approval:new`, `friends:update`, `class:update`, `shop:update`, `chat:update`) to the relevant `subjectId` sockets.
- Screens listen with `useRealtime(...)` and reload their data automatically.

### Phone Push Notifications (`src/lib/notifications.ts`, `server/src/providers/push.ts`)
- When any role signs in on a physical phone, `SessionProvider` calls `registerForPushNotifications(role)`, obtains an Expo push token, and saves it via `POST /<role>/push-token`.
- On sign-out, `POST /<role>/logout` deletes that push token so logged-out phones stop receiving alerts.
- When alerts or messages arrive, the server calls `sendPush(...)` via Expo's push API.

---

## 4. How Each Role Works

### Role 1: Parent (`Auth.tsx`, `ParentSetup.tsx`, `ParentHome.tsx`, `ParentSchool.tsx`)
Parents control everything around family access and safety:

1. **Sign Up & 5-Step Setup Wizard (`ParentSetup.tsx`):**
   - **Step 1 — Email verification:** Server queues a 6-digit code (`30 min` expiry); parent enters it at `POST /parent/verify-email`.
   - **Step 2 — Adult ID verification:** `POST /parent/verification/start` calls `idv.ts`. In development (`IDV_PROVIDER=mock`), it verifies immediately; in production (`hosted`), it opens the accredited ID provider URL and waits for `POST /webhooks/idv`.
   - **Step 3 — Add child:** Parent enters first name, birth year (server enforces age **10–15**), emoji avatar, and confirms they are the parent/legal guardian.
   - **Step 4 — Child age check:** `POST /parent/children/:id/age-check/start` confirms the child is under 16 (instant in `mock`, hosted selfie check in production).
   - **Step 5 — Family plan:** Monthly (`$4.99/mo`) or Yearly (`$49/yr`) with a 14-day free trial (`src/lib/billing.ts` uses `/parent/subscription/dev-start` in dev and RevenueCat `react-native-purchases` in production).

2. **Parent Dashboard (`ParentHome.tsx` & `ParentSchool.tsx`):**
   - **Alerts:** Receives safety, wellbeing, approval, and account alerts. Can inspect blocked text messages (blocked photos are never shown to parents, only to the safety team) and **Report** a sender's held message to require an apology.
   - **Family:**
     - Approve or decline pending friend requests (requires **both** families to approve).
     - Generate an **8-character one-time pairing code** (`15 min` expiry) to sign in a child's phone, or **Sign out all phones**.
     - Unlock messages when a child hits a `parent_review` conduct hold.
     - Enrol a child into a school class using a teacher's **6-character class join code**.
     - Configure **Quiet Hours** (local timezone) and **Daily Time Limits** (`60m`, `90m`, `2h`, `3h`).
     - Complete risk-triggered **Age re-checks** if a child's account accumulates suspicious warning signs.
   - **School:** View child's homework summary & teacher feedback, read class chats (read-only), browse/buy from the child's **School Shop** (pickup only, coupon codes, Stripe Checkout in production or simulated in dev, Face ID confirmation), and view/cancel orders.
   - **Learning:** View resources a child asked about, browse verified-publisher Learning Library items, and toggle optional Learning Offers (Spam Act opt-in; email is never shared with publishers).
   - **Account:** View Safety & Security facts (`SafetyInfo.tsx`), manage/restore subscription, **Download my data** (JSON export), or **Delete account**.

---

### Role 2: Child (`ChildHome.tsx`, `ChildLearn.tsx`, `ChatScreen.tsx`)
Children never create their own accounts or passwords:

1. **Phone Pairing (`ChildPair`):**
   - Child opens the app → *"Set up my phone (kids)"* → enters the 8-character code from their parent (`POST /child/pair`).
   - Receives a long-lived child device session (`180 days`, revocable anytime by the parent).

2. **Chats & Screen Time (`ChildHome.tsx`):**
   - Lists active `friend`, `group`, and `class` chats.
   - While the child app is in the foreground, `ChildHome` sends `POST /child/usage` (`{ seconds: 30 }`) every 30 seconds.
   - If the child reaches their **daily time limit** or enters **quiet hours**, friend and group chats are locked (`paused`), while **Classwork (`Learn`)** and **Help** stay open.
   - If the child has a **Conduct Hold**, a banner at the top of `Chats` explains whether they are waiting on their parent (`parent_review`) or must **Delete the message → Write an apology (10+ chars)** (`apology`) before chatting again.

3. **Friends (`ChildHome.tsx`):**
   - Displays the child's own **QR code** and invite code (`QrCode.tsx`).
   - Child can type a friend's code or tap **Scan friend's QR code** (`expo-camera`) to send a friend request.
   - The chat stays inactive until **both** children's parents approve in their Family tabs.
   - Once 2+ active friends exist, the child can create a **group chat** (up to 30 approved friends).

4. **Learn (`ChildLearn.tsx`):**
   - Shows **"Your school needs"** (required school shop items, **with no prices shown**) with a *"Let my parent know"* button.
   - Shows enrolled classes with a non-competitive completion bar (`X of Y done`), announcements, lessons (*Mark as done*), assignments (*HandIn* text + photo), and single-attempt auto-graded multiple-choice quizzes.
   - Shows teacher-assigned Learning Library items (no prices) with *"Let my parent know"*.

5. **Help (`ChildHome.tsx`):**
   - One-tap calling/chat for **Kids Helpline (`1800 55 1800`)**, **Emergency (`000`)**, eSafety tips, and instructions on long-pressing any message to report it.

---

### Role 3: Teacher (`TeacherHome.tsx`, `TeacherShop.tsx`)
1. **Verification:** Teacher signs up with state teacher registration number and school contact email. Account stays `pending` until Peerpod's safety team verifies and approves them in `/console`.
2. **Classes & Class Chat:** Approved teachers create classes (each auto-creates a `join_code` for parents and a **whole-class chat**). Teachers cannot DM individual students.
3. **Classroom Tools:** Post assignments (with due date & max mark), auto-graded quizzes (up to 20 questions), lessons, and announcements; assign Learning Library items; view & mark student hand-ins with written feedback.
4. **School Shop (`TeacherShop.tsx`):** Teachers granted `can_manage_shop` can manage orders (`Paid` → `Ready to collect` → `Collected`, cancel, full/partial Stripe refunds), manage shop items (sizes, colours, stock, low-stock thresholds, canteen allergens, *"Students need this"* flag), create discount coupons, and view sales/inventory reports.

---

## 5. How Pre-Delivery Message Safety Works (`server/src/messaging.ts`)

Every chat message or photo goes through `sendMessage()` **before** any recipient can see it:

1. **Permission & Time Checks (`assertCanPost`):**
   - Verifies membership, active account status, active family plan, no conduct holds, not in quiet hours (for non-class chats), not over daily time limit (for non-class chats), and active friendship.
2. **Media & Text Analysis:**
   - **Photos:** `stripImageMetadata()` strips EXIF/GPS location data first, then `classifyImage()` checks for nudity, violence, or known child abuse material (`known_abuse_match`). Photo captions are checked as text too; the stricter verdict wins.
   - **Text:** `moderateText()` normalises lookalike characters (`sh1t`, `k1ll`) and spaced/dotted letters (`s t f u`, `w.t.f`), checks tiered word/phrase patterns, optionally calls `classifyText()` (AI text/grooming classifier), and applies safety-team `term_rules` from the database.

### The 7 Moderation Verdicts

| Verdict | When it triggers | What happens |
|---|---|---|
| **`allow`** | Clean message | Delivered immediately; `message:new` pushed via WebSocket & push notifications. |
| **`rethink`** | Mild blaming/unkind dig (e.g. *"you suck"*) | **Not sent yet.** App shows *"💭 Think again?"*. Child can edit it or tap *"Send anyway"* (which sends it and adds a 30-day strike). |
| **`mask`** | Mild swear words (e.g. `wtf`) | Swear words are replaced with `***`, delivered with *"Some words were hidden"*, and counts as 1 strike (3 strikes in 30 days = account paused for review). |
| **`protect`** | Personal details, addresses, phone numbers, links, social apps, or meet-up requests (child senders) | **Never delivered.** App shows *"🛡️ Not sent, to keep you safe"*; both families get alerts; adds risk points on sender. |
| **`support`** | Self-harm / distress signals (e.g. *"i'm worthless"*) | **No punishment.** Shown in chat with a purple **Kids Helpline (`1800 55 1800`)** support card; parent receives a wellbeing alert. |
| **`hold`** | Bullying put-downs or rude abbreviations (e.g. `stfu`) | **Not delivered.** Child's messaging pauses (`parent_review` hold) until their parent reviews and unlocks with Face ID. Recipient's parent can also report it to require an apology. |
| **`block`** | Threats, hate speech, grooming moves, nudity, violence, or CSAM match | **Never delivered.** Sender is **immediately suspended**, a safety case is opened (1h due for critical, 24h for high), and both families + safety console are alerted. |

### Protection Against Adults Posing as Children (`server/src/risk.ts`)
- Warning signs accumulate risk points over a 30-day window (`meetup_or_details` +3, `reported` +4, `blocked` +4, 5 friend requests/day +4, late-night chat with new friend +2, new phone login +1, grooming block +10).
- **At 5 points:** Chat partners see a *"Stay safe"* reminder banner.
- **At 10 points:** Messaging pauses (`age_recheck`) until the parent completes a fresh age check for that account; failing it suspends the account and opens a critical safety case.

---

## 6. Background Jobs & Safety Console (`server/src/jobs.ts` & `console.html`)

- **Safety Console (`/console`):** Web dashboard for Peerpod's safety team to review flagged messages/photos (photos blurred until clicked; `known_abuse_match` never displayed), approve/suspend teachers, enable school shops (ABN + Stripe account), manage publishers/library/offers/waitlist, and rule on unknown slang (`New words`).
- **Background Jobs (`jobs.ts`, runs every 10 minutes + `npm run jobs`):**
  - Sends 7-day trial/renewal reminder emails.
  - Expires lapsed subscriptions and cleans up old pairing codes/sessions.
  - Purges messages/photos older than `MESSAGE_RETENTION_DAYS` (`365`), except messages held for an open safety case.
  - Flushes queued emails from `email_outbox` (printing to console in `log` mode or sending via SMTP in `smtp` mode).
