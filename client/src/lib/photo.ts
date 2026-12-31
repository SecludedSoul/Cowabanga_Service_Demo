const MAX_SIDE = 1000; // menu cards are at most ~400 px wide: sharp on a retina iPad, 50-250 KB per photo
const QUALITY = 0.82;

/** Shrink a picked picture in the browser and return it as a JPEG. This also drops the location and camera data phones add. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  const pic = await openPicture(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(pic.width, pic.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(pic.width * scale));
    canvas.height = Math.max(1, Math.round(pic.height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#222222'; // JPEG has no transparency: see-through PNGs get the card colour
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(pic.source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    if (!blob) throw new Error('The picture could not be prepared: try another one');
    return blob;
  } finally {
    pic.close();
  }
}

interface Picture {
  source: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

/**
 * Decode the file already turned upright (phone photos are often stored sideways with a "rotate" note in the file).
 * createImageBitmap gives the upright picture and ITS size in one object, so the canvas can never get the width and
 * height of the sideways version (which would squeeze or stretch the photo). Older browsers fall back to an <img>.
 */
async function openPicture(file: File): Promise<Picture> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      // not decodable this way (or the option is unknown): try the <img> path below
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error('This file cannot be opened as a picture: use a JPG or PNG');
  }
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
}
