# Peerpod production handover

**Status date:** 25 December 2026

## 20% project payment milestone

- [x] Initial 20% development milestone reached based on locally completed application, server, moderation and website work.
- [ ] Commit and push all source changes to the client-owned GitHub repository.
- [ ] Confirm repository ownership and developer access under the client's Gmail-created GitHub account.
- [ ] Attach the updated checklist to the milestone-payment request.

## Completed locally

- Added a child Help screen that sends a safety help category and details to the server.
- Added a human-review moderation case and parent alert for child Help requests.
- Fixed friendships between siblings owned by the same parent to require one approval, not two.
- Added production configuration validation and disabled mock identity checks in production.
- Added timeout and bounded retry handling for Veriff, Stripe, PhotoDNA, text/image moderation and Expo Push.
- Added production-ready, responsive website store controls that activate from one store-link configuration file.
- Verified app type-checking, app linting, moderation tests, Expo web build and server type/build output.

## External work is blocked

- GoDaddy DNS, cPanel, public domain, Australian database and persistent storage.
- Production SMTP mailbox, SPF, DKIM, DMARC and verified sender names.
- Microsoft PhotoDNA application approval and key.
- Veriff production account; Sandbox may be used for local test credentials.
- Text/image moderation and grooming-detection provider accounts and production secrets.
- RevenueCat account, entitlement mapping, App Store/Google Play products and subscription webhook secret.
- Stripe platform and webhook configuration plus school connected accounts.
- Apple Developer organisation account, D-U-N-S, App Store Connect access and APNs key.
- Google Play organisation account, D-U-N-S, Play Console access, FCM V1 credential and Android upload signing.
- Official App Store and Google Play listing URLs.
- Apple/Google review accounts and live legal/support URLs.
- Repository ownership transfer, if the client/company owner is not already the GitHub owner.

## Client credentials and approvals required

Provide access through client-owned accounts; do not send passwords or private keys in chat.

| Area | Required from client |
|---|---|
| Domain/hosting | GoDaddy account access or DNS operator; cPanel/admin access; server IP; Australian PostgreSQL details; persistent storage and backup access |
| Email | Domain mailbox names; SMTP host/port/user/password or SMTP relay URL; approved sender and business address |
| ID/age | Veriff Sandbox or production API key/shared secret/base URL/callback URL; privacy and contract approval |
| Moderation | PhotoDNA key/endpoint after approval; text classifier credentials; image classifier/Sightengine credentials; verified moderation thresholds |
| Payments | Stripe live secret and webhook secret; connected school account identifiers; product/platform fee decision |
| Subscriptions | RevenueCat public key and webhook secret; approved AUD prices, trial, renewal and cancellation terms |
| Push | Apple APNs key plus EAS upload; Google FCM V1 credential plus EAS upload |
| Store | Apple and Google organisation registrations, D-U-N-S data, developer invitations, support email and legal URLs |
| Ownership | GitHub transfer/owner confirmation; EAS ownership; domain, hosting and provider account ownership |
| Operations | Named child-safety contact, escalation rota, school approval process and Australian legal review approval |

## Production configuration

Set `server/.env.example` values in the client-controlled production secret environment. The server deliberately refuses to start in production with mock ID verification, placeholder database/public URLs or missing mail, subscription, Stripe, text moderation, image moderation and known-abuse matching configuration.

The store-link configuration is in [store-links.js](01-source/peerpod/website/store-links.js). Set `window.PEERPOD_STORE_LINKS.apple` and `window.PEERPOD_STORE_LINKS.google` only after the official listings are live.
