# Peerpod demo runbook

Seed a complete demo dataset, preview it on a phone, and record the client
demo video in flow order. Demo data lives on the development database only
(currently Supabase Sydney via `server/.env`). Never seed production — the
script refuses to run when `NODE_ENV=production`.

## 1. Seed / reset the demo

From `01-source\peerpod\server`:

```powershell
npm run seed:demo
```

- Idempotent: the script deletes only demo-owned rows (demo emails, demo
  codes, the demo school/publisher, `[DEMO]`-marked safety rows) inside one
  transaction, then inserts the dataset fresh. Re-running resets pairing
  codes, order states, the pending teacher and the safety case to a known
  state. Real accounts/data are never touched.
- Optional custom password: set `DEMO_PASSWORD` (12+ characters) before
  running. Default is documented below — change it before sharing the demo
  beyond your own machine.
- Expected counts: 1 admin, 1 school, 1 school admin, 2 teachers, 2 parents,
  2 children, 2 subscriptions, 1 friendship, 2 chats, 5 messages, 1 class,
  2 enrolments, 4 class posts, 1 submission, 1 publisher, 1 library item,
  1 offer, 4 shop items, 2 orders, 1 moderation case, 1 alert, 1 waitlist entry.

## 2. Demo credentials

Password for every demo account: `PeerpodDemo123!`
(or your `DEMO_PASSWORD` if you set one)

| Role | Email / code | Notes |
| --- | --- | --- |
| Platform admin | `demo.admin@peerpod.example` | Safety console at `/console` |
| School admin | `demo.schooladmin@peerpod.example` | Approves teachers, bulk imports |
| Teacher | `demo.teacher@peerpod.example` | Approved, also shop manager |
| Pending teacher | `demo.pending.teacher@peerpod.example` | Approve live via school admin |
| Parent 1 | `demo.parent1@peerpod.example` | Child: Ava (12), shop orders, offer, alert |
| Parent 2 | `demo.parent2@peerpod.example` | Child: Liam (11) |
| Child pairing code | Ava `DEMOAVA1`, Liam `DEMOLIAM` | Single-use, 7 days; regenerate in parent app if used |
| Child invite code | Ava `DEMOAV01`, Liam `DEMOLI01` | Friend-request QR/code |
| Class join code | `DEMO26` | Demo Year 6 Maths |

Both parents are email-verified and ID-verified with an active yearly family
subscription. Both children have passed the age check. Screen-time limit is
90 minutes/day and quiet hours are 21:00–07:00 for both children.

## 3. Phone preview addresses

Backend and Expo are expected to be running detached on the laptop:

- Backend health: `http://192.168.100.16:4000/health`
- Admin console: `http://192.168.100.16:4000/console`
- Expo Go: enter `exp://192.168.100.16:8081` manually

Phone and laptop must be on the same Wi-Fi. If the laptop IP changes, update
the addresses and restart Expo with
`EXPO_PUBLIC_API_URL=http://<new-ip>:4000`. Expo Go is fine for UI flows;
purchases and remote push need a development build for full fidelity.

## 4. Video recording script (in order)

Record each segment signed in as the role shown. Narrate honestly what is
live vs sandbox (see section 5).

1. **Parent** (`demo.parent1`): show Ava on the family screen, verified ID
   status, active family plan, unread safety alert. Open the alert and show
   the parent is told a flagged message was not delivered.
2. **Child pairing**: in the parent app generate/show Ava's pairing code
   (or use seeded `DEMOAVA1` on a fresh seed), sign Ava in on the child
   device, show her home screen, friends and classes.
3. **Friend approval + chat safety**: show Ava and Liam are approved friends
   (both parents approved), open their chat with the seeded safe messages.
   Send a new safe message live. Explain blocked content never reaches the
   other child and both parents/safety team are alerted — do not type real
   harmful content for the video; the seeded `[DEMO]` case covers this.
4. **Teacher class/homework** (`demo.teacher`): open Demo Year 6 Maths
   (join code `DEMO26`, 2 students), show the lesson, assignment,
   announcement and quiz posts, the class chat welcome message, and Ava's
   submitted homework ready to mark. Optionally return it with a mark live.
5. **Child class view** (Ava): show the lesson marked done, homework
   hand-in, and take the fractions quiz for an instant score. Show Liam's
   view briefly if a second device is available.
6. **Library/offer** (Parent 1): open Learning — the verified publisher's
   Fractions Workbook, Ava's "let my parent know" request, and the demo
   offer delivered only because the parent opted in. Note children never
   see prices.
7. **Shop pickup + delivery** (Parent 1): open the school shop — 4 items
   including uniform sizes/colours with variant stock and a canteen item
   with allergens. Show the two paid orders: pickup ($47.00, collect from
   school office) and home delivery ($31.95 including $6.95 delivery fee).
   Place a new simulated order live if desired, choosing pickup or delivery;
   coupon `DEMO10` gives 10% off. Switch to the teacher shop view to show
   the same orders from the school side and the delivery on/off + fee settings.
8. **School admin approval + import** (`demo.schooladmin`): show the pending
   teacher queue with `demo.pending.teacher`, approve them live. Then demo a
   bulk import with the CSV formats below (classrooms first, then students).
   Note a school admin can only see/manage their own school.
9. **Admin console safety case** (`demo.admin` at `/console`): open the
   seeded "Demo safety review" case, show the deadline-sorted queue and the
   flagged message. Dismiss the case live (do not confirm it — confirming
   bans the child account; if you do, re-run `npm run seed:demo` to reset).
   Also show teachers, schools, publishers/library approval and the waitlist
   entry.
10. **Screen-time / quiet hours** (Parent 1 → Ava settings): show the
    90-minute daily limit and 21:00–07:00 quiet hours, and explain friend
    chat pauses at the limit while class chat stays open.
11. **Closing**: summarise what is sandbox vs production-pending (section 5),
    the cPanel audit/hosting next step, and that production accounts and
    approvals sit with the client.

### Bulk import CSV examples

Classrooms (`teacher_email,class_name,year_level,subject`):

```csv
teacher_email,class_name,year_level,subject
demo.teacher@peerpod.example,Demo Year 6 Science,Year 6,Science
```

Students (`parent_email,child_first_name,birth_year,class_join_code`).
Parents and children must already exist; import enrols them:

```csv
parent_email,child_first_name,birth_year,class_join_code
demo.parent1@peerpod.example,Ava,2014,DEMO26
```

Adjust the birth year to Ava's seeded year if the import reports no match
(seed uses current year minus 12).

## 5. Live vs sandbox vs mock — say this in the video

| Area | Demo state |
| --- | --- |
| App, backend, database, chat, classes, homework, shop logic, safety console | Live code on the development database (Supabase Sydney) |
| Parent ID / child age verification | Mock/sandbox outcome seeded as verified/passed; production needs an accredited provider |
| Family subscription | Seeded active demo subscription; RevenueCat keys are placeholders, store products not live |
| School shop payments | Simulated (`paymentsLive: false`, orders marked paid with simulated refs); Stripe Connect sandbox/live accounts pending client setup |
| Text/image moderation | Built-in rules live; AI classifier/Sightengine credentials need live verification with benign tests |
| CSAM hash matching | Not live — PhotoDNA/Google approval pending; Sightengine alone is not CSAM matching. No public media launch until approved matching + reporting process are live |
| Email | Seeded accounts are pre-verified; production needs custom-domain SMTP with SPF/DKIM/DMARC |
| Push notifications | Code wired; full real-device test needs a development build |

## 6. Reset instructions

- **Reset demo data:** re-run `npm run seed:demo` in `server\`. This restores
  pairing codes, the pending teacher, both paid orders and the open safety
  case, and clears demo sessions.
- **After approving the pending teacher or resolving the case on video:**
  re-seed before the next recording.
- **If a pairing code was used:** re-seed, or generate a fresh code from the
  parent app (15-minute expiry).
- **Remove demo data entirely:** there is no separate teardown command; the
  demo rows are confined to the demo emails/codes above on the development
  database. Do not point the seed at any production database.
