import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../lib/env';
import { HttpError } from '../lib/http';
import { bucketRequest } from '../lib/s3';

/**
 * Menu photos. Production: a private S3-compatible bucket (Railway bucket `menu-photos`), because files written to the web
 * service's own disk vanish at every deploy. Without bucket settings a development server uses a local folder.
 * A photo's name is the hash of its content, so a name never changes meaning and browsers may cache it for good.
 */
export const PHOTO_NAME = /^[0-9a-f]{40}\.jpg$/;
const LOCAL_DIR = path.resolve(__dirname, '../../uploads/menu-photos');
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/** Store a JPEG and return its file name. */
export async function savePhoto(jpeg: Buffer): Promise<string> {
  const name = `${sha256(jpeg).slice(0, 40)}.jpg`;
  if (env.photoBucket) {
    const res = await bucketRequest(env.photoBucket, 'PUT', `menu/${name}`, { data: jpeg, type: 'image/jpeg' }).catch((e: unknown) => e as Error);
    if (res instanceof Error || !res.ok) {
      console.error('[photos] upload failed:', res instanceof Error ? res.message : `HTTP ${res.status}`);
      throw new HttpError(503, 'The photo could not be stored: try again');
    }
  } else if (env.isProduction) {
    throw new HttpError(503, 'Photo storage is not set up on this server');
  } else {
    await fs.mkdir(LOCAL_DIR, { recursive: true });
    await fs.writeFile(path.join(LOCAL_DIR, name), jpeg);
  }
  return name;
}

/** The photo's bytes, or null when there is no such photo. `name` must match PHOTO_NAME. */
export async function loadPhoto(name: string): Promise<Buffer | null> {
  if (!env.photoBucket) return env.isProduction ? null : fs.readFile(path.join(LOCAL_DIR, name)).catch(() => null);
  const res = await bucketRequest(env.photoBucket, 'GET', `menu/${name}`).catch((e: unknown) => e as Error);
  if (!(res instanceof Error) && res.ok) return Buffer.from(await res.arrayBuffer());
  if (!(res instanceof Error) && res.status === 404) return null;
  console.error('[photos] read failed:', res instanceof Error ? res.message : `HTTP ${res.status}`);
  throw new HttpError(503, 'The photo could not be read');
}
