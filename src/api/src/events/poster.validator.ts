export const MAX_POSTER_BYTES = 5 * 1024 * 1024; // 5,242,880 bytes (5 MiB)

export type PosterValidationResult =
  | { ok: true; value: string; byteLength?: number }
  | { ok: false; error: string };

const FIXTURE_PATH_RE = /^\/fixtures\/[A-Za-z0-9._-]+\.(png|jpe?g)$/i;
const DATA_URI_RE = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/i;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const GIF87A_HEADER = Buffer.from('GIF87a', 'ascii');
const GIF89A_HEADER = Buffer.from('GIF89a', 'ascii');

function isValidPng(buffer: Buffer): boolean {
  if (buffer.byteLength < 33) return false;
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  if (buffer.subarray(12, 16).toString('ascii') !== 'IHDR') return false;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width === 0 || height === 0) return false;
  // Require an IEND chunk terminator so truncated/corrupt streams are rejected.
  return buffer.includes(Buffer.from('IEND', 'ascii'));
}

function isValidJpeg(buffer: Buffer): boolean {
  if (buffer.byteLength < 4) return false;
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return false;
  if (buffer[2] !== 0xff || buffer[3] === 0x00 || buffer[3] === 0xff) return false;
  return (
    buffer[buffer.byteLength - 2] === 0xff &&
    buffer[buffer.byteLength - 1] === 0xd9
  );
}

/**
 * Validates an event poster (fixture path or base64 PNG/JPEG data URI <= 5 MiB).
 */
export function validatePoster(value: unknown): PosterValidationResult {
  if (typeof value !== 'string') {
    return { ok: false, error: 'Poster is required.' };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Poster is required.' };
  }

  if (FIXTURE_PATH_RE.test(trimmed) && !trimmed.includes('..')) {
    return { ok: true, value: trimmed };
  }

  const match = DATA_URI_RE.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    };
  }

  const mime = match[1].toLowerCase();
  const base64Body = match[2];
  if (mime !== 'image/png' && mime !== 'image/jpeg') {
    return {
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    };
  }

  if (base64Body.length % 4 !== 0) {
    return {
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    };
  }

  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.byteLength === 0) {
    return {
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    };
  }

  if (
    buffer.subarray(0, 6).equals(GIF87A_HEADER) ||
    buffer.subarray(0, 6).equals(GIF89A_HEADER)
  ) {
    return {
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    };
  }

  if (buffer.byteLength > MAX_POSTER_BYTES) {
    return {
      ok: false,
      error: 'Poster must not exceed 5 MiB (5,242,880 bytes).',
    };
  }

  if (mime === 'image/png' && !isValidPng(buffer)) {
    return {
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    };
  }

  if (mime === 'image/jpeg' && !isValidJpeg(buffer)) {
    return {
      ok: false,
      error: 'Poster must be a readable PNG or JPEG image.',
    };
  }

  return { ok: true, value: trimmed, byteLength: buffer.byteLength };
}
