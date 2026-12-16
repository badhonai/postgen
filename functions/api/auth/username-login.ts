import { jsonError, type Env } from '../../_lib/env'

/**
 * POST /api/auth/username-login { username, password }
 *
 * Resolves a username to its account server-side (service role), then runs
 * the Supabase password grant server-side and returns only session tokens.
 * The account email is never sent to the client, so usernames cannot be used
 * to harvest emails. All failures return one generic 401.
 *
 * Fallback claim: if no profile has the username yet and exactly one auth
 * user's email prefix matches it and that profile has no username, a
 * successful password login claims the username for that account. This lets
 * existing accounts (e.g. test@pages.dev -> "test") start using username
 * login with no admin step, and the claim only happens after the password
 * has been proven.
 */

const USERNAME_RE = /^[a-z0-9][a-z0-9_.-]{2,29}$/

// Soft per-isolate rate limit: 10 attempts / 5 min per IP+username.
const buckets = new Map<string, { start: number; count: number }>()
function rateAllow(key: string): boolean {
  const now = Date.now()
  const b = buckets.get(key)
  if (!b || now - b.start >= 300_000) {
    buckets.set(key, { start: now, count: 1 })
    return true
  }
  b.count += 1
  return b.count <= 10
}

function svcHeaders(env: Env): Record<string, string> {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    'content-type': 'application/json',
  }
}

async function findProfileByUsername(
  env: Env,
  username: string,
): Promise<{ id: string; username: string | null } | null> {
  const url = `${env.SUPABASE_URL}/rest/v1/profiles?username=eq.${encodeURIComponent(username)}&select=id,username&limit=1`
  const res = await fetch(url, { headers: svcHeaders(env) })
  if (!res.ok) return null
  const rows = (await res.json()) as Array<{ id: string; username: string | null }>
  return rows[0] ?? null
}

async function profileUsername(env: Env, userId: string): Promise<string | null | undefined> {
  const url = `${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=username&limit=1`
  const res = await fetch(url, { headers: svcHeaders(env) })
  if (!res.ok) return undefined
  const rows = (await res.json()) as Array<{ username: string | null }>
  return rows[0]?.username ?? null
}

async function emailForUser(env: Env, userId: string): Promise<string | null> {
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    headers: svcHeaders(env),
  })
  if (!res.ok) return null
  const user = (await res.json()) as { email?: string }
  return user.email ?? null
}

/** Exactly one auth user whose email prefix equals the username, else null. */
async function fallbackUserByEmailPrefix(
  env: Env,
  username: string,
): Promise<{ id: string; email: string } | null> {
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/users?page=1&per_page=1000`, {
    headers: svcHeaders(env),
  })
  if (!res.ok) return null
  const body = (await res.json()) as { users?: Array<{ id: string; email?: string }> }
  const matches = (body.users ?? []).filter(
    (u) => u.email && u.email.split('@')[0]?.toLowerCase() === username,
  )
  if (matches.length !== 1 || !matches[0].email) return null
  const current = await profileUsername(env, matches[0].id)
  if (current !== null) return null // already has a (different) username, or lookup failed
  return { id: matches[0].id, email: matches[0].email }
}

async function claimUsername(env: Env, userId: string, username: string): Promise<void> {
  // Best effort: unique index arbitrates races; failure just means the
  // username stays unclaimed and can be set later in Settings.
  await fetch(`${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    headers: { ...svcHeaders(env), prefer: 'return=minimal' },
    body: JSON.stringify({ username }),
  }).catch(() => undefined)
}

export async function onRequestPost(context: {
  request: Request
  env: Env
}): Promise<Response> {
  const { request, env } = context
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return jsonError('server not configured', 500)
  }
  let body: { username?: unknown; password?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return jsonError('invalid credentials', 401)
  }
  const username =
    typeof body.username === 'string'
      ? body.username.trim().toLowerCase().replace(/^@/, '')
      : ''
  const password = typeof body.password === 'string' ? body.password : ''
  if (!USERNAME_RE.test(username) || !password || password.length > 512) {
    return jsonError('invalid credentials', 401)
  }
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  if (!rateAllow(`${ip}:${username}`)) return jsonError('too many attempts', 429)

  const profile = await findProfileByUsername(env, username)
  let userId: string | null = profile?.id ?? null
  let email: string | null = userId ? await emailForUser(env, userId) : null
  let isFallbackClaim = false
  if (!email) {
    const fallback = await fallbackUserByEmailPrefix(env, username)
    if (fallback) {
      userId = fallback.id
      email = fallback.email
      isFallbackClaim = true
    }
  }
  if (!email || !userId) return jsonError('invalid credentials', 401)

  const grant = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  })
  if (!grant.ok) return jsonError('invalid credentials', 401)
  const session = (await grant.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    token_type?: string
  }
  if (!session.access_token || !session.refresh_token) {
    return jsonError('invalid credentials', 401)
  }
  if (isFallbackClaim) await claimUsername(env, userId, username)
  return Response.json({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: session.expires_in ?? null,
    token_type: session.token_type ?? 'bearer',
    username,
  })
}
