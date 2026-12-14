import { env } from '../lib/env';
import { HttpError } from '../lib/http';

export interface FlexMessage {
  altText: string;
  contents: Record<string, unknown>;
}

/**
 * Push a Flex Message to a LINE user. With no LINE_CHANNEL_ACCESS_TOKEN (demo / mock mode)
 * the message is logged to the console instead — a notification problem must never fail the request.
 */
export async function pushFlex(lineUserId: string | null | undefined, message: FlexMessage): Promise<void> {
  if (!lineUserId) return;
  if (!env.lineChannelAccessToken) {
    console.log(`[LINE Flex → ${lineUserId}] ${message.altText}\n${JSON.stringify(message.contents)}`);
    return;
  }
  try {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.lineChannelAccessToken}` },
      body: JSON.stringify({
        to: lineUserId,
        messages: [{ type: 'flex', altText: message.altText, contents: message.contents }],
      }),
    });
    if (!res.ok) console.error('LINE push failed', res.status, await res.text());
  } catch (err) {
    console.error('LINE push error', err);
  }
}

/** Verify a LIFF ID token with LINE and return the LINE user id (`sub`). Throws HttpError 503/401. */
export async function verifyLineIdToken(idToken: string): Promise<string> {
  if (!env.lineLoginChannelId) throw new HttpError(503, 'LINE LIFF is not configured (VITE_LINE_LIFF_ID)');
  const verify = await fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: env.lineLoginChannelId }),
  });
  if (!verify.ok) throw new HttpError(401, 'LINE ID token verification failed');
  const claims = (await verify.json()) as { sub?: string };
  if (!claims.sub) throw new HttpError(401, 'LINE ID token has no subject');
  return claims.sub;
}

/**
 * Link to a page of the app for use inside a LINE message. With a LIFF id it is a LIFF deep link
 * (https://liff.line.me/<id>/liff/orders): it opens inside LINE and signs the staff member in. This needs the LIFF
 * app's Endpoint URL to be the site root, because LINE appends the path to it. Without a LIFF id (demo) it is a plain web link.
 */
export function appLink(path: string): string {
  if (env.lineLiffId) return `https://liff.line.me/${env.lineLiffId}${path}`;
  return `${env.appUrl.replace(/\/$/, '')}${path}`;
}

/**
 * Push a plain text message to a LINE user. Same rules as pushFlex: logged to the console when there is no access
 * token (demo), and it never throws. Returns true when LINE accepted the message (or when only logging).
 */
export async function pushText(lineUserId: string | null | undefined, text: string): Promise<boolean> {
  if (!lineUserId) return false;
  if (!env.lineChannelAccessToken) {
    console.log(`[LINE text → ${lineUserId}]\n${text}`);
    return true;
  }
  try {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.lineChannelAccessToken}` },
      body: JSON.stringify({ to: lineUserId, messages: [{ type: 'text', text: text.slice(0, 4900) }] }),
    });
    if (!res.ok) {
      console.error('LINE push failed', res.status, await res.text().catch(() => ''));
      return false;
    }
    return true;
  } catch (err) {
    console.error('LINE push error', err);
    return false;
  }
}

/** Flex bubble asking the HeadShift to approve a clock-in. */
export function clockInRequestFlex(staffName: string, clockInTime: string, duty: string): FlexMessage {
  const link = env.lineLiffId || env.appUrl ? appLink('/liff/clock-in') : undefined;
  return {
    altText: `${staffName} is waiting for clock-in approval`,
    contents: {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        contents: [
          { type: 'text', text: 'HEADSHIFT APPROVAL', size: 'xs', color: '#FFB300', weight: 'bold' },
          { type: 'text', text: staffName, size: 'xl', weight: 'bold' },
          { type: 'text', text: `${duty} · clocked in ${clockInTime} BKK`, size: 'sm', color: '#888888', wrap: true },
        ],
      },
      ...(link
        ? { footer: { type: 'box', layout: 'vertical', contents: [{ type: 'button', style: 'primary', action: { type: 'uri', label: 'Review', uri: link } }] } }
        : {}),
    },
  };
}
