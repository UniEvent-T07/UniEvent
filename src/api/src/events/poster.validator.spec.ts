import { describe, expect, it } from 'vitest';
import {
  MAX_POSTER_BYTES,
  validatePoster,
} from './poster.validator.js';
import {
  buildOversizedPixelBombPng,
  buildRealAdam7Png,
  buildRealBaselineJpeg,
  buildRealIndexedPng,
  buildRealPng4000x3000,
  buildRealProgressiveJpeg,
  buildValidBaselineJpeg,
  buildValidPngOfExactSize,
  makePngChunk,
} from './test-image-fixtures.js';

describe('validatePoster (sharp / libpng + mozjpeg)', () => {
  it('accepts genuine decodable PNGs up to 5,242,880 bytes and rejects 5,242,881 bytes (TC-F02-04)', async () => {
    const under = buildValidPngOfExactSize(MAX_POSTER_BYTES - 1);
    const exact = buildValidPngOfExactSize(MAX_POSTER_BYTES);
    const over = buildValidPngOfExactSize(MAX_POSTER_BYTES + 1);

    expect(under.byteLength).toBe(5_242_879);
    expect(exact.byteLength).toBe(5_242_880);
    expect(over.byteLength).toBe(5_242_881);

    expect(
      await validatePoster(`data:image/png;base64,${under.toString('base64')}`),
    ).toMatchObject({ ok: true, byteLength: 5_242_879 });
    expect(
      await validatePoster(`data:image/png;base64,${exact.toString('base64')}`),
    ).toMatchObject({ ok: true, byteLength: 5_242_880 });
    expect(
      await validatePoster(`data:image/png;base64,${over.toString('base64')}`),
    ).toEqual({
      ok: false,
      error: 'Poster must not exceed 5 MiB (5,242,880 bytes).',
    });
  });

  it('accepts real 4000x3000 PNG RGB, indexed PNG, Adam7 interlaced PNG, baseline JPEG, and progressive JPEG (P1 #2)', async () => {
    const png4k = await buildRealPng4000x3000();
    expect(png4k.byteLength).toBeLessThan(MAX_POSTER_BYTES);
    expect(
      await validatePoster(`data:image/png;base64,${png4k.toString('base64')}`),
    ).toMatchObject({ ok: true, width: 4000, height: 3000 });

    const indexedPng = await buildRealIndexedPng();
    expect(indexedPng[25]).toBe(3); // IHDR colorType = 3 (indexed palette)
    expect(
      await validatePoster(`data:image/png;base64,${indexedPng.toString('base64')}`),
    ).toMatchObject({ ok: true, width: 64, height: 64 });

    const adam7Png = await buildRealAdam7Png();
    expect(adam7Png[28]).toBe(1); // IHDR interlace = 1 (Adam7)
    expect(
      await validatePoster(`data:image/png;base64,${adam7Png.toString('base64')}`),
    ).toMatchObject({ ok: true, width: 64, height: 64 });

    const baselineJpeg = await buildRealBaselineJpeg();
    expect(
      await validatePoster(`data:image/jpeg;base64,${baselineJpeg.toString('base64')}`),
    ).toMatchObject({ ok: true, width: 128, height: 96 });

    const progressiveJpeg = await buildRealProgressiveJpeg();
    expect(
      await validatePoster(`data:image/jpeg;base64,${progressiveJpeg.toString('base64')}`),
    ).toMatchObject({ ok: true, width: 128, height: 96 });

    // JPEG with legal 0xFF fill byte immediately before EOI (FF FF D9)
    const minimalJpeg = buildValidBaselineJpeg();
    const filledJpeg = Buffer.concat([
      minimalJpeg.subarray(0, minimalJpeg.byteLength - 2),
      Buffer.from([0xff, 0xff, 0xd9]),
    ]);
    expect(
      await validatePoster(`data:image/jpeg;base64,${filledJpeg.toString('base64')}`),
    ).toMatchObject({ ok: true, byteLength: filledJpeg.byteLength });
  });

  it('restricts fixture paths to trusted seed data only and rejects pixel-bomb resolution with distinct error', async () => {
    expect(await validatePoster('/fixtures/event-poster.png')).toEqual({
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    });
    expect(
      await validatePoster('/fixtures/event-poster.png', {
        allowTrustedSeedPoster: true,
      }),
    ).toEqual({
      ok: true,
      value: '/fixtures/event-poster.png',
    });
    expect(
      await validatePoster('/fixtures/arbitrary.png', {
        allowTrustedSeedPoster: true,
      }),
    ).toEqual({
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    });

    const bombPng = buildOversizedPixelBombPng();
    expect(
      await validatePoster(`data:image/png;base64,${bombPng.toString('base64')}`),
    ).toEqual({
      ok: false,
      error:
        'Poster image dimensions exceed the maximum supported resolution (268,402,689 pixels).',
    });
  });

  it('rejects GIF, MIME mismatch, corrupt CRC/IDAT/JPEG scan data, truncated files, invalid base64, and trailing bytes after IEND/EOI', async () => {
    const gif = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'binary');
    expect(
      await validatePoster(`data:image/gif;base64,${gif.toString('base64')}`),
    ).toEqual({
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    });
    expect(
      await validatePoster(`data:image/png;base64,${gif.toString('base64')}`),
    ).toEqual({
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    });

    // MIME mismatch: real JPEG bytes declared as image/png and real PNG bytes declared as image/jpeg
    const realJpeg = await buildRealBaselineJpeg();
    const validPng = buildValidPngOfExactSize(200);
    expect(
      await validatePoster(`data:image/png;base64,${realJpeg.toString('base64')}`),
    ).toMatchObject({ ok: false });
    expect(
      await validatePoster(`data:image/jpeg;base64,${validPng.toString('base64')}`),
    ).toMatchObject({ ok: false });

    // PNG without IDAT
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdrData = Buffer.alloc(13);
    ihdrData.writeUInt32BE(1, 0);
    ihdrData.writeUInt32BE(1, 4);
    ihdrData[8] = 8;
    ihdrData[9] = 2;
    const noIdatPng = Buffer.concat([
      sig,
      makePngChunk('IHDR', ihdrData),
      makePngChunk('IEND', Buffer.alloc(0)),
    ]);
    expect(
      await validatePoster(`data:image/png;base64,${noIdatPng.toString('base64')}`),
    ).toMatchObject({ ok: false });

    // Corrupt CRC on valid PNG
    const badCrcPng = Buffer.from(validPng);
    badCrcPng[badCrcPng.byteLength - 1] ^= 0xff;
    expect(
      await validatePoster(`data:image/png;base64,${badCrcPng.toString('base64')}`),
    ).toMatchObject({ ok: false });

    // Trailing bytes after PNG IEND
    const pngWithTail = Buffer.concat([validPng, Buffer.from('extra')]);
    expect(
      await validatePoster(`data:image/png;base64,${pngWithTail.toString('base64')}`),
    ).toMatchObject({ ok: false });

    // Truncated JPEG (missing EOI) & JPEG with trailing bytes after EOI
    const truncatedJpeg = realJpeg.subarray(0, realJpeg.byteLength - 2);
    const jpegWithTail = Buffer.concat([realJpeg, Buffer.from([0xde, 0xad])]);
    expect(
      await validatePoster(
        `data:image/jpeg;base64,${truncatedJpeg.toString('base64')}`,
      ),
    ).toMatchObject({ ok: false });
    expect(
      await validatePoster(
        `data:image/jpeg;base64,${jpegWithTail.toString('base64')}`,
      ),
    ).toMatchObject({ ok: false });

    // Syntactically framed JPEG with truncated/corrupted entropy scan data before EOI
    const sosIdx = realJpeg.indexOf(Buffer.from([0xff, 0xda]));
    const corruptedScanJpeg = Buffer.concat([
      realJpeg.subarray(0, sosIdx + 14),
      Buffer.from([0x01, 0x02, 0xff, 0xd9]),
    ]);
    expect(
      await validatePoster(
        `data:image/jpeg;base64,${corruptedScanJpeg.toString('base64')}`,
      ),
    ).toMatchObject({ ok: false });

    // Invalid base64 padding / empty / null
    expect(await validatePoster('data:image/png;base64,AAAA=')).toMatchObject({
      ok: false,
    });
    expect(await validatePoster('')).toEqual({
      ok: false,
      error: 'Poster is required.',
    });
    expect(await validatePoster(null)).toEqual({
      ok: false,
      error: 'Poster is required.',
    });
  });
});
