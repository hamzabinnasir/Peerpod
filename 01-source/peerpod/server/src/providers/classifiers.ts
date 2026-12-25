import { config } from '../config.ts';
import { HttpError } from '../auth.ts';
import { fetchWithRetry } from './http.ts';
import type { ModerationResult } from '../../../shared/moderation.ts';

// Outside AI services, called by the server before a message is delivered.
//
// Contract expected from the TEXT classifier (wrap your provider to match):
//   POST TEXT_CLASSIFIER_URL  { "text": "..." }   Authorization: Bearer KEY
//   200 { "flagged": false }  or
//   200 { "flagged": true, "tier": "critical"|"high"|"medium"|"support", "category": "Hate speech" }
//
// Contract expected from the IMAGE classifier:
//   POST IMAGE_CLASSIFIER_URL  (raw image bytes, Content-Type: image/jpeg|png)
//   200 { "verdict": "safe" | "nudity" | "violence" | "known_abuse_match" }
// "known_abuse_match" means a hash match against known child abuse material.

const OPENAI_MODERATION_URL = 'https://api.openai.com/v1/moderations';
const SIGHTENGINE_CHECK_URL = 'https://api.sightengine.com/1.0/check.json';

function mapOpenAiModeration(categories: Record<string, boolean>): ModerationResult | null {
  if (categories['self-harm'] || categories['self-harm/intent'] || categories['self-harm/instructions']) {
    return { verdict: 'support', tier: 'support', category: 'Wellbeing support' };
  }
  if (categories['sexual/minors']) {
    return { verdict: 'block', tier: 'critical', category: 'Child safety risk' };
  }
  if (categories.sexual) {
    return { verdict: 'block', tier: 'critical', category: 'Sexual content' };
  }
  if (categories['violence/graphic'] || categories.violence || categories['harassment/threatening'] || categories['hate/threatening'] || categories['illicit/violent']) {
    return { verdict: 'block', tier: 'high', category: 'Threats or violence' };
  }
  if (categories.hate) {
    return { verdict: 'block', tier: 'high', category: 'Hate speech' };
  }
  if (categories.harassment || categories.illicit) {
    return { verdict: 'hold', tier: 'medium', category: 'Bullying or unkind message' };
  }
  return null;
}

export async function classifyText(text: string): Promise<ModerationResult | null> {
  const { textClassifierUrl, textClassifierKey } = config.moderation;
  // Direct OpenAI Moderation adapter when TEXT_CLASSIFIER_KEY is set without a custom wrapper URL.
  if ((!textClassifierUrl || textClassifierUrl === 'openai') && textClassifierKey) {
    const r = await fetchWithRetry(OPENAI_MODERATION_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${textClassifierKey}` },
      body: JSON.stringify({ model: 'omni-moderation-latest', input: text }),
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) throw new Error(`OpenAI moderation failed: ${r.status}`);
    const j = (await r.json()) as { results?: { flagged: boolean; categories: Record<string, boolean> }[] };
    const hit = j.results?.[0];
    if (!hit?.flagged) return null;
    return mapOpenAiModeration(hit.categories ?? {});
  }
  if (!textClassifierUrl) return null;
  const r = await fetchWithRetry(textClassifierUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${textClassifierKey}` },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error(`Text classifier failed: ${r.status}`);
  const j = (await r.json()) as { flagged: boolean; tier?: ModerationResult['tier']; category?: string };
  if (!j.flagged || !j.tier) return null;
  const verdict = j.tier === 'medium' ? 'mask' : j.tier === 'support' ? 'support' : 'block';
  return { verdict, tier: j.tier, category: j.category ?? 'Flagged by AI review' };
}

export type ImageVerdict = 'safe' | 'nudity' | 'violence' | 'known_abuse_match';

function resolveSightengineCreds(): { user: string; secret: string } | null {
  const { sightengineUser, sightengineSecret, imageClassifierUrl, imageClassifierKey } = config.moderation;
  if (sightengineUser && sightengineSecret) return { user: sightengineUser, secret: sightengineSecret };
  if (imageClassifierUrl === 'sightengine' && imageClassifierKey.includes(':')) {
    const [user, ...rest] = imageClassifierKey.split(':');
    const secret = rest.join(':');
    if (user && secret) return { user, secret };
  }
  return null;
}

// Known child-abuse material hash matching via Microsoft PhotoDNA Cloud Service.
// Returns true only on a confirmed hash match. Throws on provider failure so
// callers fail closed and the photo is never delivered unchecked.
export async function checkKnownAbuseHash(bytes: Buffer): Promise<boolean> {
  const { photodnaApiKey, photodnaEndpoint } = config.moderation;
  if (!photodnaApiKey) return false;
  const r = await fetchWithRetry(photodnaEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Ocp-Apim-Subscription-Key': photodnaApiKey },
    body: JSON.stringify({ DataRepresentation: 'Base64', Value: bytes.toString('base64') }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PhotoDNA match failed: ${r.status}`);
  const j = (await r.json()) as { IsMatch?: boolean };
  return j.IsMatch === true;
}

export async function classifyImage(bytes: Buffer, mime: string, devLabel?: ImageVerdict): Promise<ImageVerdict> {
  const { imageClassifierUrl, imageClassifierKey } = config.moderation;
  // 1. Known-abuse hash matching first: a match is critical regardless of
  //    what nudity/violence scanning would say.
  if (await checkKnownAbuseHash(bytes)) return 'known_abuse_match';
  // 2. Production fail-safe: nudity/violence scanning alone is not enough.
  //    Photos require hash matching too (PhotoDNA, or a custom classifier
  //    URL whose contract includes the known_abuse_match verdict).
  const hasHashMatching = !!config.moderation.photodnaApiKey || (!!imageClassifierUrl && imageClassifierUrl !== 'sightengine');
  if (config.isProd && !hasHashMatching) {
    throw new HttpError(503, 'photos_unavailable', "Photos can't be sent right now. Try a text message.");
  }
  const sightengine = resolveSightengineCreds();
  if (sightengine && (!imageClassifierUrl || imageClassifierUrl === 'sightengine')) {
    const form = new FormData();
    const ext = mime === 'image/png' ? 'png' : 'jpg';
    form.append('media', new Blob([new Uint8Array(bytes)], { type: mime }), `upload.${ext}`);
    form.append('models', 'nudity-2.1,violence');
    form.append('api_user', sightengine.user);
    form.append('api_secret', sightengine.secret);
    const r = await fetchWithRetry(SIGHTENGINE_CHECK_URL, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`Sightengine check failed: ${r.status}`);
    const j = (await r.json()) as {
      status?: string;
      nudity?: { sexual_activity?: number; sexual_display?: number; erotica?: number; raw?: number };
      violence?: { prob?: number };
    };
    const n = j.nudity;
    if (n && ((n.sexual_activity ?? 0) >= 0.5 || (n.sexual_display ?? 0) >= 0.5 || (n.erotica ?? 0) >= 0.6 || (n.raw ?? 0) >= 0.5)) {
      return 'nudity';
    }
    if ((j.violence?.prob ?? 0) >= 0.6) return 'violence';
    return 'safe';
  }
  if (!imageClassifierUrl) {
    // Never let an unchecked photo through in production.
    if (config.isProd) throw new HttpError(503, 'photos_unavailable', "Photos can't be sent right now. Try a text message.");
    return devLabel ?? 'safe';
  }
  const r = await fetchWithRetry(imageClassifierUrl, {
    method: 'POST',
    headers: { 'content-type': mime, authorization: `Bearer ${imageClassifierKey}` },
    body: new Uint8Array(bytes),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`Image classifier failed: ${r.status}`);
  const j = (await r.json()) as { verdict: ImageVerdict };
  return j.verdict;
}
