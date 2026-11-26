export const preparationLimits = {
  sourceBytes: 100 * 1024 * 1024,
  units: 200,
  pixels: 196_000_000,
  textCharacters: 2_000_000,
  durationMs: 180_000,
} as const;

export function imagePixels(bytes: Uint8Array): number {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0;
  if (data.length >= 24 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && data.toString('ascii', 12, 16) === 'IHDR') {
    width = data.readUInt32BE(16); height = data.readUInt32BE(20);
  } else if (data[0] === 0xff && data[1] === 0xd8) {
    for (let offset = 2; offset + 9 < Math.min(data.length, 1024 * 1024);) {
      if (data[offset++] !== 0xff) break;
      while (data[offset] === 0xff) offset++;
      const marker = data[offset++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      const length = data.readUInt16BE(offset);
      if (length < 2 || offset + length > data.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) { height = data.readUInt16BE(offset + 3); width = data.readUInt16BE(offset + 5); break; }
      offset += length;
    }
  }
  if (!width || !height || width > 20_000 || height > 20_000 || width * height > 20_000_000) throw new Error('image_pixel_limit');
  return width * height;
}
