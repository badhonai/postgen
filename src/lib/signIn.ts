import { supabase } from './supabase'
import { isValidUsername, normalizeUsername } from './username'

/**
 * Sign in with an email OR a username. Emails go straight to Supabase;
 * usernames go through /api/auth/username-login, which resolves the account
 * server-side and returns session tokens (the email is never exposed).
 * Returns the signed-in user's email when known.
 */
export async function signInWithIdentifier(
  identifier: string,
  password: string,
  client = supabase,
): Promise<{ email: string | null }> {
  if (!client) throw new Error('Sign-in is not configured.')
  const id = identifier.trim()
  if (id.includes('@') && !id.startsWith('@')) {
    const { data, error } = await client.auth.signInWithPassword({ email: id, password })
    if (error) throw new Error('Invalid email or password.')
    return { email: data.user?.email ?? id }
  }
  const username = normalizeUsername(id)
  if (!isValidUsername(username)) throw new Error('Invalid username or password.')
  const res = await fetch('/api/auth/username-login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  if (!res.ok) {
    throw new Error(
      res.status === 429
        ? 'Too many attempts. Wait a few minutes and try again.'
        : 'Invalid username or password.',
    )
  }
  const session = (await res.json()) as { access_token: string; refresh_token: string }
  const { data, error } = await client.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  })
  if (error) throw new Error('Invalid username or password.')
  return { email: data.user?.email ?? null }
}
