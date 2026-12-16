// Photos are kept in memory for the demo.
import { Buffer } from 'buffer';
const files = new Map<string, Buffer>();
export async function saveImage(bytes: Buffer, ext: 'jpg' | 'png') {
  const key = `${crypto.randomUUID()}.${ext}`;
  files.set(key, Buffer.from(bytes));
  return key;
}
export async function readImage(key: string) {
  const b = files.get(key);
  if (!b) throw new Error('missing image');
  return b;
}
export async function deleteImage(key: string) {
  files.delete(key);
}
