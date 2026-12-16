// All settings come from environment variables. See .env.example.

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function required(name: string, fallback?: string): string {
  const v = env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required setting ${name}`);
  return v;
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
    smtpUrl: env.SMTP_URL ?? '',
    from: env.MAIL_FROM ?? 'Peerpod <safety@peerpod.example>',
    businessAddress: env.BUSINESS_ADDRESS ?? 'Peerpod Pty Ltd, [business address], ABN [number]',
  },

  idv: {
    // "mock" approves instantly (development only). "hosted" sends the parent
    // to your provider's hosted check and waits for its signed webhook.
    provider: (env.IDV_PROVIDER ?? (isProd ? 'hosted' : 'mock')) as 'mock' | 'hosted',
    startUrl: env.IDV_START_URL ?? '', // e.g. https://provider.example/start?ref={ref}&type={check}
    webhookSecret: env.IDV_WEBHOOK_SECRET ?? (isProd ? '' : 'dev-idv-secret'),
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
  },

  storageDir: env.STORAGE_DIR ?? './storage',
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

if (isProd) {
  for (const [k, v] of Object.entries({
    IDV_WEBHOOK_SECRET: config.idv.webhookSecret,
    SUBS_WEBHOOK_SECRET: config.subscriptions.webhookSecret,
    SMTP_URL: config.mail.smtpUrl,
  })) {
    if (!v) throw new Error(`Missing required production setting ${k}`);
  }
}
