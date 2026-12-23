import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { normaliseImage } from './images.js';
import { sniffUpload } from './sniff.js';

const blank = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#fff' } });

describe('normaliseImage', () => {
  it('strips GPS EXIF from a JPEG', async () => {
    const jpeg = await blank(8, 8)
      .jpeg()
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 2/1 0/1' } })
      .toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();
    const out = await normaliseImage(jpeg);
    expect(out.mime).toBe('image/jpeg');
    expect((await sharp(out.bytes).metadata()).exif).toBeUndefined();
  });

  it('keeps a PNG a PNG, turns a WebP into a JPEG, and caps the long side at 4096 px', async () => {
    const png = await normaliseImage(await blank(5000, 10).png().toBuffer());
    expect(png.mime).toBe('image/png');
    expect(await sharp(png.bytes).metadata()).toMatchObject({ format: 'png', width: 4096 });
    const webp = await normaliseImage(await blank(10, 20).webp().toBuffer());
    expect(await sharp(webp.bytes).metadata()).toMatchObject({ format: 'jpeg', height: 20 });
  });
});

describe('sniffUpload', () => {
  const text = (s: string) => new TextEncoder().encode(s);

  it('a PDF is application/pdf, an SVG is refused', () => {
    expect(sniffUpload(text('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffUpload(text('<svg/>'))).toBeUndefined();
  });

  it('knows WebP by RIFF....WEBP, and JPEG and PNG by their magic', async () => {
    expect(sniffUpload(await blank(2, 2).webp().toBuffer())).toBe('image/webp');
    expect(sniffUpload(text('RIFF\0\0\0\0WAVE'))).toBeUndefined();
    expect(sniffUpload(await blank(2, 2).jpeg().toBuffer())).toBe('image/jpeg');
    expect(sniffUpload(await blank(2, 2).png().toBuffer())).toBe('image/png');
  });
});
