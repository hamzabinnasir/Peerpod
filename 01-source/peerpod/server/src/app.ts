import express from 'express';
import { accessSync, constants, existsSync, readFileSync } from 'node:fs';
import { config } from './config.ts';
import { one } from './db.ts';
import { errorHandler } from './http.ts';
import { cloudinaryConfigured } from './providers/storage.ts';
import { admin } from './routes/admin.ts';
import { chats } from './routes/chats.ts';
import { classroom } from './routes/classroom.ts';
import { paymentsWebhook, shop } from './routes/shop.ts';
import { holds } from './routes/holds.ts';
import { children } from './routes/children.ts';
import { parents } from './routes/parents.ts';
import { schoolAdmin } from './routes/school-admin.ts';
import { teachers } from './routes/teachers.ts';
import { webhooks } from './routes/webhooks.ts';

export function buildApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    const origin = req.header('origin');
    if (origin && config.corsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type, ngrok-skip-browser-warning');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // Webhooks read their own raw bodies, so they come before the JSON parser.
  app.use(webhooks);
  app.use(paymentsWebhook);
  app.use(express.json({ limit: '8mb' })); // photos arrive as base64 (5 MB max after decoding)

  app.get('/health', async (_req, res) => {
    try {
      await one('SELECT 1 AS ok');
      res.json({ ok: true, db: 'up', uptimeSec: Math.round(process.uptime()) });
    } catch {
      res.status(503).json({ ok: false, db: 'down' });
    }
  });
  // Readiness for uptime monitors / cPanel checks: database, photo storage
  // writability, and which integrations are configured (booleans only, never
  // secret values). 503 only when the database is down.
  app.get('/health/ready', async (_req, res) => {
    let db = 'up';
    try {
      await one('SELECT 1 AS ok');
    } catch {
      db = 'down';
    }
    let storage = cloudinaryConfigured() ? 'cloudinary' : 'ok';
    if (!cloudinaryConfigured()) {
      try {
        accessSync(config.storageDir, constants.W_OK);
      } catch {
        storage = 'unwritable';
      }
    }
    res.status(db === 'up' ? 200 : 503).json({
      ok: db === 'up',
      db,
      storage,
      mailMode: config.mail.mode,
      idvProvider: config.idv.provider,
      paymentsConfigured: !!config.payments.stripeSecretKey,
      textModerationConfigured: !!(config.moderation.textClassifierUrl || config.moderation.textClassifierKey),
      imageModerationConfigured: !!(config.moderation.imageClassifierUrl || config.moderation.sightengineUser),
      hashMatchingConfigured: !!(config.moderation.photodnaApiKey || config.moderation.imageClassifierUrl),
      uptimeSec: Math.round(process.uptime()),
    });
  });
  const websiteDir =
    typeof (globalThis as { window?: unknown }).window === 'undefined'
      ? [
          new URL('../../website/', import.meta.url),
          new URL('../../../../website/', import.meta.url),
        ].find((u) => existsSync(u))
      : undefined;
  if (websiteDir) {
    app.use('/site', express.static(decodeURIComponent(websiteDir.pathname).replace(/^\/([A-Za-z]:)/, '$1')));
  }
  // Safety team's web console (admin login required for every action).
  const consoleHtml = readFileSync(new URL('./console.html', import.meta.url), 'utf8');
  app.get('/console', (_req, res) => res.type('html').send(consoleHtml));
  app.use('/parent', parents);
  app.use('/child', children);
  app.use('/teacher', teachers);
  app.use('/admin', admin);
  app.use('/school-admin', schoolAdmin);
  app.use(chats);
  app.use(classroom);
  app.use(shop);
  app.use(holds);

  app.use((_req, res) => res.status(404).json({ error: 'not_found', message: 'Not found' }));
  app.use(errorHandler);
  return app;
}
