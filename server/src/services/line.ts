import { env } from '../lib/env';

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

/** Flex bubble asking the HeadShift to approve a clock-in. */
export function clockInRequestFlex(staffName: string, clockInTime: string, duty: string): FlexMessage {
  const link = env.appUrl ? `${env.appUrl.replace(/\/$/, '')}/liff/clock-in` : undefined;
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
