# Australian regulatory and platform-readiness research

**Prepared:** 24 December 2026  
**Project context:** Peerpod is designed for children aged 10–15, with parent, teacher, school-administrator, classroom, messaging, photo/homework, school-shop, and subscription functionality.

> **Important:** This is a technical research summary, not legal advice, a compliance certification, or approval to launch. Peerpod's exact legal classification depends on its actual features, audience, operation, and contracts. An Australian lawyer with online-safety, privacy, and child-safety experience must review the product and final documents before public launch.

## Executive assessment

Peerpod is a child-directed service with communication and user-generated content, identity/age checks, school relationships, and commercial functionality. That combination creates material privacy, online-safety, child-protection, consumer, and app-store obligations. Existing app controls and draft policies are useful engineering evidence, but they do not prove compliance or operational readiness.

The most important unresolved legal question is whether Peerpod, as actually operated, is a “social media service” or falls within an exclusion under Australia's social-media minimum-age framework. The product's education/school purpose and parent-approved contacts do not by themselves establish an exclusion. Obtain a written legal assessment before accepting under-16 users or deciding how age assurance will work.

The prior project guide treated 10 December 2026 as the Children's Online Privacy Code registration target. That date has passed. The former OAIC code URL returned 404 during this review, and accessible official material did not establish the final Code's registration or commencement status. Confirm the current position directly with OAIC/the Federal Register and counsel; do not rely on the old guide's date as proof of status.

**Launch recommendation:** do not open public photo sharing or enroll real children until legal review, production moderation and known-abuse image matching, staffed escalation, hosting/security/backup verification, and end-to-end testing are complete.

## 1. Australian laws and regulatory areas

### Social-media minimum age and Online Safety Act

The *Online Safety Amendment (Social Media Minimum Age) Act 2024* is in force. The framework requires covered age-restricted social-media platforms to take reasonable steps to prevent under-16s from having accounts; it does not make children or parents liable merely for a child's account. Whether Peerpod is covered depends on statutory definitions, prescribed exclusions, and its real-world functions, not only its product description. Seek written advice on the current Act and rules and, if needed, a classification view from eSafety before launch.

Separately, obtain a service-by-service assessment under the *Online Safety Act 2021*, applicable online-safety codes/standards, and eSafety's Basic Online Safety Expectations. The legal review should map Peerpod's private messaging, group/class chat, image sharing, reporting, and moderation functions to relevant service categories and obligations. eSafety pages were timing out during this research; this report therefore does not claim a complete current code/standard mapping.

### Privacy Act, children's privacy, and the Children's Online Privacy Code

Where the *Privacy Act 1988* applies, the Australian Privacy Principles require appropriate transparency, collection/use limitation, security, access/correction, and controls for overseas disclosures. OAIC describes Privacy Act coverage as including businesses above the small-business turnover threshold and specified exceptions; the client's turnover, corporate relationships, and activities must be checked rather than assumed. The Privacy Act also has extra-territorial reach in relevant cases.

OAIC guidance says there is no fixed age at which a child can make every privacy decision. Capacity is generally assessed case by case; if that is impractical, OAIC describes a general assumption that a person over 15 may have capacity unless there is reason to doubt it. This is guidance, not a universal consent-age rule. Parent/guardian involvement does not replace clear child-appropriate explanations, fair handling, or assessment of the purpose and context.

Peerpod should complete a Privacy Impact Assessment before production. It should cover child and parent accounts, messages/photos/homework, school and teacher records, device/push tokens, verification references, payment/subscription records, safety reports, retention/deletion, access roles, vendors, and data flows outside Australia. Confirm the ID provider's actual collection and retention of identity documents, selfie/biometric templates, and verification outputs. Do not claim that Peerpod itself never handles ID images unless verified from the complete provider flow and contract.

The Privacy Act does not create a blanket Australian-only data-hosting rule for every private service. APP 8, contracts, public-sector/school requirements, and applicable state/territory rules may nevertheless constrain overseas disclosures or storage. The existing guide's claim that all data is stored in Australia must not be published until every database, email, push, identity, moderation, analytics, backup, and support path is verified.

The Notifiable Data Breaches scheme requires covered entities to notify affected people and OAIC where an eligible breach is likely to result in serious harm. Prepare a written incident plan, decision owner, evidence-preservation process, response contacts, and vendor notification clauses. Confirm statutory recordkeeping and retention periods with counsel; there is no general one-size-fits-all “keep everything for 365 days” rule.

**Children's Online Privacy Code status:** the old OAIC code page could not be retrieved (404) and the project guide's 10 December 2026 target is now past. Verify whether a Code has been registered, its commencement/transitional dates, coverage, and any updated OAIC materials before finalizing the Privacy Policy or product defaults.

### Child-safe practice, abuse escalation, and school roles

The Australian Human Rights Commission's National Principles for Child Safe Organisations are an endorsed framework covering governance, children's participation, family/community involvement, suitable workers, complaints, training, safe online environments, review, and documented policies. They are a strong design/operational baseline, but state and territory laws can separately impose Child Safe Standards, Reportable Conduct Scheme, mandatory-reporting, and Working With Children Check requirements.

Before a school pilot, select the launch jurisdictions and document:

- who verifies teachers and school administrators, including school authorization and any required state/territory checks;
- which roles require Working With Children Checks and how renewals/status are monitored;
- child-accessible report/block/help mechanisms and how promptly a report is triaged;
- an escalation matrix for grooming, threats, suspected abuse/CSAM, imminent danger, and law-enforcement or regulator requests;
- evidence preservation, restricted access, lawful disclosure, staff training, coverage outside business hours, and handover;
- how parents, schools, children, eSafety, police/ACCCE, and other authorities are contacted where legally appropriate.

The codebase's report/block/filter and safety-console features are not a staffed safety operation. No 24/7 coverage or trained response team has been verified.

### Commercial messages, consumer claims, and subscriptions

The *Spam Act 2003* requires consent for commercial electronic messages, accurate sender identification, and a working unsubscribe facility. The current server includes explicit waitlist consent handling and one-click unsubscribe for learning-offer emails; production delivery, consent wording, suppression behavior, business identity/address, and email authentication still need testing. Keep transactional messages distinct from marketing content and honor opt-outs.

Review all website, store, in-app, and onboarding claims against functioning production controls. Claims such as “every message/photo is checked,” “data is stored in Australia,” “ID documents are never stored,” or “24/7 safety” must be supported by tested systems, contracts, and actual staffing. Unverified or absolute claims create consumer-law and trust risk.

Subscription prices, trial length, renewal notices, cancellation steps, and school-shop payment treatment in the existing store guide are planning assumptions, not verified account configuration or legal advice. Validate current Apple/Google rules, Australian consumer requirements, tax treatment, and provider terms before publishing prices or activating paid features.

### Cybersecurity, data retention, storage, and resilience

Apply APP 11 where applicable and use a documented threat model, least-privilege access, MFA, secret rotation, patching, secure logging, encryption, key management, vulnerability response, vendor review, and tested restore procedures. The ACSC Essential Eight is a useful security baseline, but it is not automatically a statutory certification for this private app.

Current code stores uploaded files on local disk by default; the database backup process does not automatically protect photo storage. Production design must define encrypted backups, off-site copies, retention/deletion, restore objectives, access controls, and a restore drill. Keep application secrets outside the repository and web root. Validate TLS, database exposure, filesystem permissions, logging redaction, and incident alerting in the real host.

The server requires Node `>=22.18`, PostgreSQL 14+, writable persistent photo storage, scheduled job execution, and WebSocket upgrade support on `/realtime`. `cPanel` suitability cannot be confirmed without the actual plan, runtime, proxy configuration, database availability, cron support, storage limits, and host-provider confirmation.

### App Store and Google Play requirements

These are platform review policies, not substitutes for Australian legal advice:

- **Apple App Review:** user-generated-content services need objectionable-content filtering, a report mechanism with timely response, user blocking, and published contact information. Apple also expects complete review access, working backend services, accurate privacy information, and child-appropriate experience. Review approval is not guaranteed.
- **Google Play Families:** if children are in the target audience, declare the target audience accurately, disclose data collected through app code and SDKs, use child-appropriate APIs/SDKs, and meet the social-feature requirements, including safety reminders, adult action before child exchange of personal information, and parental management of social features.
- **Google Play Child Safety Standards:** current guidance says the policy applies to Anonymous/Random Chat apps and apps in the Social or Dating categories; covered apps need published CSAE standards, an in-app feedback mechanism, appropriate CSAM handling, legal compliance, and a child-safety point of contact. The appropriate Play category and exact applicability must be verified with counsel and in Play Console.
- Complete Apple age-rating/privacy forms and Google Play target-audience, Data safety, IARC, Families, and any child-safety declarations from actual production behavior, not draft documentation.

No official App Store or Play listing exists yet. The website buttons therefore remain disabled placeholders.

## 2. Peerpod implementation/readiness mapping

| Area | Evidence in project | Current status / required next step |
|---|---|---|
| Child/parent roles, approved contacts, parental settings, class/shop/subscription flows | React Native app and Node/PostgreSQL server implement the principal product areas | Code exists; production behavior, legal policy fit, and full end-to-end operation remain unverified. |
| Daily time controls and QR pairing | Client and server code paths exist | Developer guide updated from stale “not implemented” status; validate with integration tests/real devices. |
| Push notifications | Expo token registration and server dispatch code exist | Client Expo owner/project ID and Android Firebase config are set. EAS FCM credential is not uploaded; APNs is not configured; no real-device delivery test. Rebuild required after credentials/config changes. |
| Email | SMTP host/port/user/password config and `SMTP_FROM` fallback supported | No production SMTP test; domain SPF/DKIM/DMARC and mailbox ownership/permissions unverified. |
| Public website | Seven static pages; app-download section and routes added to all pages | Store links intentionally disabled; business/legal placeholders, domain publication, and production waitlist/API check remain. |
| Photo safety | Production server is designed to refuse image delivery when required classifiers/hash matching are missing | Keep photo sharing unavailable until configured and tested in the real production environment; verify the fail-closed path and do not present it as a live capability. |
| ID/age verification, text/image/grooming providers, billing | Adapters/configuration points exist | Live provider setup and costs are deferred. Do not describe the service as verified or fully moderated until these are connected and validated. |
| Hosting and backups | cPanel start/job scripts and health endpoints exist; server uses PostgreSQL and local file storage by default | Actual cPanel capabilities unknown; database and uploaded-file backup/restore not tested on the client host. |
| Legal documents | Draft Terms, Privacy, Child Safe, Teacher Code, and agreements are documented | Need Australian counsel review, accurate data/vendor mapping, company/contact details, and publication on the client domain. |
| Ownership | Current repository is `hamzabinnasir/Peerpod`; EAS project linkage is set to the supplied client owner | Repository and all services still need an ownership/access audit and authorized transfer/invitations where required. |

## 3. Source register

Official primary sources accessed for this review (accessed 24 December 2026):

1. [Online Safety Amendment (Social Media Minimum Age) Act 2024, Federal Register of Legislation](https://www.legislation.gov.au/C2024A00127/latest/text) — amending Act and legislative status.
2. [OAIC: Social Media Minimum Age — general resource](https://www.oaic.gov.au/privacy/your-privacy-rights/social-media-minimum-age/general-resource) — regulator-facing explainer; confirm current requirements with the Act and rules.
3. [Privacy Act 1988, Federal Register of Legislation](https://www.legislation.gov.au/C2004A03712/latest/text) — current consolidated Act; the register showed a compilation dated 10 December 2026.
4. [OAIC: Australian Privacy Principles guidelines](https://www.oaic.gov.au/privacy/australian-privacy-principles/australian-privacy-principles-guidelines) — APP interpretation and coverage summary; updated page stated 13 May 2026.
5. [OAIC: Children and young people](https://www.oaic.gov.au/privacy/your-privacy-rights/more-privacy-rights/children-and-young-people) — capacity and child privacy guidance.
6. [OAIC: Privacy impact assessments](https://www.oaic.gov.au/privacy/privacy-guidance-for-organisations-and-government-agencies/privacy-impact-assessments) — PIA recommendation and process.
7. [OAIC: Notifiable data breaches](https://www.oaic.gov.au/privacy/notifiable-data-breaches) — breach notification overview.
8. [Spam Act 2003, Federal Register of Legislation](https://www.legislation.gov.au/C2004A01214/latest/text) — consent, sender identification, and unsubscribe provisions.
9. [Australian Human Rights Commission: Child safe organisations](https://humanrights.gov.au/resource-hub/resources-for-organisations-businesses/child-safe-organisations) — National Principles and implementation resources.
10. [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) — user-generated content, safety, review access, privacy, and child-appropriate experience.
11. [Google Play Families Policy](https://support.google.com/googleplay/android-developer/answer/9893335?hl=en) — target audience, data, SDK, and social-feature requirements.
12. [Google Play: Child Safety Standards policy guidance](https://support.google.com/googleplay/android-developer/answer/14747720?hl=en) — policy scope and operational expectations.

### Research limitations

- eSafety pages for the social-media age restrictions and Basic Online Safety Expectations timed out during retrieval. Their current detailed requirements were not independently verified here.
- The prior OAIC Children's Online Privacy Code URL returned 404. A current registered Code, its scope, and commencement date were not verified; confirm through OAIC and the Federal Register.
- This review does not determine the client's Privacy Act coverage, Peerpod's statutory classification, state/territory duties, exact provider terms, pricing, or store-account eligibility.
- This report should be refreshed after counsel confirms the product model and after any material legal, platform-policy, or provider changes.
