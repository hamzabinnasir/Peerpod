import { HttpError } from './auth.ts';

// Removes hidden data from photos before they're stored or shown: phone photos
// often carry GPS coordinates (where it was taken: a child's home or school),
// the phone model and the time. Only the picture itself is kept.

export function stripImageMetadata(buf: Buffer, mime: string): Buffer {
  try {
    if (mime === 'image/jpeg') return stripJpeg(buf);
    if (mime === 'image/png') return stripPng(buf);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'invalid_image', 'That photo could not be safely processed. Choose a valid JPEG or PNG.');
  }
  throw new HttpError(400, 'invalid_image', 'Only JPEG and PNG photos are supported.');
}

function stripJpeg(buf: Buffer): Buffer {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('Invalid JPEG header');
  const out: Buffer[] = [buf.subarray(0, 2)];
  let i = 2;
  while (i + 2 <= buf.length) {
    if (buf[i] !== 0xff) throw new Error('Invalid JPEG marker');
    const marker = buf[i + 1];
    if (marker === 0xda) {
      if (i + 4 > buf.length) throw new Error('Invalid JPEG scan header');
      const scanHeaderLength = buf.readUInt16BE(i + 2);
      if (scanHeaderLength < 2 || i + 2 + scanHeaderLength > buf.length) throw new Error('Invalid JPEG scan header');
      out.push(buf.subarray(i)); // start of the picture data: keep the rest
      return Buffer.concat(out);
    }
    if (marker === 0xd9) {
      throw new Error('JPEG has no scan data');
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      out.push(buf.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > buf.length) throw new Error('Truncated JPEG segment');
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) throw new Error('Invalid JPEG segment length');
    // APP1 = EXIF/GPS/XMP, APP13 = Photoshop/IPTC, COM = comments.
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!drop) out.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  throw new Error('Incomplete JPEG');
}

const PNG_DROP = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']);
function stripPng(buf: Buffer): Buffer {
  const sig = buf.subarray(0, 8);
  if (buf.length < 20 || sig.toString('hex') !== '89504e470d0a1a0a') throw new Error('Invalid PNG header');
  const out: Buffer[] = [sig];
  let i = 8;
  let hasEnd = false;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.subarray(i + 4, i + 8).toString('latin1');
    if (len > buf.length - i - 12) throw new Error('Invalid PNG chunk length');
    const chunk = buf.subarray(i, i + 12 + len);
    if (!PNG_DROP.has(type)) out.push(chunk);
    i += 12 + len;
    if (type === 'IEND') {
      hasEnd = true;
      break;
    }
  }
  if (!hasEnd) throw new Error('Incomplete PNG');
  return Buffer.concat(out);
}
