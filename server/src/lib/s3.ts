import { createHash, createHmac } from 'node:crypto';

export interface BucketSettings {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const TIMEOUT_MS = 15_000;
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const hmac = (key: Buffer | string, data: string) => createHmac('sha256', key).update(data).digest();

/** One request to a private S3-compatible bucket, signed with AWS Signature Version 4. `key` may only hold [a-z0-9./-] (nothing to escape). */
export async function bucketRequest(s3: BucketSettings, method: 'GET' | 'PUT', key: string, body?: { data: Buffer; type: string }): Promise<Response> {
  const host = `${s3.bucket}.${new URL(s3.endpoint).host}`;
  const amzDate = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const bodyHash = sha256(body?.data ?? '');
  const signed: Record<string, string> = { host, 'x-amz-content-sha256': bodyHash, 'x-amz-date': amzDate };
  if (body) signed['content-type'] = body.type;
  const names = Object.keys(signed).sort();
  const canonical = [method, `/${key}`, '', ...names.map((n) => `${n}:${signed[n]}`), '', names.join(';'), bodyHash].join('\n');
  const scope = `${day}/${s3.region}/s3/aws4_request`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${s3.secretAccessKey}`, day), s3.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n')).digest('hex');
  const { host: _host, ...headers } = signed; // fetch sets Host itself
  return fetch(`https://${host}/${key}`, {
    method,
    headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${s3.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` },
    body: body ? new Uint8Array(body.data) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}
