import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../lib/env';
import { HttpError } from '../lib/http';

/**
 * Menu photos. Production: a private S3-compatible bucket (Railway bucket `menu-photos`), because files written to the web
 * service's own disk vanish at every deploy. Without bucket settings a development server uses a local folder.
 * A photo's name is the hash of its content, so a name never changes meaning and browsers may cache it for good.
 */
export const PHOTO_NAME = /^[0-9a-f]{40}\.jpg$/;
const LOCAL_DIR = path.resolve(__dirname, '../../uploads/menu-photos');
const TIMEOUT_MS = 15_000;

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest();

/** One request to the bucket, signed with AWS Signature Version 4. `key` only ever holds [a-z0-9./-], so it needs no escaping. */
async function bucketRequest(method: 'GET' | 'PUT', key: string, body?: Buffer): Promise<Response> {
  const s3 = env.photoBucket!;
  const host = `${s3.bucket}.${new URL(s3.endpoint).host}`;
  const amzDate = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const bodyHash = sha256(body ?? '');
  const signed: Record<string, string> = { host, 'x-amz-content-sha256': bodyHash, 'x-amz-date': amzDate };
  if (body) signed['content-type'] = 'image/jpeg';
  const names = Object.keys(signed).sort();
  const canonical = [method, `/${key}`, '', ...names.map((n) => `${n}:${signed[n]}`), '', names.join(';'), bodyHash].join('\n');
  const scope = `${day}/${s3.region}/s3/aws4_request`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${s3.secretAccessKey}`, day), s3.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n')).digest('hex');
  const { host: _host, ...headers } = signed; // fetch sets Host itself
  return fetch(`https://${host}/${key}`, {
    method,
    headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${s3.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` },
    body: body ? new Uint8Array(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** Store a JPEG and return its file name. */
export async function savePhoto(jpeg: Buffer): Promise<string> {
  const name = `${sha256(jpeg).slice(0, 40)}.jpg`;
  if (env.photoBucket) {
    const res = await bucketRequest('PUT', `menu/${name}`, jpeg).catch((e: unknown) => e as Error);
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
  const res = await bucketRequest('GET', `menu/${name}`).catch((e: unknown) => e as Error);
  if (!(res instanceof Error) && res.ok) return Buffer.from(await res.arrayBuffer());
  if (!(res instanceof Error) && res.status === 404) return null;
  console.error('[photos] read failed:', res instanceof Error ? res.message : `HTTP ${res.status}`);
  throw new HttpError(503, 'The photo could not be read');
}
