import path from 'node:path';
import dotenv from 'dotenv';

// Load server/.env regardless of the process cwd (works for src/ and dist/).
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const isProduction = process.env.NODE_ENV === 'production';

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

if (isProduction) {
  if ((process.env.JWT_SECRET ?? '').length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }
  if (process.env.LIFF_MOCK === 'true') {
    console.warn('⚠️  LIFF_MOCK=true in production: anyone can sign in as demo staff. Set LIFF_MOCK=false for real users.');
  }
}

const photo = {
  endpoint: process.env.PHOTO_S3_ENDPOINT ?? '',
  bucket: process.env.PHOTO_S3_BUCKET ?? '',
  region: process.env.PHOTO_S3_REGION || 'auto',
  accessKeyId: process.env.PHOTO_S3_ACCESS_KEY_ID ?? '',
  secretAccessKey: process.env.PHOTO_S3_SECRET_ACCESS_KEY ?? '',
};

export const env = {
  isProduction,
  port: Number(process.env.PORT) || 3000,
  databaseUrl: required('DATABASE_URL'),
  jwtSecret: required('JWT_SECRET'),
  appUrl: process.env.APP_URL ?? '',
  /** Server-side twin of VITE_LIFF_MOCK. Never enable in production with real users. */
  liffMock: process.env.LIFF_MOCK === 'true',
  /** Numeric LINE Login channel id = the part of the LIFF ID before the dash. */
  lineLoginChannelId: (process.env.VITE_LINE_LIFF_ID ?? '').split('-')[0] || undefined,
  /**
   * Switched OFF for now (everyone on shift can reject, the shift grid is not used yet). Set REJECT_REQUIRES_CLOCK_IN=true to
   * require STAFF to be clocked in today before they can reject an order; no code change needed.
   */
  rejectRequiresClockIn: process.env.REJECT_REQUIRES_CLOCK_IN === 'true',
  /**
   * PAUSED (owner decision 2026-12-15): the LINE message to the kitchen for every new order is OFF by default. The free LINE
   * plan allows only 300 messages a month, so a busy day would need a paid plan. It will be reworked together with the
   * LINE Official Account marketing / customer ordering work. Nothing was removed: set LINE_KITCHEN_PUSH=true to turn it back on
   * (restart only). Staff screens still sign in through LINE LIFF; that is a different thing and is not paused.
   */
  lineKitchenPush: process.env.LINE_KITCHEN_PUSH === 'true',
  lineChannelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN || undefined,
  /** The full LIFF id (VITE_LINE_LIFF_ID): deep links into the LIFF app are https://liff.line.me/<id>/<path>. */
  lineLiffId: process.env.VITE_LINE_LIFF_ID || undefined,
  /** Kitchen LINE messages: orders arriving within this many seconds of the last message are merged into one. */
  lineBatchMs: Math.max(0, Number(process.env.LINE_BATCH_SECONDS ?? 60) || 0) * 1000,
  /**
   * Receipt / kitchen-ticket printer (ESC/POS over raw TCP). Only set it on a server that runs INSIDE the shop network
   * (e.g. a computer at the shop); unset = nothing is printed (Railway cannot reach a printer in the shop's LAN).
   */
  printerHost: process.env.PRINTER_HOST || undefined,
  printerPort: Number(process.env.PRINTER_PORT) || 9100,
  /**
   * Secret shared with the Print Bridge program in the shop (production). Unset = no bridge, nothing printed on Railway.
   * At least 24 characters; never in git or chat.
   */
  printBridgeToken: (process.env.PRINT_BRIDGE_TOKEN ?? '').length >= 24 ? process.env.PRINT_BRIDGE_TOKEN : undefined,
  /** Private bucket for menu photos. Unset = a local folder in development, uploads refused in production. */
  photoBucket: photo.endpoint && photo.bucket && photo.accessKeyId && photo.secretAccessKey ? photo : undefined,
  /** Receipt header. Company details live in the server's .env, never in git. */
  receiptShopName: process.env.RECEIPT_SHOP_NAME || 'COWABUNGA PIZZERIA',
  /** Address lines separated by "|". */
  receiptAddress: (process.env.RECEIPT_ADDRESS ?? '').split('|').map((s) => s.trim()).filter(Boolean),
  receiptTaxId: process.env.RECEIPT_TAX_ID || '',
  receiptBranch: process.env.RECEIPT_BRANCH || 'Head Office',
  /**
   * ON until the Revenue Department has approved the POS for abbreviated tax invoices: every receipt says
   * "TEST PRINT - NOT A TAX INVOICE". Set RECEIPT_TEST_BANNER=false only after that approval.
   */
  receiptTestBanner: process.env.RECEIPT_TEST_BANNER !== 'false',
};
