// shortcut: jsdom has no canvas, so this is covered by the field e2e (Task 14), not a unit test.
/** Long side ≤ 2560 px, JPEG 0.85, EXIF orientation applied; re-encoding through a canvas drops all metadata (EXIF, GPS). */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(
    Math.round(bitmap.width * scale),
    Math.round(bitmap.height * scale),
  );
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('This browser cannot resize photos.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
}
