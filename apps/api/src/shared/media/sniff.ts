const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const ascii = (s: string): number[] => Array.from(new TextEncoder().encode(s));

const startsWith = (bytes: Uint8Array, magic: readonly number[], at = 0): boolean =>
  magic.every((b, i) => bytes[at + i] === b);

/** The MIME type the bytes really are; the browser-sent type and filename are not trusted. */
export function sniffImage(bytes: Uint8Array): 'image/png' | 'image/jpeg' | undefined {
  if (startsWith(bytes, PNG)) return 'image/png';
  if (startsWith(bytes, JPEG)) return 'image/jpeg';
  return undefined;
}

/** Diary and enquiry uploads. No SVG or HTML: they can carry script (spec §6 item 8). */
export function sniffUpload(
  bytes: Uint8Array,
): 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf' | undefined {
  const image = sniffImage(bytes);
  if (image !== undefined) return image;
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  if (startsWith(bytes, ascii('%PDF-'))) return 'application/pdf';
  return undefined;
}
