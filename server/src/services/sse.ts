import type { Response } from 'express';

/**
 * In-memory Server-Sent Events broadcaster. Fine for the single-instance
 * Railway demo; swap for Postgres LISTEN/NOTIFY or Redis if it ever scales out.
 */
const clients = new Set<Response>();

export function addSseClient(res: Response) {
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // disable proxy buffering
  });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  clients.add(res);
  res.on('close', () => clients.delete(res));
}

export function broadcast(event: string, data: unknown) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of clients) client.write(frame);
}

// Comment-line heartbeat keeps idle connections alive through proxies.
setInterval(() => {
  for (const client of clients) client.write(': ping\n\n');
}, 25_000).unref();
