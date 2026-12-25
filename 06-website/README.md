# Peerpod website

Static pages: `index.html` (home), `safety.html` (Safety & security, built from `shared/safety-facts.json` by `build-safety.py`), `terms.html`, `privacy.html`, `child-safe.html`, `teacher-code.html`, and `support.html`, plus the logo and favicon assets. No build step: upload all the files to any static host (Netlify, Vercel, Cloudflare Pages, S3 + CloudFront, or the server's `public/` folder).

Logo files come from `assets/brand/` (vector SVGs there are the masters). The original supplied logo is kept unchanged at `assets/peerpod-logo.png`.

## Before going live
1. Replace `[Support email]`, `[Safety email]`, `[Schools email]`, `[Company name]`, `[ABN]`, and `[Address]` only with client-approved business details.
2. The Terms, Privacy, Child Safe, Teacher Code, and Support pages exist in this folder. They still need legal review, final approved content, and publication on the client's domain.
3. The waitlist form posts to the configured API's `/waitlist` endpoint and records consent. Set the real API URL, then test consent, duplicate signup, email handling, unsubscribe/suppression, and error states against the deployed service.
4. Fonts load from Google Fonts (Nunito). Self-host if you prefer no third-party requests; disclose third-party requests where required.
5. Add analytics only after vendor review, implementation, and accurate privacy disclosures.
6. The homepage has App Store and Google Play buttons marked “Coming soon”; header/footer links on every page route to this section. Replace the disabled buttons with official listing URLs only after the listings are published.
7. Verify HTTPS, mobile layout, accessibility, all seven page routes, and the deployed forms before launch.

`screenshots/` shows the page at desktop (1280 px) and phone (390 px) widths.
