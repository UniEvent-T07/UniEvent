import sharp from 'sharp';

export const MAX_POSTER_BYTES = 5 * 1024 * 1024; // 5,242,880 bytes (5 MiB)
export const MAX_POSTER_PIXELS = 268_402_689; // sharp default (~16,383 x 16,383)

/**
 * Trusted seed poster path present in Setup v0 `seed.ts`.
 * Never accepted from arbitrary client create/replace requests.
 */
export const TRUSTED_SEED_POSTERS = new Set<string>([
  '/fixtures/event-poster.png',
]);

export type PosterValidationResult =
  | { ok: true; value: string; byteLength?: number; width?: number; height?: number }
  | { ok: false; error: string };

export type PosterValidationOptions = {
  allowTrustedSeedPoster?: boolean;
};

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const GIF87A_HEADER = Buffer.from('GIF87a', 'ascii');
const GIF89A_HEADER = Buffer.from('GIF89a', 'ascii');
const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

const PIXEL_LIMIT_ERROR =
  'Poster image dimensions exceed the maximum supported resolution (268,402,689 pixels).';
const INVALID_IMAGE_ERROR = 'Poster must be a readable PNG or JPEG image.';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Checks PNG chunk framing strictly through IEND with zero trailing bytes.
 * Full CRC, PLTE, Adam7, zlib, and pixel decoding are verified by sharp/libpng.
 */
function hasCleanPngFraming(buffer: Buffer): boolean {
  if (buffer.byteLength < 8 + 25 + 12) return false;
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return false;

  let offset = 8;
  let chunkIndex = 0;
  let seenIend = false;

  while (offset + 12 <= buffer.byteLength) {
    const length = buffer.readUInt32BE(offset);
    if (length > 0x7fffffff || offset + 12 + length > buffer.byteLength) {
      return false;
    }
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    if (!/^[A-Za-z]{4}$/.test(type)) {
      return false;
    }
    if (chunkIndex === 0 && (type !== 'IHDR' || length !== 13)) {
      return false;
    }
    const dataEnd = offset + 8 + length;
    const expectedCrc = crc32(buffer.subarray(offset + 4, dataEnd));
    const storedCrc = buffer.readUInt32BE(dataEnd);
    if (expectedCrc !== storedCrc) {
      return false;
    }
    offset = dataEnd + 4;
    chunkIndex++;

    if (type === 'IEND') {
      if (length !== 0) return false;
      seenIend = true;
      break;
    }
  }

  return seenIend && offset === buffer.byteLength;
}

/**
 * Checks JPEG container framing through SOI -> SOF -> SOS -> EOI.
 * Explicit policy: rejects trailing bytes after EOI (`offset !== buffer.byteLength`)
 * to prevent appended payload / polyglot smuggling.
 * Supports baseline and progressive (multi-SOS) JPEGs as well as 0xFF fill bytes.
 */
function hasCleanJpegFraming(buffer: Buffer): boolean {
  if (buffer.byteLength < 12) return false;
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return false;

  let offset = 2;
  let hasSof = false;
  let hasSos = false;

  while (offset < buffer.byteLength) {
    if (buffer[offset] !== 0xff) {
      return false;
    }
    while (offset < buffer.byteLength && buffer[offset] === 0xff) {
      offset++;
    }
    if (offset >= buffer.byteLength) {
      return false;
    }
    const marker = buffer[offset++];
    if (marker === 0x00) {
      return false;
    }
    if (marker === 0xd9) {
      return hasSof && hasSos && offset === buffer.byteLength;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }

    if (offset + 2 > buffer.byteLength) {
      return false;
    }
    const segLen = buffer.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buffer.byteLength) {
      return false;
    }
    if (SOF_MARKERS.has(marker)) {
      hasSof = true;
    }
    offset += segLen;

    if (marker === 0xda) {
      if (!hasSof) return false;
      hasSos = true;
      let foundNextMarker = false;
      while (offset < buffer.byteLength) {
        if (buffer[offset] === 0xff) {
          if (offset + 1 >= buffer.byteLength) {
            return false;
          }
          const next = buffer[offset + 1];
          if (next === 0xff) {
            offset += 1;
            continue;
          }
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            offset += 2;
            continue;
          }
          foundNextMarker = true;
          break;
        }
        offset++;
      }
      if (!foundNextMarker) {
        return false;
      }
    }
  }

  return false;
}

/**
 * Validates an event poster against BR-07 (PNG/JPEG, <= 5 MiB decoded) using sharp
 * (libvips/libpng/mozjpeg) with bounded pixel resolution and strict container framing.
 * Only allows TRUSTED_SEED_POSTERS when `options.allowTrustedSeedPoster` is true
 * (i.e. preserving an already-stored seed path during an edit/submit).
 */
export async function validatePoster(
  value: unknown,
  options: PosterValidationOptions = {},
): Promise<PosterValidationResult> {
  if (typeof value !== 'string') {
    return { ok: false, error: 'Poster is required.' };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Poster is required.' };
  }

  if (options.allowTrustedSeedPoster && TRUSTED_SEED_POSTERS.has(trimmed)) {
    return { ok: true, value: trimmed };
  }

  const commaIndex = trimmed.indexOf(',');
  if (commaIndex <= 0) {
    return { ok: false, error: INVALID_IMAGE_ERROR };
  }

  const header = trimmed.slice(0, commaIndex).toLowerCase();
  let expectedFormat: 'png' | 'jpeg' | null = null;
  if (header === 'data:image/png;base64') {
    expectedFormat = 'png';
  } else if (header === 'data:image/jpeg;base64') {
    expectedFormat = 'jpeg';
  }
  if (!expectedFormat) {
    return { ok: false, error: INVALID_IMAGE_ERROR };
  }

  const base64Body = trimmed.slice(commaIndex + 1);
  if (
    base64Body.length === 0 ||
    base64Body.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64Body)
  ) {
    return { ok: false, error: INVALID_IMAGE_ERROR };
  }

  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.byteLength === 0 || buffer.toString('base64') !== base64Body) {
    return { ok: false, error: INVALID_IMAGE_ERROR };
  }

  if (
    buffer.subarray(0, 6).equals(GIF87A_HEADER) ||
    buffer.subarray(0, 6).equals(GIF89A_HEADER)
  ) {
    return { ok: false, error: INVALID_IMAGE_ERROR };
  }

  if (buffer.byteLength > MAX_POSTER_BYTES) {
    return {
      ok: false,
      error: 'Poster must not exceed 5 MiB (5,242,880 bytes).',
    };
  }

  if (expectedFormat === 'png' && !hasCleanPngFraming(buffer)) {
    return { ok: false, error: INVALID_IMAGE_ERROR };
  }
  if (expectedFormat === 'jpeg' && !hasCleanJpegFraming(buffer)) {
    return { ok: false, error: INVALID_IMAGE_ERROR };
  }

  try {
    const metadata = await sharp(buffer, {
      failOn: 'warning',
      limitInputPixels: MAX_POSTER_PIXELS,
    }).metadata();

    if (
      metadata.format !== expectedFormat ||
      !metadata.width ||
      !metadata.height
    ) {
      return { ok: false, error: INVALID_IMAGE_ERROR };
    }
    if (metadata.width * metadata.height > MAX_POSTER_PIXELS) {
      return { ok: false, error: PIXEL_LIMIT_ERROR };
    }

    // Force streaming full pixel decode (libpng / mozjpeg) with failOn: 'warning'
    // to reject corrupt CRC/IDAT/PLTE/Adam7 or truncated/corrupted JPEG scans.
    await sharp(buffer, {
      failOn: 'warning',
      limitInputPixels: MAX_POSTER_PIXELS,
    }).stats();

    return {
      ok: true,
      value: trimmed,
      byteLength: buffer.byteLength,
      width: metadata.width,
      height: metadata.height,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/pixel limit/i.test(message)) {
      return { ok: false, error: PIXEL_LIMIT_ERROR };
    }
    return { ok: false, error: INVALID_IMAGE_ERROR };
  }
}
