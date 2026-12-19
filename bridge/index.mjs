#!/usr/bin/env node
/**
 * Cowabunga Print Bridge.
 *
 * Runs on a computer INSIDE the shop network (for now the shop Mac; later a Raspberry Pi or an old Android phone).
 * It connects OUT to the server (Railway) over HTTPS, waits for print jobs and sends each one (ready-made ESC/POS bytes)
 * to the receipt printer over raw TCP (port 9100). Nothing has to be opened on the shop router.
 *
 * If this program is not running, slips are simply skipped and the shop keeps working (owner decision).
 *
 * Settings: environment variables, or a file bridge/.env (git-ignored) with lines KEY=value:
 *   BRIDGE_SERVER_URL   https://<your service>.up.railway.app   (http only for localhost tests)
 *   PRINT_BRIDGE_TOKEN  the same secret as in the server's PRINT_BRIDGE_TOKEN (never paste it into chat or git)
 *   PRINTER_HOST        192.168.1.242
 *   PRINTER_PORT        9100 (default)
 *   BRIDGE_NAME         a label shown in the server log (default: this computer's name)
 *
 * Start:  npm run bridge            (from the repo root)
 * Mac, keep it awake while it runs:  caffeinate -is npm run bridge
 * Node 18+ only, no packages needed.
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ---- settings ---------------------------------------------------------------------------------------------------
const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(here, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
const SERVER = (process.env.BRIDGE_SERVER_URL ?? '').replace(/\/+$/, '');
const TOKEN = process.env.PRINT_BRIDGE_TOKEN ?? '';
const PRINTER_HOST = process.env.PRINTER_HOST ?? '';
const PRINTER_PORT = Number(process.env.PRINTER_PORT) || 9100;
const NAME = (process.env.BRIDGE_NAME || os.hostname()).replace(/[^\w .-]/g, '').slice(0, 40) || 'bridge';

const log = (...a) => console.log(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Bangkok' }), ...a);
function fail(msg) {
  console.error(`Print bridge: ${msg}`);
  process.exit(1);
}
if (!SERVER) fail('set BRIDGE_SERVER_URL (e.g. https://<your service>.up.railway.app)');
let serverUrl;
try {
  serverUrl = new URL(SERVER);
} catch {
  fail('BRIDGE_SERVER_URL is not a valid address');
}
const local = ['localhost', '127.0.0.1', '::1'].includes(serverUrl.hostname);
if (serverUrl.protocol !== 'https:' && !local) fail('BRIDGE_SERVER_URL must start with https:// (the token must not travel unencrypted)');
if (TOKEN.length < 24) fail('set PRINT_BRIDGE_TOKEN (at least 24 characters, the same value as on the server)');
if (!PRINTER_HOST) fail('set PRINTER_HOST (the printer address, e.g. 192.168.1.242)');

const auth = { Authorization: `Bearer ${TOKEN}`, 'X-Bridge-Name': NAME };

// ---- printer (one job at a time) ---------------------------------------------------------------------------------
function sendOnce(bytes) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: PRINTER_HOST, port: PRINTER_PORT });
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) {
        socket.destroy();
        reject(err);
      } else {
        setTimeout(() => socket.destroy(), 500);
        resolve();
      }
    };
    const timer = setTimeout(() => finish(Object.assign(new Error('timed out'), { code: 'TIMEOUT' })), 5000);
    socket.once('connect', () => socket.end(bytes));
    socket.once('finish', () => finish());
    socket.once('error', (e) => finish(e));
  });
}
let printerQueue = Promise.resolve();
function print(bytes) {
  const job = printerQueue.then(() => sendOnce(bytes));
  printerQueue = job.catch(() => undefined);
  return job;
}

async function report(id, ok, error) {
  try {
    await fetch(`${SERVER}/api/print-bridge/jobs/${id}/result`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok, error }),
    });
  } catch (e) {
    log(`could not report job ${id}: ${e.message}`);
  }
}

async function handleJob(job) {
  const bytes = Buffer.from(job.data, 'base64');
  try {
    await print(bytes);
    log(`printed ${job.label} (${bytes.length} bytes)`);
    await report(job.id, true, null);
  } catch (e) {
    const why = `The printer (${PRINTER_HOST}) did not answer [${e.code ?? e.message}]: check that it is switched on, has paper and is on the shop network`;
    log(`FAILED ${job.label}: ${why}`);
    await report(job.id, false, why);
  }
}

// ---- stream from the server --------------------------------------------------------------------------------------
async function connectOnce() {
  const ctrl = new AbortController();
  let watchdog;
  let quietLimit = 60_000;
  const arm = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => ctrl.abort(new Error('no heartbeat from the server')), quietLimit);
  };
  arm();
  try {
    const res = await fetch(`${SERVER}/api/print-bridge/stream`, { headers: { ...auth, Accept: 'text/event-stream' }, signal: ctrl.signal });
    if (res.status === 401) fail('the server refused the token (PRINT_BRIDGE_TOKEN differs from the server)');
    if (res.status === 404) throw new Error('the server has no PRINT_BRIDGE_TOKEN set yet (or is an older version)');
    if (!res.ok || !res.body) throw new Error(`server answered ${res.status}`);
    log(`connected to ${serverUrl.host} as "${NAME}", printer ${PRINTER_HOST}:${PRINTER_PORT}`);
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body) {
      arm();
      buf += decoder.decode(chunk, { stream: true });
      let cut;
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        let event = 'message';
        let data = '';
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (event === 'hello') {
          const hb = JSON.parse(data).heartbeatMs;
          if (hb) quietLimit = hb * 3;
          arm();
        } else if (event === 'job') {
          void handleJob(JSON.parse(data));
        }
      }
    }
    throw new Error('the server closed the connection');
  } finally {
    clearTimeout(watchdog);
  }
}

let wait = 2000;
for (;;) {
  const started = Date.now();
  try {
    await connectOnce();
  } catch (e) {
    const reason = e?.cause?.code ?? e?.message ?? String(e);
    log(`disconnected: ${reason}`);
  }
  if (Date.now() - started > 60_000) wait = 2000; // it was up for a while: retry quickly
  log(`reconnecting in ${Math.round(wait / 1000)} s`);
  await new Promise((r) => setTimeout(r, wait));
  wait = Math.min(wait * 2, 30_000);
}
