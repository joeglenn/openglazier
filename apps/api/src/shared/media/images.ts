import sharp from 'sharp';

const MAX_SIDE = 4096;

/**
 * Re-encodes an upload that sniffed as an image: applies the EXIF orientation, caps the long side,
 * and writes no metadata, so EXIF (GPS included) never reaches storage (spec §6 item 8).
 */
export async function normaliseImage(
  bytes: Uint8Array,
): Promise<{ bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' }> {
  const img = sharp(bytes)
    .rotate()
    .resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true });
  if ((await img.metadata()).format === 'png') {
    return { bytes: await img.png().toBuffer(), mime: 'image/png' };
  }
  return { bytes: await img.jpeg({ quality: 85 }).toBuffer(), mime: 'image/jpeg' };
}
