# Peerpod Mobile App — Complete Product & UI Design Prompt (For Stitch AI)

Use this document as a prompt/reference in **Stitch AI** to generate a cohesive, modern, high-craft mobile UI design for **Peerpod** (iOS & Android, Expo / React Native). Once Stitch AI generates the design screens/files, bring them back so we can apply the updated UI directly to the app's screens and components (`src/`).

---

## 1. Product Overview & Target Users

**Peerpod** is an Australian **safe messaging and school learning app** for **children aged 10–15**, managed by **parents** and **verified school teachers**.

Every message, photo, and homework hand-in is checked **before delivery**. Peerpod is designed as a **closed messaging + education** app (not social media).

There are **3 user roles** inside one mobile app:
1. **Parent** — Sets up family accounts, verifies adult identity, approves every friend and class, reviews alerts/holds, manages screen-time limits & quiet hours, tracks child's homework, and buys school shop items.
2. **Child (10–15)** — Chats with parent-approved friends/groups and teacher-run classes, scans friend QR codes in person, completes homework/quizzes, and has instant access to Kids Helpline & safety tools.
3. **Teacher** — Verified against state teacher registration; runs classes, posts lessons/assignments/quizzes/announcements, marks homework, sends whole-class messages, and (if authorised) manages the school shop.

---

## 2. Non-Negotiable Safety & Legal UX Constraints (DO NOT ADD THESE)

Stitch AI **must preserve** these strict child-safety rules in every screen:
- **NO social media patterns:** No public feeds, no stories, no follower counts, no likes/reactions counters, no stranger search, no "people you may know", no infinite-scroll discovery, and no ads to children.
- **NO prices shown to children:** Children never see dollar prices on Learning Library items or "Your school needs" items (only parents see prices).
- **NO leaderboards or class rankings:** Child learning progress shows only personal completion (`X of Y done`), never grades compared to classmates.
- **NO private teacher–student DMs:** Teachers can only message the whole class (`Class chat`), and parents can read class chats.
- **NO child self-signup:** Only parents create accounts; children pair their phone via a one-time 8-character code from their parent.
- **NO biometric data collection copy:** Face ID / fingerprint is handled locally on-device with a parent password fallback; never imply Peerpod stores biometrics or ID documents.

---

## 3. Visual Style, Brand & Design System Tokens

Design a **warm, trustworthy, crisp, modern Australian ed-tech / family-safety** mobile aesthetic (light mode, clean cards, generous whitespace, rounded friendly geometry, clear visual hierarchy, minimum 44pt tap targets).

### Exact Brand Colour Tokens
- **Primary Blue:** `#0A7CF0` | **Soft Blue:** `#E4F0FE` (primary CTAs, active tabs, class/trust pills)
- **Accent Purple:** `#8E24AA` | **Soft Purple:** `#F3E5F7` (best-value plan, wellbeing/Kids Helpline, Learning Library, colour options)
- **Deep Navy (Primary Ink):** `#0E1A45` (headings, wordmark, dark badges)
- **Spark Yellow:** `#FBC02D` (brand accent)
- **Muted Ink:** `#5B6482` (subtitles, timestamps, metadata)
- **App Canvas Background:** `#F7F8FC`
- **Card Surface:** `#FFFFFF` with `1px` border `#E3E6EF`
- **Semantic Status:**
  - **Success / Verified:** `#1E9E5A` (bg `#E3F5EB`)
  - **Warning / Caution / Pending:** `#C77700` (bg `#FFF3DC`)
  - **Danger / Blocked / Urgent:** `#D32F2F` (bg `#FDE7E7`)

### Typography, Radii & Spacing
- **Font style:** Friendly geometric rounded sans-serif (e.g., **Nunito** / **Plus Jakarta Sans** / clean system rounded), bold/extrabold headings (`700–900`), legible `15–16px` body copy.
- **Corner Radii:** Small controls/inputs `10px`, Cards `16px`, Highlight modals/cards `24px`, Buttons & Pills `999px` (full pill or soft rounded pill).
- **Spacing:** `4px` base grid (`12px`, `16px`, `20px` card padding/gaps).
- **Brand Assets:** Stacked Peerpod logo (blue + purple overlapping chat bubbles with yellow spark + navy wordmark) for splash/welcome/lock screens; horizontal wide logo for app headers.

---

## 4. Complete Screen-by-Screen Architecture & User Flows

### Flow A — Onboarding & Authentication (`Auth`)
1. **Welcome / Role Picker (`Start`)**
   - Centered stacked Peerpod logo.
   - Headline: *"Safe chat and learning for kids 10–15"* + subtitle *"Friends your parents approve. Classes your school runs. Every message checked before it arrives."*
   - 4 value-proposition rows with icons:
     - 🛡️ Checked before delivery
     - 👨‍👩‍👧 Parents set it up
     - 📚 Built for learning
     - 🚫 No ads. No feed. No strangers.
   - 3 stacked role buttons:
     - Primary: **"I'm a parent"**
     - Secondary: **"Set up my phone (kids)"**
     - Ghost: **"I'm a teacher"**

2. **Parent Sign Up / Sign In (`ParentAuth`)**
   - Toggle between *"Create your parent account"* and *"Welcome back"*.
   - Fields (Sign Up): Full name, Email, Mobile (`04xx xxx xxx`), Password (10+ characters).
   - Optional toggle card: **Learning offers (optional)** — off by default, explains Peerpod sends them and email is never shared.
   - Primary CTA: **"Create account"** / **"Sign in"** + mode switch link + Back.

3. **Child Phone Pairing (`ChildPair`)**
   - Friendly phone illustration/emoji (`📱`), headline *"Set up your phone"*, plain instruction to ask parent for the code from *Family › Sign in [name]'s phone*.
   - Large centered tracked uppercase code input (`e.g. K7PM3QXA`).
   - Primary CTA: **"Let's go"** + Back.

4. **Teacher Sign In / Sign Up (`TeacherAuth`)**
   - Toggle between *"Teacher sign-in"* and *"Teacher sign-up"* (notes 1–2 school days verification).
   - Fields: School email, Password (10+ chars); in sign-up also: Full name, State pill selector (`QLD`, `NSW`, `VIC`, `SA`, `WA`, `TAS`, `NT`, `ACT`), Teacher registration number, School name, Principal or office email.
   - Primary CTA: **"Submit for approval"** / **"Sign in"** + Back.

---

### Flow B — Parent 5-Step Onboarding Wizard & Biometric Lock (`ParentSetup` & `LockScreen`)
Shown sequentially to newly registered parents with a **5-step progress indicator** at top + **Sign out** at bottom:

5. **Step 1 — Check your email (`EmailStep`)**
   - Instructions: *"We sent a 6-digit code to [email]."*
   - Centered 6-digit numeric code field (`letterSpacing: 6`).
   - **"Confirm email"** primary CTA + **"Send a new code"** ghost button.

6. **Step 2 — Verify you're an adult (`IdStep`)**
   - Reassurance copy: Peerpod never sees/keeps ID or selfie; partner returns only verified/not verified.
   - 3 option info cards:
     - **Digital ID (e.g. myID)** — Fastest. No photos needed.
     - **Driver's licence + selfie** — Scan licence, then live selfie match.
     - **Passport + selfie** — Scan passport, then live selfie match.
   - Action states:
     - Initial: **"Start verification"**
     - Pending: **"Open verification page"** + **"I've finished – check again"** + **"Start verification again"**

7. **Step 3 — Add your child (`AddChild`)** *(also reusable as modal/screen from Family tab)*
   - Child's first name input (note: only first name & avatar are shown; no surname/photo/school).
   - **Year of birth** stepper (`–` / year / `+`) with live **Age pill** (`Age 10–15` green; outside 10–15 red error).
   - **Avatar picker:** 10 circular emoji buttons (`🦊 🐨 🐼 🦁 🐸 🐙 🦄 🐧 🐯 🐶`).
   - **Legal Guardian confirmation** switch card: *"I am this child's parent or legal guardian."*
   - **"Continue"** CTA.

8. **Step 4 — Quick age check for child (`AgeCheck`)** *(also triggered in Family tab for risk-based age re-checks)*
   - Prompt to hand phone to child for quick face check (deleted immediately).
   - Centered circular/oval face-guide frame showing child's avatar.
   - Optional warning banner when triggered as a **risk-based re-check**.
   - **"Start face check"** → **"Open age check"** / **"Finished – check again"** / **"Start face check again"**.

9. **Step 5 — Choose your family plan (`PlanStep`)**
   - 2 selectable plan cards:
     - **Monthly:** `$4.99 per month` — Cancel any time.
     - **Yearly:** `$49 per year` — Save 18% · about $0.94 a week + **"Best value"** purple pill.
   - Store terms bullet card (App Store / Google Play billing, 7-day renewal email reminder, cancel any time).
   - **"Start 14-day free trial"** primary CTA + **"Restore previous purchase"** ghost button.

10. **Parent Biometric Lock Screen (`LockScreen`) & Password Fallback Modal**
    - Full-screen lock view when returning to Parent app: Peerpod logo, *"Parent app is locked"*, *"Only you can see alerts, approve friends and make payments"*, **"Unlock with Face ID"** CTA, **"Sign out"**.
    - **Password Confirmation Modal** (for devices without biometrics or web, and before sensitive actions like friend approvals, child unlock, pairing code, shop payment, account deletion): lock icon, action reason title, password field, **"Confirm"** / **"Cancel"**.

---

### Flow C — Parent Dashboard (`ParentHome` & `ParentSchool`) — 5 Bottom Tabs

Bottom Tab Bar: **Alerts 🔔** (unread badge) · **Family 👨‍👩‍👧** (holds badge) · **School 🏫** · **Learning 📚** · **Account ⚙️**

11. **Tab 1: Alerts (`Alerts`)**
    - Header with **"Mark read"** action when unread > 0.
    - Green protection summary card (*"[Child(ren)] is/are protected"*).
    - Expandable alert cards with **left accent stripe** (purple = Wellbeing, red/amber = Safety, blue = Update), severity pill (`Critical`, `High`, `Warning`, `Wellbeing`), unread blue dot, timestamp.
    - Expanded view: next step guidance, quoted blocked message box (*"The message (your child did not see it)"*) or safety notice for blocked photos (never shown), and **"Report [sender]"** danger button (or `✓ Reported` state).

12. **Tab 2: Family (`Family`)**
    - Inline **AgeCheck** card if a child needs verification/re-check.
    - **Waiting for your approval** section: friend request cards (`[Friend] and [Child]`, `✓ Verified parent · ✓ Age checked` badges, **Approve** with Face ID / **Decline**).
    - **Child Profile Cards** (one per child):
      - Header: Avatar, Name, Age, 30-day warnings count, today's screen time (`minsUsed/limitMins`), status pill (`Active`, `Paused for review`, `Closed`).
      - **Conduct Hold Alert Box** (if active): shows blocked message & whether parent review (`"Reviewed – unlock with Face ID"`) or child apology is needed.
      - **Phone Pairing:** `"Sign in [Name]'s phone"` (generates 8-char code card valid 15 mins) + `"Sign out all phones"`.
      - **Friends List:** Avatar, name, status pill (`Waiting`, `Blocked`, `Paused`), **Block** action.
      - **Classes List + Join Class:** Class list + inline `Class code from the teacher` input + **Join** button.
      - **Expandable Controls (`Show/Hide quiet hours & time limit`):** Quiet hours pill selector (`8pm–7am`, `9pm–7am`, `10pm–6:30am`) & Daily time limit pills (`60m`, `90m`, `2h`, `3h`).
    - **"+ Add another child"** button.

13. **Tab 3: School (`ParentSchool`) — 3 Segmented Sub-tabs (`Homework` | `School shop` | `Orders`)**
    - **Homework segment:**
      - Child switcher pills (if >1 child).
      - **"💬 [Class] chat"** buttons opening a **Read-Only Class Chat Modal**.
      - 4-card KPI strip: `To do`, `Overdue`, `Handed in`, `Marked`.
      - Assignment/Quiz/Lesson cards with status pills and green **TEACHER FEEDBACK** highlight boxes.
    - **School shop segment:**
      - School switcher pills (if multiple schools), school ABN & pickup info, test-mode banner (when non-live).
      - Success order confirmation banner with **"See orders"** shortcut.
      - Items grouped by category (`👕 Uniform`, `✏️ Stationery`, `🚌 Excursions & camps`, `🎟️ Events`, `🥪 Canteen` with allergen warning, `📚 Books`, `🛍️ Other`).
      - Item card: purple `"[Child] let you know"` badge if requested by child, stock badge (`Only X left` / `Out of stock`), price, required/optional + due date, size/option pills, colour pills, **"Add"** button.
      - **Sticky Bottom Cart Drawer** (when cart > 0): line items with `✕` remove, child selector (`For [Name]`), optional Coupon code input, **"Pay $X with Face ID"** CTA.
    - **Orders segment:**
      - Order cards with status pill (`Waiting for payment`, `Paid`, `Ready to collect`, `Collected`, `Cancelled`, `Refunded`), line items, total/discount/refund info, order ID, **"Cancel order"** danger button (with Face ID).

14. **Tab 4: Learning (`Learning`)**
    - **From your kids:** Purple cards when a child clicked *"Let my parent know"* on a teacher-assigned resource (`View` button).
    - **Learning Library:** Catalog cards from verified publishers (`Paid partner` pill, year level, format, AUD price).
    - **Learning offers:** Opt-in switch + partner offer cards (when opted in).
    - **For publishers: partner plans:** Info cards (`Starter`, `Growth`, `School Partner`).

15. **Tab 5: Account (`Account`)**
    - Green Safety card → **"See safety & security"** (opens `SafetyInfo`).
    - **Parent Profile Card** (`✓ Verified adult · ref IDV-...`).
    - **Family Plan Card** (plan name, price, trial/active/cancelled status, renewal date, **"Manage plan"**, **"Restore purchase"**).
    - **Your Data Card:** **"Download my data"** (JSON share sheet) + **"Delete account"** (two-step confirmation + Face ID).
    - **"Sign out"** button.

16. **Safety & Security Screen (`SafetyInfo`)** *(accessible from Parent Account & Teacher Header)*
    - 3 audience tabs (`Parents` | `Schools` | `Authorities`).
    - Feature cards with **`✓ In the app`** (green) or **`Before launch`** (amber) status pills.
    - Contact & emergency numbers card (`1800 55 1800` Kids Helpline, `000` emergency).

---

### Flow D — Child App (`ChildHome`, `ChildLearn`, `ChatScreen`) — 4 Bottom Tabs

Bottom Tab Bar: **Chats 💬** · **Friends 🤝** · **Learn 📚** · **Help 🛟**

17. **Tab 1: Child Chats (`Chats`)**
    - Top bar: Horizontal Peerpod logo, screen-time pill (`12/90m`, amber when limit reached), child emoji avatar.
    - Greeting: `"Hi [First name] 👋"`.
    - Contextual top banners (shown when applicable):
      - **Daily time limit reached** banner (friend/group chats closed until tomorrow; Classwork & Help stay open).
      - **Account paused for safety review** banner.
      - **Conduct Hold (`HoldSteps`)** card: either *"Your messages are paused"* (waiting for parent unlock, showing the held message) OR *"Your messages are stopped"* with 2-step flow (`1. Delete the message` button → `2. Say sorry to [Name]` apology text box + `"Send my apology"`).
      - **Plan ended** banner.
    - Chat list cards: Avatar, Name, `Class` or `Paused` pill, last message preview (`You: ...`), relative timestamp (`5m`, `2h`).

18. **Chat Conversation Screen (`ChatScreen`)** *(used by both Child & Teacher)*
    - Header: Back arrow, Avatar + Chat/Class Name, right badge (`🛡️ Protected` green for friend/group, `Teacher can see` blue for class).
    - Optional class notice (`"Class chats are visible to the teacher and parents."`).
    - Message list:
      - Outgoing blue bubbles / incoming white bordered bubbles (with sender name in groups/classes).
      - **Photo bubbles** (`220×220` rounded image).
      - **Masked words caption** (`"Some words were hidden"`).
      - **Blocked message safety card** (amber card explaining message/photo wasn't delivered and parent was told).
      - **Wellbeing Support Card (`support`)**: purple card (*"Are you OK?"* / *"[Name] might need some help"* + Kids Helpline `1800 55 1800` + **"Call Kids Helpline →"** tap-to-call).
      - Long-press incoming message to **Report** (shows `"Reported. A grown-up on our safety team will look at it."`).
    - Inline pre-send safety banners above composer:
      - **Caution banner** (if peer has recent risk warning signs): *"Stay safe: never share where you live..."*
      - **Personal-info protection card (`protectNote`)**: blue card *"🛡️ Not sent, to keep you safe"* + **OK**.
      - **Think Again nudge (`rethink`)**: amber card *"💭 Think again?"* with **"Change it"** (puts text back in input) and **"Send anyway (counts as a warning)"**.
    - Bottom Composer: 📷 Photo picker button, rounded `Message` input, circular Blue `↑` Send button (or `"Messaging is paused right now"` footer when paused/quiet hours/limit reached).

19. **Tab 2: Friends (`Friends`)**
    - **Your friend code card:** Scannable QR code (`150×150`), large spaced code (`K7PM3QXA`), in-person safety note.
    - **Add a friend:** Code text input + **"📷 Scan friend's QR code"** button + **"Send friend request"** CTA.
    - **Full-Screen Camera QR Scanner Modal:** Dark viewfinder with Back header for scanning a friend's QR code.
    - **Your friends list:** Active friends (tap to select for group chat) and pending friends (`Waiting for parents` pill).
    - **Make a group chat** section (shown when >1 active friend): Group name input + **"Create group (N)"**.

20. **Tab 3: Learn (`ChildLearn`)** *(zero prices shown)*
    - **Your school needs** cards (required shop items flagged by school): emoji, item name, school & due date, **"Let my parent know"** button (or `✓ Your parent has been told`).
    - **Class sections:** Class title, teacher name + `✓ verified teacher`, **"Class chat"** button, green **Personal Progress Bar** (`X of Y done`), post cards:
      - **Lesson** (`🎓`): **"Mark as done"** / `✓ Done`.
      - **Assignment** (`📝`): status pill (`To do` / `Due ...` / `Overdue` / `Handed in` / `Marked 8/10`), teacher feedback box, **"Hand in my work"** / **"Change my hand-in"**.
      - **Quiz** (`❓`): **"Start quiz · N questions"** / **"See results (score)"**.
      - **Announcement** (`📣`).
    - **From your teachers** (assigned Learning Library resources): **"Let my parent know"** button.

21. **Assignment Hand-In Screen (`HandIn`)**
    - Assignment title & instructions, multiline answer input, optional photo preview + **"📷 Add a photo"**, privacy note (*"Only your teacher and your parents can see your work."*), **"Hand it in"** CTA.

22. **Quiz Screen (`Quiz`)**
    - Optional score hero banner after submission (`8/10` — *"Perfect! 🎉"*).
    - Numbered question cards with tappable option rows (selected = blue, post-submit = green `✓` / red `✗`).
    - **"Finish quiz"** CTA + single-attempt notice.

23. **Tab 4: Help (`Help`)**
    - Purple **Kids Helpline** card (`1800 55 1800`, **"Call Kids Helpline"**, **"Chat online"**).
    - Red **Emergency 000** card (**"Call 000"**).
    - **How to report a message** card (press & hold explanation).
    - **Staying safe** tips card + eSafety link.
    - **"Sign out of this phone"** button.

---

### Flow E — Teacher App (`TeacherHome` & `TeacherShop`)

24. **Teacher Home (`TeacherHome`)**
    - Header (`My classes` / `School shop`, **Safety**, **Sign out**) + top segmented pill switcher (`Classes` | `School shop`) when authorised as shop manager.
    - Teacher status card (`✓ Verified teacher` or `Waiting for approval` amber card with **"Check again"**).
    - Class cards showing name, year level, subject, student count, and `Class code`.
    - **New class** creation card + **Learning offers for teachers** opt-in toggle.

25. **Class Detail (`ClassDetail`)**
    - Shareable `Class code for parents` highlight card + **"Open class chat"** CTA.
    - Enrolled students pill list (avatar + first name).
    - **Post to the class** composer card: Kind chips (`Assignment`, `Quiz`, `Lesson`, `Announcement`), Title, Details/Instructions, optional Due Date & Max Mark, plus interactive **Quiz Builder** (up to 20 questions, 2–4 options each, tap circle to mark correct answer).
    - Class posts feed with `"See hand-ins"` / `"See results"` (`X to mark` badge).
    - **Learning Library** assign list (`Assign` / `Assigned` pill).

26. **Hand-Ins & Marking Screen (`HandIns` & `Marking`)**
    - Student submission list (`Waiting`, `To mark`, `Marked 8/10`).
    - Tap submission to open **Marking view**: student text + full-width homework photo (`AuthImage`), Mark input, Feedback textarea, **"Return to student"** CTA.

27. **Teacher School Shop Manager (`TeacherShop`) — 4 Segmented Sub-tabs (`Orders` | `Items` | `Coupons` | `Reports`)**
    - School header card (`Shop open/closed`, `Payments connected`, `School pays Stripe fees` pills).
    - **Orders:** Status pills (`Paid – to pack`, `Ready`, `Collected`, `Cancelled`, `Refunded`), **"Ready to collect"**, **"Collected"**, **"Cancel"**, **"Full refund"**, inline **"Partial refund ($)"** input + button.
    - **Items:** Item cards with category/stock/required/variant pills, **"+10 stock"**, active toggle, and **Add an item** form (name, description, category chips, AUD price, sizes/options, colours, stock, low-stock threshold, canteen allergens, `"Students need this"` toggle + class/due date).
    - **Coupons:** Active toggle list + **Create discount coupon** form (`%` or `$` off, max uses).
    - **Reports:** Sales summary card (Net, Gross, Discounts, Refunds, Order counts), Low-stock inventory warning card, Top items list.

---

## 5. Instructions for Stitch AI

Please design **modern, cohesive mobile UI screens (390×844 viewport, iOS & Android friendly)** covering these core flows with the exact brand palette (`#0A7CF0`, `#8E24AA`, `#0E1A45`, `#FBC02D`, `#F7F8FC`) and safety rules above:
1. **Onboarding & Auth:** Welcome screen, Parent Sign Up, Child Pairing, Teacher Sign Up.
2. **Parent Setup & Lock:** 5-step wizard (Email code, Adult ID check, Add Child, Face Age Check, Plan Selection) + Biometric Lock screen.
3. **Parent App:** Alerts tab, Family tab (approvals, child card, controls), School tab (Homework, Shop + Cart, Orders), Learning tab, Account tab + Safety & Security screen.
4. **Child App:** Chats list (with screen-time pill & conduct-hold card), Chat conversation (with *Think again* nudge, *Protected* banner, & Kids Helpline card), Friends tab (QR code + scanner), Learn tab (progress bar, Hand-in, Quiz), Help tab.
5. **Teacher App:** Classes list, Class Detail (with Quiz builder & Hand-in marking), and School Shop Manager (Orders, Items, Coupons, Reports).

Keep typography crisp, layouts airy and thumb-friendly, and make every safety state visually unmistakable without feeling scary for kids aged 10–15.
