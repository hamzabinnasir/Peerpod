# Peerpod website

Static pages: `index.html` (home) and `safety.html` (Safety & security, built from `shared/safety-facts.json` by `build-safety.py`), plus `logo-horizontal.png`, `logo-stacked.png`, `favicon.png`. No build step: upload all the files to any static host (Netlify, Vercel, Cloudflare Pages, S3 + CloudFront, or the server's `public/` folder).

Logo files come from `assets/brand/` (vector SVGs there are the masters). The original supplied logo is kept unchanged at `assets/peerpod-logo.png`.

## Before going live
1. Replace placeholders: `[Support email]`, `[Safety email]`, `[Schools email]`, `[Company name]`, `[ABN]`, `[Address]`.
2. Footer links `#terms`, `#privacy`, `#child-safe`: point them at the published Terms, Privacy Policy and Child Safe Policy pages (export the docs and host them as pages on the same domain).
3. Waitlist form (`#waitlist`): currently does nothing. Wire it to the email provider (e.g. a POST to the server or a Mailchimp/ConvertKit form). Store consent and send only launch emails (Spam Act 2003).
4. Fonts load from Google Fonts (Nunito). Self-host if you prefer no third-party requests.
5. Add favicon, `<meta name="description">`, Open Graph image and analytics only if it is listed in the Privacy Policy.

`screenshots/` shows the page at desktop (1280 px) and phone (390 px) widths.
