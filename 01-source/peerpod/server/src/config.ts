// All settings come from environment variables. See .env.example.

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function required(name: string, fallback?: string): string {
  const v = env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required setting ${name}`);
  return v;
}

function getSmtpUrl(): string {
  if (env.SMTP_URL) return env.SMTP_URL;

  const host = env.SMTP_HOST?.trim();
  if (!host) return '';

  const port = Number(env.SMTP_PORT ?? 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP_PORT must be an integer between 1 and 65535');
  }

  const username = env.SMTP_USER ?? '';
  const password = env.SMTP_PASS ?? '';
  if (Boolean(username) !== Boolean(password)) {
    throw new Error('SMTP_USER and SMTP_PASS must both be set when SMTP authentication is used');
  }

  const url = new URL(`${port === 465 ? 'smtps' : 'smtp'}://${host}:${port}`);
  if (username) {
    url.username = username;
    url.password = password;
  }
  return url.toString();
}

export const config = {
  isProd,
  port: Number(env.PORT ?? 4000),
  databaseUrl: required('DATABASE_URL', isProd ? undefined : 'postgres://postgres@localhost:5432/peerpod'),
  // Public address of this server, used in email links.
  publicUrl: env.PUBLIC_URL ?? 'http://localhost:4000',
  // Web origins allowed to call the API (teacher web portal, web preview).
  corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:8081').split(',').map((s) => s.trim()),
  // Default timezone for quiet hours when a family hasn't set one.
  defaultTimezone: env.DEFAULT_TIMEZONE ?? 'Australia/Sydney',

  mail: {
    // "log" keeps emails in the outbox table and prints them (development).
    // "smtp" sends through SMTP_URL (e.g. your email provider's SMTP relay).
    mode: (env.MAIL_MODE ?? (isProd ? 'smtp' : 'log')) as 'log' | 'smtp',
    smtpUrl: getSmtpUrl(),
    from: env.MAIL_FROM ?? env.SMTP_FROM ?? 'Peerpod <safety@peerpod.example>',
    businessAddress: env.BUSINESS_ADDRESS ?? 'Peerpod Pty Ltd, [business address], ABN [number]',
  },

  idv: {
    // "mock" approves instantly (development only). "hosted" sends the parent
    // to your provider's hosted check and waits for its signed webhook.
    provider: (env.IDV_PROVIDER ?? (isProd ? 'hosted' : 'mock')) as 'mock' | 'hosted' | 'veriff',
    startUrl: env.IDV_START_URL ?? '', // e.g. https://provider.example/start?ref={ref}&type={check}
    webhookSecret: env.IDV_WEBHOOK_SECRET ?? (isProd ? '' : 'dev-idv-secret'),
    // Where the user returns after a hosted check (Veriff callback). Optional.
    callbackUrl: env.IDV_CALLBACK_URL ?? '',
    // Veriff identity/age verification (IDV_PROVIDER=veriff). Keys come from
    // the client-owned Veriff account; register {PUBLIC_URL}/webhooks/idv
    // as the decision webhook URL there.
    veriff: {
      apiKey: env.VERIFF_API_KEY ?? '',
      sharedSecret: env.VERIFF_SHARED_SECRET ?? '',
      baseUrl: env.VERIFF_BASE_URL ?? 'https://stationapi.veriff.com',
    },
  },

  moderation: {
    // Optional AI text classifier, called after the built-in rules allow a message.
    // Supports a custom wrapper URL or direct OpenAI Moderation API when TEXT_CLASSIFIER_KEY is set.
    textClassifierUrl: env.TEXT_CLASSIFIER_URL ?? '',
    textClassifierKey: env.TEXT_CLASSIFIER_KEY ?? '',
    // Image classifier (nudity/violence) + known-abuse hash matching. Without it,
    // photo messages are refused in production. Supports custom URL or direct Sightengine credentials.
    imageClassifierUrl: env.IMAGE_CLASSIFIER_URL ?? '',
    imageClassifierKey: env.IMAGE_CLASSIFIER_KEY ?? '',
    sightengineUser: env.SIGHTENGINE_API_USER ?? '',
    sightengineSecret: env.SIGHTENGINE_API_SECRET ?? '',
    // Microsoft PhotoDNA Cloud Service (known child-abuse image hash matching).
    // Free for qualified organisations after vetting; key is issued post-approval.
    // In production, photos are refused unless hash matching is configured
    // (PhotoDNA key, or a custom IMAGE_CLASSIFIER_URL that returns known_abuse_match).
    photodnaApiKey: env.PHOTODNA_API_KEY ?? '',
    photodnaEndpoint: env.PHOTODNA_ENDPOINT ?? 'https://api.microsoftmoderator.com/photodna/v1.0/Match',
  },

  storageDir: env.STORAGE_DIR ?? './storage',
  cloudinary: {
    cloudName: (env.CLOUDINARY_CLOUD_NAME ?? '').trim(),
    apiKey: (env.CLOUDINARY_API_KEY ?? '').trim(),
    apiSecret: (env.CLOUDINARY_API_SECRET ?? '').trim(),
    folder: (env.CLOUDINARY_FOLDER ?? 'peerpod').trim() || 'peerpod',
  },
  maxImageBytes: 5 * 1024 * 1024,

  subscriptions: {
    // Shared secret your subscription service sends in the Authorization header.
    webhookSecret: env.SUBS_WEBHOOK_SECRET ?? (isProd ? '' : 'dev-subs-secret'),
    monthlyProductId: env.PRODUCT_MONTHLY ?? 'peerpod_monthly',
    yearlyProductId: env.PRODUCT_YEARLY ?? 'peerpod_yearly',
    reminderDays: 7,
  },

  payments: {
    // School shop. Without a key, development builds simulate payment; production refuses.
    stripeSecretKey: env.STRIPE_SECRET_KEY ?? '',
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET ?? (isProd ? '' : 'dev-stripe-secret'),
    platformFeePercent: Number(env.PLATFORM_FEE_PERCENT ?? 0),
  },

  retentionDays: Number(env.MESSAGE_RETENTION_DAYS ?? 365),
  sessionDays: { adult: 30, child: 180 },
};

if (config.idv.provider === 'veriff' && (!config.idv.veriff.apiKey || !config.idv.veriff.sharedSecret)) {
  throw new Error('Missing required setting VERIFF_API_KEY / VERIFF_SHARED_SECRET for IDV_PROVIDER=veriff');
}

const cloudinarySet = [config.cloudinary.cloudName, config.cloudinary.apiKey, config.cloudinary.apiSecret].filter(Boolean).length;
if (cloudinarySet > 0 && cloudinarySet < 3) {
  throw new Error('Missing required setting CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET');
}

if (isProd) {
  for (const [k, v] of Object.entries({
    PUBLIC_URL: config.publicUrl,
    CORS_ORIGINS: env.CORS_ORIGINS,
    IDV_PROVIDER: config.idv.provider,
    SUBS_WEBHOOK_SECRET: config.subscriptions.webhookSecret,
    SMTP_URL: config.mail.smtpUrl,
    STRIPE_SECRET_KEY: config.payments.stripeSecretKey,
    STRIPE_WEBHOOK_SECRET: config.payments.stripeWebhookSecret,
  })) {
    if (!v) throw new Error(`Missing required production setting ${k}`);
  }
  if (config.idv.provider === 'mock') throw new Error('Mock ID checks are disabled in production');
  if (config.idv.provider === 'hosted' && !config.idv.webhookSecret) {
    throw new Error('Missing required production setting IDV_WEBHOOK_SECRET');
  }
  if (!config.moderation.textClassifierUrl && !config.moderation.textClassifierKey) {
    throw new Error('Missing required production setting TEXT_CLASSIFIER_URL or TEXT_CLASSIFIER_KEY');
  }
  if (!config.moderation.imageClassifierUrl && !config.moderation.sightengineUser) {
    throw new Error('Missing required production setting IMAGE_CLASSIFIER_URL or SIGHTENGINE_API_USER/SIGHTENGINE_API_SECRET');
  }
  if (!config.moderation.photodnaApiKey && (!config.moderation.imageClassifierUrl || config.moderation.imageClassifierUrl === 'sightengine')) {
    throw new Error('Missing required production setting PHOTODNA_API_KEY or a custom IMAGE_CLASSIFIER_URL with known_abuse_match support');
  }
  if (/example|change_me/i.test(config.databaseUrl) || /example/i.test(config.publicUrl)) {
    throw new Error('Production settings contain example or placeholder values');
  }
}
