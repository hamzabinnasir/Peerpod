# Peerpod launch-readiness checklist

**Status date:** 25 December 2026  
**Scope:** Work that can be assessed or prepared locally. Third-party account creation, provider selection, paid integrations, and their pricing are deferred as instructed.

## Status key

- **Done (local evidence):** the code or static files exist; this does not imply production verification.
- **In progress:** locally prepared, but an external environment, review, or test is still needed.
- **Pending:** not yet completed and required before the relevant launch gate.
- **Deferred:** intentionally excluded from this pass at the user's direction.

## Completed locally

- [x] Added and typechecked a child Help screen flow that creates a safety moderation case and alerts the parent.
- [x] Fixed friendship approval so two siblings under the same parent require only one parent approval.
- [x] Added timeout and bounded retry handling to Veriff, Stripe, PhotoDNA, classifier and Expo Push HTTP calls.
- [x] Added production fail-fast validation for provider, SMTP, Stripe, subscription, moderation and placeholder configuration.
- [x] Added responsive website app-download controls with a client-configurable store-link script; listings remain disabled until official URLs are supplied.

- [x] Added a homepage app-download section and header/footer links to it on all seven website pages. Store buttons are deliberately disabled and say “Coming soon”; no listings exist yet.
- [x] Added/synchronized the website page-generator changes and updated the site copies under `06-website/` and `01-source/peerpod/website/`.
- [x] Linked the Android package to the client Firebase project file and set the app's Expo owner/project ID to the supplied client project. The Android package and iOS bundle ID are `au.com.peerpod.app`.
- [x] Confirmed push-token registration and Expo push dispatch code exist. This is implementation evidence, not proof of delivery on production devices.
- [x] Updated server SMTP configuration to accept individual SMTP fields as well as `SMTP_URL`; updated the example configuration. No real mail-delivery test has been completed.
- [x] Documented the current Node, PostgreSQL, storage, scheduled-job, and WebSocket requirements for hosting assessment.
- [x] Reviewed existing project and legal documents and corrected stale implementation statuses in the developer guide.

## In progress / needs external verification

- [ ] **Website publication:** replace business/contact placeholders, publish the pages on the client's domain, verify HTTPS and every route, and use the final approved legal text. The waitlist form posts to the API; verify it against the deployed API and confirm consent/unsubscribe behavior in a production-like test.
- [ ] **Domain and business email:** configure GoDaddy DNS and cPanel mail only after confirming the client's authoritative DNS, server IP, mailbox names, SMTP details, and mail-provider records. Verify SPF, DKIM, DMARC, TLS, transactional delivery, bounce handling, and inbound replies.
- [ ] **Hosting compatibility:** obtain the actual cPanel plan and verify Node `>=22.18`, persistent Node process support, PostgreSQL 14+, reverse-proxy/WebSocket upgrade support for `/realtime`, cron, TLS, writable persistent photo storage, and off-host backups. None has been confirmed against the client's host.
- [ ] **Production configuration:** replace placeholder API URLs and provider values in `eas.json` and server configuration using client-controlled secrets. Do not commit credentials.
- [ ] **Android push:** the Firebase Android file is present locally and ignored by Git. Upload the matching FCM V1 service-account credential to the client's EAS project through the approved EAS credential workflow; do not put the private key in the repository or cPanel.
- [ ] **iOS push:** create/configure an APNs key in the client-owned Apple Developer account and EAS. No APNs key is present in the supplied materials.
- [ ] **Real-device push validation:** rebuild the app, install on physical Android and iOS devices, register fresh tokens, and test foreground/background/terminated delivery, token rotation, notification permissions, and logout/account deletion.
- [ ] **Photo safety gate:** keep public photo sharing disabled until both image moderation and known-abuse image matching are configured and independently tested. Confirm the production API fails closed when either required capability is unavailable.
- [ ] **Operational safety:** approve a staffed incident-response rota, child-safety point of contact, escalation/reporting process, record-handling procedure, and teacher/school authorization workflow before enrolling real children.

## Pending launch gates

- [ ] Obtain an Australian legal review of the product's classification under the social-media minimum-age rules, Privacy Act/Children's Online Privacy Code, Online Safety Act, child-safety obligations, consumer law, direct marketing, and school-facing terms. This repository is not legal clearance.
- [ ] Complete a project-specific Privacy Impact Assessment and data-flow/vendor/retention review. Confirm what the ID-verification provider actually receives, retains, and processes, including any biometric data and overseas disclosures.
- [ ] Finalize and publish the Terms, Privacy Policy, Child Safe Policy, Teacher Code, and any school/publisher agreements after legal review; replace all placeholders and align the website, app, backend, and store disclosures.
- [ ] Confirm the latest Children's Online Privacy Code status and applicability with OAIC or counsel. Earlier project documentation named 10 December 2026 as a target; that date has passed, but current registration/start status could not be verified from the accessible official material.
- [ ] Verify which state/territory jurisdictions and school types are in the initial launch. Complete the corresponding Working With Children Check, mandatory-reporting, child-safe-standard, school authorization, and procurement assessments.
- [ ] Complete an authorized security review, privacy/security testing, accessibility audit, performance/load test, and restore test for both database and uploaded files.
- [ ] Test all flows against a production-like PostgreSQL deployment and real devices. Current `npm test` is blocked in this workspace because PostgreSQL is not available on the configured local port 5433.
- [ ] Resolve the ownership requirement: the current GitHub repository is under `hamzabinnasir/Peerpod`; move/transfer it to the client or company and grant the development team least-privilege access. This requires an authorized GitHub owner/admin.
- [ ] After legal, operational, infrastructure, provider, and store-account gates are clear, prepare review accounts, final listings, signing, production builds, and staged releases.

## Deferred at the user's direction

- [ ] Microsoft PhotoDNA application/approval and live connection.
- [ ] Veriff or other identity/age provider selection, pricing verification, contract, and live integration.
- [ ] Apple Developer and Google Play organization registrations, D-U-N-S work, and paid account setup.
- [ ] Text/image moderation and grooming-detection vendor accounts and live production integrations.
- [ ] RevenueCat, Stripe Connect, and remaining paid-provider integrations and pricing.
- [ ] Client EAS account credentials beyond the local project linkage; EAS FCM/APNs credential setup is still pending as listed above.

## Roadmap and timing

1. **Legal and product gate:** counsel decides the age-restriction classification and approves child-safety/privacy operating model.
2. **Client infrastructure gate:** confirm repository ownership, hosting capabilities, DNS, production email, database, storage, backups, and monitoring.
3. **Deferred integrations:** after explicit approval, configure providers and verify costs/contracts before paid activation.
4. **Build and validation:** production-like deployment, Android/iOS builds, physical-device and end-to-end testing, security/accessibility/performance/restore testing.
5. **Submission and controlled release:** complete store forms and review materials, submit, address review feedback, then launch with staffed monitoring.

**No reliable completion or submission date can be quoted yet.** The hosting plan, legal classification, provider approvals, account registrations, and store review outcomes are unresolved. Do not treat the roadmap as a promised duration.

## Client decisions or access genuinely required

- Written approval of the product's permitted age range and intended launch states/school types after counsel reviews the under-16 rules.
- Client/company business identity and approved public support, privacy, safety, and school contact details.
- Authorized DNS/cPanel access or an operator who can perform the changes; hosting plan/version and server/database details.
- Client-owned Apple/Google/EAS credentials and provider decisions when the deferred work resumes.
- Authorization from the current GitHub owner to transfer repository ownership or add the client as an owner.
- Named, trained child-safety contacts and confirmed coverage/escalation responsibilities.

Do not send passwords, `.env` files, API keys, service-account JSON, APNs keys, or private credentials in chat.
