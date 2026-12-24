const SECRET_KEY = /token|secret|password|authorization|client_id|^code$|signature|session_?url|upload_?id/i;

/** Removes credentials and signed-link queries before a platform response is stored or logged. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[truncated]';
  if (typeof value === 'string') {
    const clean = value.replace(/(https?:\/\/[^\s"'?]+)\?[^\s"']+/g, '$1?[redacted]');
    return clean.length > 2000 ? `${clean.slice(0, 2000)}…` : clean;
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) && typeof v !== 'object' ? '[redacted]' : redact(v, depth + 1)]),
    );
  }
  return value;
}
