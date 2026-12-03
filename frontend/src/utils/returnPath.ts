/**
 * Validate a `?from=` return target: only an in-app absolute path is allowed.
 * Rejects protocol-relative (`//host`) and backslash (`/\host`) forms that
 * browsers resolve to another origin.
 */
export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null
  return raw
}
