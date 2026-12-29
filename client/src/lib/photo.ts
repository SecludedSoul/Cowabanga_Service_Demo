const MAX_SIDE = 1000; // menu cards are at most ~400 px wide: sharp on a retina iPad, 50-250 KB per photo
const QUALITY = 0.82;

/** Shrink a picked picture in the browser and return it as a JPEG. This also drops the location and camera data phones add. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error('This file cannot be opened as a picture: use a JPG or PNG');
    });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#222222'; // JPEG has no transparency: see-through PNGs get the card colour
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    if (!blob) throw new Error('The picture could not be prepared: try another one');
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
