import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { HttpError } from '../auth.ts';
import { config } from '../config.ts';
import { fetchWithRetry } from './http.ts';

// Photos upload to Cloudinary when CLOUDINARY_* credentials are configured,
// returning the HTTPS secure_url stored in the database (`image_key`).
// Without Cloudinary credentials (e.g. automated tests / local disk dev),
// photos fall back to local storageDir.

const root = () => resolve(config.storageDir);

export function cloudinaryConfigured(): boolean {
  return Boolean(config.cloudinary.cloudName && config.cloudinary.apiKey && config.cloudinary.apiSecret);
}

function isRemoteImageUrl(key: string): boolean {
  return /^https:\/\/res\.cloudinary\.com\//i.test(key);
}

function signCloudinary(params: Record<string, string>, apiSecret: string): string {
  const toSign = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('sha1').update(`${toSign}${apiSecret}`).digest('hex');
}

function extractCloudinaryPublicId(url: string): string | null {
  try {
    const { pathname } = new URL(url);
    const match = pathname.match(/\/image\/upload\/(?:v\d+\/)?(.+?)\.[a-z0-9]+$/i);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

async function uploadToCloudinary(bytes: Buffer, ext: 'jpg' | 'png'): Promise<string> {
  const { cloudName, apiKey, apiSecret, folder } = config.cloudinary;
  const publicId = randomUUID();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signCloudinary({ folder, public_id: publicId, timestamp }, apiSecret);

  const makeRequest = (): RequestInit => {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(bytes)], { type: ext === 'png' ? 'image/png' : 'image/jpeg' }), `${publicId}.${ext}`);
    form.set('api_key', apiKey);
    form.set('timestamp', timestamp);
    form.set('folder', folder);
    form.set('public_id', publicId);
    form.set('signature', signature);
    return {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(20_000),
    };
  };

  let res: Response;
  try {
    res = await fetchWithRetry(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
      makeRequest,
      { attempts: 4 },
    );
  } catch (err) {
    console.error('Cloudinary upload request failed:', err);
    throw new HttpError(503, 'media_upload_failed', 'Could not upload photo right now. Check your internet connection and try again.');
  }
  const body = (await res.json().catch(() => ({}))) as { secure_url?: string; error?: { message?: string } };
  if (!res.ok || !body.secure_url) {
    throw new HttpError(502, 'media_upload_failed', `Cloudinary upload failed: ${body.error?.message ?? res.status}`);
  }
  return body.secure_url;
}

export async function saveImage(bytes: Buffer, ext: 'jpg' | 'png'): Promise<string> {
  if (cloudinaryConfigured()) {
    return uploadToCloudinary(bytes, ext);
  }
  await mkdir(root(), { recursive: true });
  const key = `${randomUUID()}.${ext}`;
  await writeFile(join(root(), key), bytes);
  return key;
}

export async function readImage(key: string): Promise<Buffer> {
  if (isRemoteImageUrl(key)) {
    const res = await fetchWithRetry(key, () => ({ signal: AbortSignal.timeout(15_000) }), { attempts: 3 });
    if (!res.ok) throw new Error(`Failed reading remote image (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }
  if (!/^[0-9a-f-]{36}\.(jpg|png)$/.test(key)) throw new Error('bad key');
  return readFile(join(root(), key));
}

export async function deleteImage(key: string) {
  if (isRemoteImageUrl(key)) {
    if (!cloudinaryConfigured()) return;
    const publicId = extractCloudinaryPublicId(key);
    if (!publicId) return;
    const { cloudName, apiKey, apiSecret } = config.cloudinary;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signCloudinary({ public_id: publicId, timestamp }, apiSecret);
    await fetchWithRetry(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/destroy`,
      () => ({
        method: 'POST',
        body: new URLSearchParams({ public_id: publicId, api_key: apiKey, timestamp, signature }),
        signal: AbortSignal.timeout(10_000),
      }),
      { attempts: 3 },
    ).catch(() => {});
    return;
  }
  if (!/^[0-9a-f-]{36}\.(jpg|png)$/.test(key)) return;
  await unlink(join(root(), key)).catch(() => {});
}
