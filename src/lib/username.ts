export const USERNAME_RE = /^[a-z0-9][a-z0-9_.-]{2,29}$/

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@/, '')
}

export function isValidUsername(raw: string): boolean {
  return USERNAME_RE.test(normalizeUsername(raw))
}
