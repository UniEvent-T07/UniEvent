import { describe, expect, it } from 'vitest';
import {
  MAX_POSTER_BYTES,
  validatePoster,
} from './poster.validator.js';

function buildPngOfExactSize(totalBytes: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(1, 8);
  ihdr.writeUInt32BE(1, 12);
  ihdr[16] = 8;
  ihdr[17] = 2;

  const iend = Buffer.alloc(12);
  iend.writeUInt32BE(0, 0);
  iend.write('IEND', 4, 'ascii');

  const overhead = sig.length + ihdr.length + iend.length + 12; // 12 bytes for tEXt chunk header+crc
  const payloadLen = totalBytes - overhead;
  if (payloadLen < 0) {
    throw new Error(`Minimum PNG size is ${overhead} bytes`);
  }
  const textChunk = Buffer.alloc(12 + payloadLen);
  textChunk.writeUInt32BE(payloadLen, 0);
  textChunk.write('tEXt', 4, 'ascii');
  textChunk.fill(0x61, 8, 8 + payloadLen);

  return Buffer.concat([sig, ihdr, textChunk, iend]);
}

function buildMinimalJpeg(): Buffer {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
}

describe('validatePoster', () => {
  it('accepts valid PNG data URIs up to exactly 5 MiB (5,242,880 bytes) and rejects 5,242,881 bytes (TC-F02-04)', () => {
    const under = buildPngOfExactSize(MAX_POSTER_BYTES - 1);
    const exact = buildPngOfExactSize(MAX_POSTER_BYTES);
    const over = buildPngOfExactSize(MAX_POSTER_BYTES + 1);

    expect(under.byteLength).toBe(5_242_879);
    expect(exact.byteLength).toBe(5_242_880);
    expect(over.byteLength).toBe(5_242_881);

    const rUnder = validatePoster(`data:image/png;base64,${under.toString('base64')}`);
    const rExact = validatePoster(`data:image/png;base64,${exact.toString('base64')}`);
    const rOver = validatePoster(`data:image/png;base64,${over.toString('base64')}`);

    expect(rUnder).toMatchObject({ ok: true, byteLength: 5_242_879 });
    expect(rExact).toMatchObject({ ok: true, byteLength: 5_242_880 });
    expect(rOver).toEqual({
      ok: false,
      error: 'Poster must not exceed 5 MiB (5,242,880 bytes).',
    });
  });

  it('accepts a valid JPEG data URI and fixture paths', () => {
    const jpeg = buildMinimalJpeg();
    expect(
      validatePoster(`data:image/jpeg;base64,${jpeg.toString('base64')}`),
    ).toMatchObject({ ok: true, byteLength: jpeg.byteLength });
    expect(validatePoster('/fixtures/event-poster.png')).toEqual({
      ok: true,
      value: '/fixtures/event-poster.png',
    });
  });

  it('rejects GIF images, spoofed PNG headers, corrupt PNGs, and missing values (TC-F02-02, TC-F02-03)', () => {
    const gif = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'binary');
    expect(validatePoster(`data:image/gif;base64,${gif.toString('base64')}`)).toEqual({
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    });
    expect(validatePoster(`data:image/png;base64,${gif.toString('base64')}`)).toEqual({
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    });
    expect(validatePoster('/fixtures/../secret.png')).toEqual({
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    });
    expect(validatePoster('')).toEqual({
      ok: false,
      error: 'Poster is required.',
    });
    expect(validatePoster(null)).toEqual({
      ok: false,
      error: 'Poster is required.',
    });
  });
});
