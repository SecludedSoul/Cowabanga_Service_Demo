import { z } from 'zod';
import { env } from '../lib/env';
import { bucketRequest } from '../lib/s3';

/**
 * When the daily database backup (ops/db-backup) last succeeded. The job writes a small note, status/backup.json, into the
 * menu photo bucket after each successful run; the web service never gets a key to the backups themselves.
 * The note is only written on success, so "too old" covers every kind of failure, also a job that never started.
 */
const STALE_AFTER_MS = 26 * 60 * 60_000; // daily job, and Railway starts it some minutes late
const CACHE_MS = 5 * 60_000;
const noteSchema = z.object({ finishedAt: z.iso.datetime(), copies: z.number().int(), orders: z.number().int() });

/** ok | stale (too old) | none (no run recorded yet) | unknown (the note could not be read) | off (no bucket: development) */
export interface BackupStatus {
  state: 'ok' | 'stale' | 'none' | 'unknown' | 'off';
  finishedAt: string | null;
  copies: number | null;
  orders: number | null;
}
type Note = z.infer<typeof noteSchema> | 'none' | 'unknown';
let cached: { at: number; note: Note } | undefined;

async function readNote(): Promise<Note> {
  try {
    const res = await bucketRequest(env.photoBucket!, 'GET', 'status/backup.json');
    if (res.status === 404) return 'none';
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return noteSchema.parse(await res.json());
  } catch (e) {
    console.error('[backup] status could not be read:', e instanceof Error ? e.message : e);
    return 'unknown';
  }
}

export async function backupStatus(now = Date.now()): Promise<BackupStatus> {
  const empty = { finishedAt: null, copies: null, orders: null };
  if (!env.photoBucket) return { state: 'off', ...empty };
  if (!cached || now - cached.at > CACHE_MS) cached = { at: now, note: await readNote() };
  const { note } = cached;
  if (typeof note === 'string') return { state: note, ...empty };
  return { state: now - Date.parse(note.finishedAt) > STALE_AFTER_MS ? 'stale' : 'ok', finishedAt: note.finishedAt, copies: note.copies, orders: note.orders };
}
