const BKK = 'Asia/Bangkok';

export const formatTHB = (n: number) => `${n.toLocaleString('en-US')}฿`;
export const formatTHBLong = (n: number) => `${n.toLocaleString('en-US')} THB`;

/** HH:mm in Asia/Bangkok */
export function bangkokClock(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: BKK, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
}

/** mm:ss elapsed since an ISO timestamp (hh:mm:ss past one hour) */
export function elapsed(fromIso: string, now: number): string {
  const total = Math.max(0, Math.floor((now - new Date(fromIso).getTime()) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
