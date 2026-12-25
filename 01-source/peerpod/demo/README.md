# Peerpod working demo

The real Peerpod app and the real Peerpod server, running together in one web page with sample data. Nothing is sent anywhere, and everything resets when the page is reloaded.

- **App:** the normal Expo app, built for the web with `EXPO_PUBLIC_DEMO=1`. In demo mode the app talks to the in-page server instead of the internet (see `src/api/client.ts`, `DEMO`).
- **Server:** `server/src` unchanged, bundled for the browser by `build.mjs`. Small stand-ins (in `src/shims/`) replace Node-only parts:
  - PostgreSQL → PGlite (Postgres compiled to WebAssembly), same `schema.sql`
  - Express → a small compatible router
  - node:crypto → browser crypto (password hashing is simplified: demo only)
  - WebSockets → an in-page event bus
  - photo storage → memory; email → kept in the outbox (shown under "Emails sent")
- **Sample data** (`src/browser-server.ts › seed`) is created through the real API: 4 families, Brookfield State School, teacher Ms Nguyen with class 6B, homework, a quiz, the school shop, the Learning Library and a few chats.

## Build

```
cd demo
npm install
./make-demo.sh        # builds demo/site
```

## Run or host

`demo/site` is plain static files. Open it through any web server, for example `npx serve demo/site`, or drag the folder onto Netlify Drop. It won't work if you open `index.html` straight from the disk.

Accounts: parent Sarah, children Mia and Jake, teacher Ms Nguyen. Password for parent and teacher: `peerpod-demo-1`.

This demo is for showing the product. It is not the production setup; see DEVELOPER-GUIDE.md for that.
