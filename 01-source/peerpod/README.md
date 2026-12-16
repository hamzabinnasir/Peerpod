# Peerpod

Safe chat and learning for kids 10–15, for iPhone and Android.

- **Full explanation for developers/IT:** [DEVELOPER-GUIDE.md](DEVELOPER-GUIDE.md): every feature, why it exists, setup, deployment, known gaps and launch checklist.
- **App:** Expo / React Native (`App.tsx`, `src/`)
- **Server:** Node.js 22 + PostgreSQL (`server/`)
- **Shared safety rules:** `shared/moderation.ts`

## Quick start

```bash
# Server
cd server && npm install
export DATABASE_URL=postgres://localhost/peerpod
npm run create-admin -- admin@you.com "Your Name" "a-long-password"
npm run dev                         # API on :4000, safety console at /console

# App (project root, another terminal)
npm install
EXPO_PUBLIC_API_URL=http://YOUR-COMPUTER-IP:4000 npx expo start   # scan with Expo Go
```

## Tests

```bash
npm test                                                     # 39 moderation rule tests
cd server && DATABASE_URL=postgres://localhost/peerpod_test npm test   # 30 end-to-end API tests
```

## Status

Working software with a real server and database. **Not yet launch-ready.** It needs the outside services (ID checks, AI moderation, billing, email, hosting), push notifications, legal sign-off and store review. See section 8 and section 9 of the guide.


## Website

`website/` contains the public marketing page (static HTML + original logo). See `website/README.md`.
