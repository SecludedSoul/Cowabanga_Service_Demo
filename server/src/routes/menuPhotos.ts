import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { HttpError } from '../lib/http';
import { loadPhoto, PHOTO_NAME, savePhoto } from '../services/photoStore';

const MAX_BYTES = 1024 * 1024; // the browser shrinks photos first, a normal one is 50-250 KB

/** GET /api/menu-photos/:name — public like any other picture on the site; the bucket itself stays private. */
export const menuPhotosRouter = Router();
menuPhotosRouter.get('/:name', async (req, res) => {
  const name = req.params.name;
  const photo = PHOTO_NAME.test(name) ? await loadPhoto(name) : null;
  if (!photo) throw new HttpError(404, 'Photo not found');
  res.set({ 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }).type('jpg').send(photo);
});

/** POST /api/admin/menu-photos (body = the JPEG itself) -> { imageUrl }. Mounted behind ADMIN / OWNER. The menu item is saved separately. */
export const menuPhotoUpload = [
  express.raw({ type: 'image/jpeg', limit: MAX_BYTES }),
  (err: { type?: string }, _req: Request, _res: Response, next: NextFunction) =>
    next(err.type === 'entity.too.large' ? new HttpError(413, 'The photo is too large (1 MB at most)') : err),
  async (req: Request, res: Response) => {
    const b: unknown = req.body;
    const isJpeg = Buffer.isBuffer(b) && b.length > 100 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    if (!isJpeg) throw new HttpError(400, 'Send the photo as a JPEG');
    res.status(201).json({ imageUrl: `/api/menu-photos/${await savePhoto(b)}` });
  },
];
