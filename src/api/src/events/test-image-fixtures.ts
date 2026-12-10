import { deflateSync } from 'node:zlib';
import sharp from 'sharp';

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

export function makePngChunk(type: string, data: Buffer): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.byteLength, 0);
  const body = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

/**
 * Builds a genuine, independently decodable 1x1 RGB PNG image with valid CRC-32
 * on every chunk, zlib-compressed scanline IDAT, and optional exact-byte tEXt padding.
 */
export function buildValidPngOfExactSize(totalBytes: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(1, 0); // width = 1
  ihdrData.writeUInt32BE(1, 4); // height = 1
  ihdrData[8] = 8; // bit depth = 8
  ihdrData[9] = 2; // color type = RGB
  const ihdr = makePngChunk('IHDR', ihdrData);

  // Filter byte 0 + 1 RGB pixel (24, 84, 62)
  const rawScanline = Buffer.from([0x00, 0x18, 0x54, 0x3e]);
  const idat = makePngChunk('IDAT', deflateSync(rawScanline));
  const iend = makePngChunk('IEND', Buffer.alloc(0));

  const base = Buffer.concat([sig, ihdr, idat, iend]);
  if (totalBytes === base.byteLength) {
    return base;
  }
  // tEXt chunk overhead = 12 bytes + keyword "pad\0" (4 bytes) = 16 bytes
  const paddingBytes = totalBytes - base.byteLength - 16;
  if (paddingBytes < 0) {
    throw new Error(
      `Cannot pad PNG below minimum size ${base.byteLength + 16} bytes (requested ${totalBytes})`,
    );
  }
  const textPayload = Buffer.concat([
    Buffer.from('pad\0', 'ascii'),
    Buffer.alloc(paddingBytes, 0x61),
  ]);
  const textChunk = makePngChunk('tEXt', textPayload);
  return Buffer.concat([sig, ihdr, textChunk, idat, iend]);
}

/**
 * Builds a genuine, independently decodable 1x1 baseline grayscale JPEG (JFIF).
 */
export function buildValidBaselineJpeg(): Buffer {
  return Buffer.from([
    // SOI
    0xff, 0xd8,
    // APP0 (JFIF)
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
    0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    // DQT (quantization table 0, all 1s)
    0xff, 0xdb, 0x00, 0x43, 0x00,
    ...Array.from({ length: 64 }, () => 0x01),
    // SOF0 (1x1, 8-bit, 1 component)
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00,
    // DHT (DC table 0: 1 symbol of length 1 -> value 0)
    0xff, 0xc4, 0x00, 0x14, 0x00,
    0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00,
    // DHT (AC table 0: 1 symbol of length 1 -> value 0x00 = EOB)
    0xff, 0xc4, 0x00, 0x14, 0x10,
    0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00,
    // SOS
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    // Entropy-coded 1x1 block (DC=0 -> '0', AC=EOB -> '0', padded with 1s -> 0x3f)
    0x3f,
    // EOI
    0xff, 0xd9,
  ]);
}

/**
 * Generates a real 4000x3000 RGB PNG under 5 MiB (valid, decodable by Pillow/libpng).
 */
export async function buildRealPng4000x3000(): Promise<Buffer> {
  return sharp({
    create: {
      width: 4000,
      height: 3000,
      channels: 3,
      background: { r: 20, g: 98, b: 103 },
    },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * Generates a real 64x64 indexed-palette (colorType 3, PLTE) PNG.
 */
export async function buildRealIndexedPng(): Promise<Buffer> {
  const width = 64;
  const height = 64;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      raw[idx] = (x * 4) & 0xff;
      raw[idx + 1] = (y * 4) & 0xff;
      raw[idx + 2] = 128;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png({ palette: true, colours: 32 })
    .toBuffer();
}

/**
 * Generates a real 64x64 Adam7 interlaced (IHDR interlace=1) PNG.
 */
export async function buildRealAdam7Png(): Promise<Buffer> {
  return sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: { r: 32, g: 120, b: 140 },
    },
  })
    .png({ progressive: true })
    .toBuffer();
}

/**
 * Generates a real 128x96 baseline JPEG (SOF0).
 */
export async function buildRealBaselineJpeg(): Promise<Buffer> {
  return sharp({
    create: {
      width: 128,
      height: 96,
      channels: 3,
      background: { r: 45, g: 95, b: 130 },
    },
  })
    .jpeg({ progressive: false, quality: 85 })
    .toBuffer();
}

/**
 * Generates a real 128x96 progressive JPEG (SOF2, multi-SOS).
 */
export async function buildRealProgressiveJpeg(): Promise<Buffer> {
  return sharp({
    create: {
      width: 128,
      height: 96,
      channels: 3,
      background: { r: 160, g: 70, b: 45 },
    },
  })
    .jpeg({ progressive: true, quality: 85 })
    .toBuffer();
}

/**
 * Builds a small PNG declaring 20,000 x 20,000 pixels (400 MP > 268,402,689 limit)
 * to verify decompression-bomb pixel ceiling protection.
 */
export function buildOversizedPixelBombPng(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(20_000, 0);
  ihdrData.writeUInt32BE(20_000, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 0;
  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdrData),
    makePngChunk('IDAT', deflateSync(Buffer.from([0x00, 0x00]))),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}
