/** Thin fetch wrapper. Auth is an HttpOnly cookie, so no tokens live in JS. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** `body` is sent as JSON, except a Blob, which is sent as it is (its own type). */
export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const file = options.body instanceof Blob ? options.body : undefined;
  const res = await fetch(`/api${path}`, {
    method: options.method ?? (options.body ? 'POST' : 'GET'),
    headers: options.body ? { 'Content-Type': file ? file.type : 'application/json' } : undefined,
    body: file ?? (options.body ? JSON.stringify(options.body) : undefined),
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Request failed (${res.status})`);
  return data as T;
}
