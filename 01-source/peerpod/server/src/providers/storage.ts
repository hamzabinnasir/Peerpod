import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config.ts';

// Photos are kept on local disk here. For production on several servers,
// swap these three functions for S3 (Sydney region) or similar.

const root = () => resolve(config.storageDir);

export async function saveImage(bytes: Buffer, ext: 'jpg' | 'png'): Promise<string> {
  await mkdir(root(), { recursive: true });
  const key = `${randomUUID()}.${ext}`;
  await writeFile(join(root(), key), bytes);
  return key;
}

export async function readImage(key: string): Promise<Buffer> {
  if (!/^[0-9a-f-]{36}\.(jpg|png)$/.test(key)) throw new Error('bad key');
  return readFile(join(root(), key));
}

export async function deleteImage(key: string) {
  if (!/^[0-9a-f-]{36}\.(jpg|png)$/.test(key)) return;
  await unlink(join(root(), key)).catch(() => {});
}
