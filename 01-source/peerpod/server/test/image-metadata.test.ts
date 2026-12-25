import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripImageMetadata } from '../src/images.ts';

function pngChunk(type: string, data = Buffer.alloc(0)) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
}

test('strips JPEG metadata segments without changing image data', () => {
  const image = Buffer.from('ffd8ffe100044558ffe000044142ffda0002ffd9', 'hex');
  const stripped = stripImageMetadata(image, 'image/jpeg');

  assert.equal(stripped.includes(Buffer.from([0xff, 0xe1])), false);
  assert.equal(stripped.includes(Buffer.from([0xff, 0xe0])), true);
  assert.equal(stripped.subarray(-2).toString('hex'), 'ffd9');
});

test('strips PNG text and EXIF chunks', () => {
  const signature = Buffer.from('89504e470d0a1a0a', 'hex');
  const image = Buffer.concat([
    signature,
    pngChunk('tEXt', Buffer.from('comment')),
    pngChunk('eXIf', Buffer.from('gps')),
    pngChunk('IDAT', Buffer.from('data')),
    pngChunk('IEND'),
  ]);
  const stripped = stripImageMetadata(image, 'image/png');

  assert.equal(stripped.includes(Buffer.from('tEXt')), false);
  assert.equal(stripped.includes(Buffer.from('eXIf')), false);
  assert.equal(stripped.includes(Buffer.from('IDAT')), true);
});

test('rejects malformed or unsupported image input instead of returning it unsanitized', () => {
  assert.throws(() => stripImageMetadata(Buffer.from('ffd8ffe100100102', 'hex'), 'image/jpeg'), { status: 400 });
  assert.throws(() => stripImageMetadata(Buffer.from('not an image'), 'image/webp'), { status: 400 });
});
