import { serviceClient } from './auth'
import type { Env } from './env'
import { sha256Hex, threadToContentText, weightedLength } from '../../src/lib/text'
import { blacklistHits } from '../../src/lib/blacklist'
import { CAPTION_PRESET_GUIDE, captionPresetOf, type CaptionPreset } from '../../src/lib/types'
import { signAsset } from './signing'

export class AgentError extends Error {
  status: number
  body: unknown
  constructor(status: number, body: unknown) {
    super(typeof body === 'object' && body !== null ? JSON.stringify(body) : String(body))
    this.status = status
    this.body = body
  }
}

export type CreatedVia = 'api' | 'mcp'
export type AgentAuth = { keyId: string; userId: string }

export const SIMILARITY_BLOCK = 0.65
export const SIMILARITY_SHOW = 0.45
export const DAILY_POST_CAP = 50

function db(env: Env) {
  return serviceClient(env)
}

function fail(error: { message: string } | null): never {
  throw new AgentError(500, { error: error?.message ?? 'database error' })
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'project'
  )
}

/** Hard block on the project's blacklist (words/symbols) — agent writes only. */
function assertBlacklist(brandVoice: unknown, text: string): void {
  const bv = (brandVoice ?? {}) as { blacklist?: string[]; tabooWords?: string[] }
  const hits = blacklistHits(text, bv.blacklist ?? bv.tabooWords ?? [])
  if (hits.length > 0) {
    throw new AgentError(403, {
      error: 'blacklisted',
      message: `Post contains blacklisted terms: ${hits.join(', ')}`,
      hits,
    })
  }
}

// ────────────────────────────── activity ──────────────────────────────

export type AgentSurface = 'rest' | 'mcp'

/** CreatedVia says 'api'; the audit enum calls the same thing 'rest'. */
export function surfaceOf(via: CreatedVia): AgentSurface {
  return via === 'mcp' ? 'mcp' : 'rest'
}

/**
 * One row in the agent audit feed.
 *
 * The table is deliberately post-centric — surface, action, and an optional
 * target_post_id — with everything else carried in a jsonb `request` blob, so
 * non-post targets (projects, prompts, keys) ride along there rather than in
 * columns that do not exist.
 *
 * This used to insert `key_id`, `target_table`, `target_id` and `metadata`,
 * none of which are columns of agent_activity, and it ignored the error — so
 * the insert failed on every single call and the feed was silently empty.
 * Errors are still swallowed (the audit trail must never break the caller's
 * request) but they are now logged.
 */
export async function logActivity(
  env: Env,
  auth: AgentAuth,
  surface: AgentSurface,
  action: string,
  target: { table?: string; id?: string } = {},
  metadata?: unknown,
): Promise<void> {
  const request: Record<string, unknown> = {
    ...(target.table ? { table: target.table } : {}),
    ...(target.id ? { id: target.id } : {}),
    ...(metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>) : {}),
  }
  const { error } = await db(env).from('agent_activity').insert({
    user_id: auth.userId,
    api_key_id: auth.keyId,
    surface,
    action,
    // only a real post id can satisfy the FK
    target_post_id: target.table === 'posts' ? target.id ?? null : null,
    request,
  })
  if (error) console.error('agent_activity insert failed:', error.message)
}

// ────────────────────────────── profile ──────────────────────────────

/** Account-wide global instructions for the API key owner only. */
export async function getProfile(env: Env, userId: string) {
  const { data, error } = await db(env)
    .from('profiles')
    .select('id, display_name, global_instructions')
    .eq('id', userId)
    .maybeSingle()
  if (error) fail(error)
  if (!data) throw new AgentError(404, { error: 'profile not found' })
  return data
}

export async function updateProfile(
  env: Env,
  auth: AgentAuth,
  via: CreatedVia,
  input: { globalInstructions?: unknown },
) {
  if (input.globalInstructions !== undefined && typeof input.globalInstructions !== 'string' && input.globalInstructions !== null) {
    throw new AgentError(400, { error: 'global_instructions must be a string or null' })
  }
  if (input.globalInstructions === undefined) return getProfile(env, auth.userId)
  const text = typeof input.globalInstructions === 'string' ? input.globalInstructions.trim() : null
  if (text && text.length > 8000) {
    throw new AgentError(400, { error: 'global_instructions too long', message: 'max 8000 characters' })
  }
  const { data, error } = await db(env)
    .from('profiles')
    .update({ global_instructions: text || null })
    .eq('id', auth.userId)
    .select('id, display_name, global_instructions')
    .maybeSingle()
  if (error) fail(error)
  if (!data) throw new AgentError(404, { error: 'profile not found' })
  await logActivity(env, auth, surfaceOf(via), 'profile.update', { table: 'profiles', id: auth.userId }, {
    global_instructions_chars: text?.length ?? 0,
  })
  return data
}

// ────────────────────────────── projects ──────────────────────────────

/**
 * Lite project list — id, name, @handle and post count ONLY.
 * The full profile (brand voice, samples, knowledge…) is getProject's job;
 * dumping it for every project wastes the agent's context and invites it
 * to draft for the wrong project before the user has even picked one.
 */
export async function listProjects(env: Env, userId: string) {
  const { data, error } = await db(env)
    .from('projects')
    .select('id, name, slug, x_username, x_premium, caption_preset, image_theme, logo_asset_id, created_at, posts(count)')
    .eq('user_id', userId)
    .order('created_at')
  if (error) fail(error)
  return (data ?? []).map((p) => {
    const { posts, ...rest } = p as Record<string, unknown> & {
      posts?: Array<{ count: number }>
    }
    return { ...rest, post_count: posts?.[0]?.count ?? 0 }
  })
}

export const LOGO_KINDS = ['logo_full', 'logo_icon', 'logo_transparent_name', 'logo'] as const

export async function getProject(env: Env, userId: string, id: string, origin?: string) {
  const client = db(env)
  const { data: project, error } = await client
    .from('projects')
    .select('*')
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) fail(error)
  if (!project) throw new AgentError(404, { error: 'project not found' })

  // Account-wide instructions (Settings → Global instructions). Guarded:
  // until the migration lands the column may not exist — treat as none.
  let globalInstructions: string | null = null
  const { data: profile } = await client
    .from('profiles')
    .select('global_instructions')
    .eq('id', userId)
    .maybeSingle()
  if (profile && typeof (profile as { global_instructions?: unknown }).global_instructions === 'string') {
    globalInstructions = ((profile as { global_instructions: string }).global_instructions ?? '').trim() || null
  }

  const { data: knowledge, error: kErr } = await client
    .from('knowledge')
    .select('*')
    .eq('project_id', id)
    .eq('user_id', userId)
    .order('created_at')
  if (kErr) fail(kErr)

  // Brand logos ONLY — never the whole asset library. The image-generation
  // default is `transparent_name` (transparent PNG with the project name);
  // the project's custom_instructions may name a different variant.
  const { data: logoRows } = await client
    .from('assets')
    .select('id, project_id, filename, mime_type, size_bytes, width, height, alt_text, kind, source_prompt_id, r2_key, created_at')
    .eq('project_id', id)
    .eq('user_id', userId)
    .in('kind', [...LOGO_KINDS])
    .order('created_at', { ascending: false })
  const logos: AssetSummary[] = await Promise.all(
    ((logoRows ?? []) as Array<Omit<AssetSummary, 'url'> & { r2_key: string }>).map(
      async ({ r2_key, ...rest }) => ({
        ...rest,
        url: origin ? await signedUrl(env, r2_key, origin) : null,
      }),
    ),
  )
  const byKind = (kind: string) => logos.find((a) => a.kind === kind) ?? null
  const primary =
    logos.find((a) => a.id === (project as { logo_asset_id?: string }).logo_asset_id) ?? null

  return {
    ...project,
    knowledge: knowledge ?? [],
    // Applies to EVERY project of this user; the project's own
    // custom_instructions add project-specific rules on top.
    global_instructions: globalInstructions,
    caption_style: {
      preset: captionPresetOf((project as { caption_preset?: unknown }).caption_preset),
      ...CAPTION_PRESET_GUIDE[captionPresetOf((project as { caption_preset?: unknown }).caption_preset)],
    },
    image_style: {
      theme: (project as { image_theme?: string | null }).image_theme ?? null,
      colors: (project as { image_theme_colors?: string[] }).image_theme_colors ?? [],
      guidance:
        'Before generating any image, check this project image theme and colors and match them. If theme is empty, check the project current X posts first and save the theme on the project.',
    },
    // One limit for everyone: 25,000 weighted chars (no Premium split).
    char_limit: 25000,
    brand_logo: {
      transparent_name: byKind('logo_transparent_name'),
      full: byKind('logo_full') ?? primary,
      icon: byKind('logo_icon'),
      primary,
    },
  }
}

export type ProjectWrite = {
  name?: string
  description?: string
  brand_voice?: unknown
  x_username?: string
  website_url?: string
  content_pillars?: string[]
  sample_posts?: string[]
  custom_instructions?: string
  official_links?: unknown
  caption_preset?: string
  image_theme?: string
  image_theme_colors?: unknown
  logo_asset_id?: string | null
}

function projectProfileFields(input: ProjectWrite): Record<string, unknown> {
  const fields: Record<string, unknown> = {}
  if (input.x_username !== undefined) fields.x_username = input.x_username.trim().replace(/^@/, '') || null
  if (input.website_url !== undefined) fields.website_url = input.website_url.trim() || null
  if (input.content_pillars !== undefined) fields.content_pillars = input.content_pillars.map((c) => c.trim()).filter(Boolean)
  if (input.sample_posts !== undefined) fields.sample_posts = input.sample_posts.map((c) => c.trim()).filter(Boolean)
  if (input.custom_instructions !== undefined) fields.custom_instructions = input.custom_instructions.trim() || null
  if (input.official_links !== undefined) fields.official_links = input.official_links ?? []
  if (input.caption_preset !== undefined) fields.caption_preset = captionPresetOf(input.caption_preset)
  if (input.image_theme !== undefined) fields.image_theme = input.image_theme.trim().slice(0, 500) || null
  if (input.image_theme_colors !== undefined) fields.image_theme_colors = cleanColorCodes(input.image_theme_colors)
  return fields
}

export async function createProject(
  env: Env,
  userId: string,
  input: ProjectWrite,
) {
  const name = (input.name ?? '').trim()
  if (!name) throw new AgentError(400, { error: 'name is required' })

  const base = slugify(name)
  const insert = (slug: string) =>
    db(env)
      .from('projects')
      .insert({
        user_id: userId,
        name,
        slug,
        description: input.description?.trim() || null,
        brand_voice: input.brand_voice ?? {},
        ...projectProfileFields(input),
      })
      .select()
      .single()

  let { data, error } = await insert(base)
  if (error && error.code === '23505') {
    ;({ data, error } = await insert(`${base}-${Date.now().toString(36).slice(-4)}`))
  }
  if (error) fail(error)
  return data
}

export async function updateProject(
  env: Env,
  userId: string,
  id: string,
  patch: ProjectWrite,
) {
  const updates: Record<string, unknown> = {}
  if (patch.name !== undefined) updates.name = patch.name.trim()
  if (patch.description !== undefined) updates.description = patch.description.trim() || null
  if (patch.brand_voice !== undefined) updates.brand_voice = patch.brand_voice
  if (patch.logo_asset_id !== undefined) {
    if (patch.logo_asset_id) {
      const { data: asset, error: assetError } = await db(env)
        .from('assets')
        .select('id')
        .eq('id', patch.logo_asset_id)
        .eq('user_id', userId)
        .eq('project_id', id)
        .maybeSingle()
      if (assetError) fail(assetError)
      if (!asset) throw new AgentError(400, { error: 'logo asset not found for project' })
    }
    updates.logo_asset_id = patch.logo_asset_id || null
  }
  Object.assign(updates, projectProfileFields(patch))

  const { data, error } = await db(env)
    .from('projects')
    .update(updates)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .maybeSingle()
  if (error) fail(error)
  if (!data) throw new AgentError(404, { error: 'project not found' })
  return data
}

// ─────────────────────────────── posts ───────────────────────────────

export type PostType = 'post' | 'thread' | 'article' | 'artwork' | 'quote'

const POST_TYPES: PostType[] = ['post', 'thread', 'article', 'artwork', 'quote']

export type PostWrite = {
  projectId?: string
  title?: string
  category?: 'promotional' | 'educational' | 'announcement' | 'other'
  type?: PostType
  status?: 'idea' | 'draft'
  tweets: string[]
  tagNames?: string[]
  /** Type-specific extras — quote: { source, comment }. */
  meta?: Record<string, unknown>
  /** Images to attach: [{ asset_id, tweet_position }] (tweet_position defaults to 1). */
  media?: Array<{ asset_id: string; tweet_position?: number; prompt_id?: string }>
  allowSimilar?: boolean
}

function assertPostType(type: unknown): PostType {
  if (type === undefined) return 'post'
  if (typeof type !== 'string' || !POST_TYPES.includes(type as PostType)) {
    throw new AgentError(400, {
      error: 'invalid_type',
      message: `type must be one of: ${POST_TYPES.join(', ')}`,
    })
  }
  return type as PostType
}

/** Extra text that must count toward the no-repeat check (quote source + take). */
function metaText(meta?: Record<string, unknown>): string {
  if (!meta) return ''
  return [String(meta.source ?? ''), String(meta.comment ?? '')].filter(Boolean).join('\n')
}

function assertDraftsOnly(status?: string): 'idea' | 'draft' {
  if (status === undefined) return 'draft'
  if (status !== 'idea' && status !== 'draft') {
    throw new AgentError(403, {
      error: 'agents_drafts_only',
      message: 'Agents can only create/update drafts (status: idea | draft). A human approves/publishes in the web app.',
    })
  }
  return status
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Validates the caller's media list and shapes it for p_media.
 * `position` is the order of the image *within* its tweet (1-based).
 */
function assertMedia(
  media: unknown,
): Array<{ tweet_position: number; asset_id: string; position: number; prompt_id?: string }> {
  if (media === undefined || media === null) return []
  if (!Array.isArray(media)) {
    throw new AgentError(400, { error: 'media must be an array of { asset_id, tweet_position }' })
  }
  const seen = new Map<number, number>()
  return media.map((raw) => {
    const m = (raw ?? {}) as Record<string, unknown>
    const assetId = String(m.asset_id ?? '')
    if (!UUID_RE.test(assetId)) {
      throw new AgentError(400, { error: 'media[].asset_id must be a uuid' })
    }
    const pos = m.tweet_position === undefined || m.tweet_position === null ? 1 : Number(m.tweet_position)
    if (!Number.isInteger(pos) || pos < 1) {
      throw new AgentError(400, { error: 'media[].tweet_position must be an integer >= 1' })
    }
    const promptId = m.prompt_id === undefined || m.prompt_id === null ? undefined : String(m.prompt_id)
    if (promptId !== undefined && !UUID_RE.test(promptId)) {
      throw new AgentError(400, { error: 'media[].prompt_id must be a uuid' })
    }
    const n = (seen.get(pos) ?? 0) + 1
    seen.set(pos, n)
    return { tweet_position: pos, asset_id: assetId, position: n, prompt_id: promptId }
  })
}

/** Every referenced asset must exist and belong to this user. */
async function assertOwnedAssets(env: Env, userId: string, media: Array<{ asset_id: string }>) {
  if (media.length === 0) return
  const ids = [...new Set(media.map((m) => m.asset_id))]
  const { data, error } = await db(env).from('assets').select('id').eq('user_id', userId).in('id', ids)
  if (error) fail(error)
  const owned = new Set((data ?? []).map((r: { id: string }) => r.id))
  const missing = ids.filter((id) => !owned.has(id))
  if (missing.length > 0) {
    throw new AgentError(400, { error: 'unknown asset_id', message: `not your assets: ${missing.join(', ')}` })
  }
}

/** Record prompt provenance on assets when media carries prompt_id. */
async function applyPromptProvenance(
  env: Env,
  userId: string,
  media: Array<{ asset_id: string; prompt_id?: string }>,
) {
  for (const m of media) {
    if (!m.prompt_id) continue
    const { data: prompt } = await db(env)
      .from('image_prompts')
      .select('id')
      .eq('id', m.prompt_id)
      .eq('user_id', userId)
      .maybeSingle()
    if (!prompt) throw new AgentError(400, { error: 'unknown prompt_id', message: `not your prompt: ${m.prompt_id}` })
    const { error } = await db(env)
      .from('assets')
      .update({ source_prompt_id: m.prompt_id })
      .eq('id', m.asset_id)
      .eq('user_id', userId)
    if (error) fail(error)
  }
}

/** Caption preset lint: guidance result, never a hard block. */
export function captionLint(presetValue: unknown, tweets: string[]) {
  const preset: CaptionPreset = captionPresetOf(presetValue)
  const guide = CAPTION_PRESET_GUIDE[preset]
  const lengths = tweets.map((t) => weightedLength(t))
  return {
    preset,
    target_min: guide.min,
    target_max: guide.max,
    lengths,
    in_range: lengths.every((n) => n === 0 || (n >= guide.min && n <= guide.max)),
    guidance: guide.guidance,
  }
}

/**
 * X character lint (server-side): 25,000 weighted chars per post/tweet
 * for every account and type (the old free/Premium split is gone).
 */
export function assertCharLimit(type: PostType, tweets: string[]): void {
  void type
  const limit = 25000
  const over = tweets.map((t) => weightedLength(t)).filter((n) => n > limit)
  if (over.length > 0) {
    throw new AgentError(400, {
      error: 'too_long',
      message: `Post exceeds the ${limit}-character limit; shorten it.`,
      limit,
      lengths: tweets.map((t) => weightedLength(t)),
    })
  }
}

function assertTweets(tweets: unknown): string[] {
  if (!Array.isArray(tweets) || tweets.length === 0) {
    throw new AgentError(400, { error: 'tweets must be a non-empty array of strings' })
  }
  return tweets.map((t) => String(t).trim()).filter(Boolean)
}

/**
 * Artworks are library items, not tweets: the caption is optional.
 * Normalizes artwork input to exactly one block — the caption, or a
 * single empty string when there is no caption (the empty row anchors
 * the artwork's media). Other types go through assertTweets untouched.
 */
function artworkTweets(tweets: unknown): string[] {
  if (tweets === undefined || tweets === null) return ['']
  if (!Array.isArray(tweets)) {
    throw new AgentError(400, { error: 'tweets must be an array of strings' })
  }
  const cleaned = tweets.map((t) => String(t).trim()).filter(Boolean)
  return [cleaned[0] ?? '']
}

/** Runs the no-repeat check; throws 409 unless allowSimilar. */
async function assertNoRepeat(
  env: Env,
  userId: string,
  tweets: string[],
  opts: { excludePostId?: string; projectId?: string; allowSimilar?: boolean; extraText?: string },
): Promise<{ contentText: string; contentHash: string }> {
  const base = threadToContentText(tweets)
  const contentText = opts.extraText?.trim() ? `${base}\n\n${opts.extraText.trim()}` : base
  const contentHash = await sha256Hex(contentText)
  // No text at all (a captionless artwork) — nothing to repeat.
  if (!contentText.trim()) return { contentText, contentHash }
  const client = db(env)

  const { data: dup, error: dupErr } = await client.rpc('find_duplicate_post', {
    p_content_hash: contentHash,
    p_user_id: userId,
    p_exclude_post_id: opts.excludePostId ?? null,
  })
  if (dupErr) fail(dupErr)

  const { data: similar, error: simErr } = await client.rpc('find_similar_posts', {
    p_content_text: contentText,
    p_exclude_post_id: opts.excludePostId ?? null,
    p_project_id: opts.projectId ?? null,
    p_threshold: SIMILARITY_SHOW,
    p_user_id: userId,
  })
  if (simErr) fail(simErr)

  const dupId = (dup as string | null) ?? null
  const simList = (similar ?? []) as Array<{
    id: string
    title: string
    project_id: string
    similarity: number
  }>
  const blocking = simList.filter((s) => s.similarity >= SIMILARITY_BLOCK)

  if (!opts.allowSimilar && (dupId || blocking.length > 0)) {
    throw new AgentError(409, {
      error: dupId ? 'duplicate' : 'similar',
      duplicate_of: dupId,
      similar: simList,
      message:
        'No-repeat guard: this content matches an existing post. Retry with "allow_similar": true only if an intentional variant.',
    })
  }

  return { contentText, contentHash }
}

async function assertDailyCap(env: Env, userId: string): Promise<void> {
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  const { count, error } = await db(env)
    .from('posts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .in('created_via', ['api', 'mcp'])
    .gte('created_at', today.toISOString())
  if (error) fail(error)
  if ((count ?? 0) >= DAILY_POST_CAP) {
    throw new AgentError(429, {
      error: 'daily_post_cap',
      message: `Agent post limit reached (${DAILY_POST_CAP}/day per user).`,
    })
  }
}

export async function listPosts(
  env: Env,
  userId: string,
  filters: { projectId?: string; status?: string; type?: string },
) {
  let q = db(env)
    .from('posts')
    .select('id, project_id, post_type, category, status, title, created_via, content_text, meta, created_at, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(100)
  if (filters.projectId) q = q.eq('project_id', filters.projectId)
  if (filters.status) q = q.eq('status', filters.status)
  if (filters.type) q = q.eq('post_type', filters.type)
  const { data, error } = await q
  if (error) fail(error)
  return data
}

export async function getPost(env: Env, userId: string, id: string) {
  const client = db(env)
  const { data: post, error } = await client
    .from('posts')
    .select('*')
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) fail(error)
  if (!post) throw new AgentError(404, { error: 'post not found' })

  const { data: tweets, error: tErr } = await client
    .from('post_tweets')
    .select('id, position, content')
    .eq('post_id', id)
    .order('position')
  if (tErr) fail(tErr)

  const tweetIds = (tweets ?? []).map((t: { id: string }) => t.id)
  let media: unknown[] = []
  if (tweetIds.length > 0) {
    const { data: mediaRows, error: mErr } = await client
      .from('post_media')
      .select('post_tweet_id, position, assets(id, r2_key, filename, mime_type, source_prompt_id)')
      .in('post_tweet_id', tweetIds)
      .order('position')
    if (mErr) fail(mErr)
    media = (mediaRows ?? []).map((r: Record<string, unknown>) => ({
      tweet_position: (tweets ?? []).findIndex((t: { id: string }) => t.id === r.post_tweet_id) + 1,
      position: r.position,
      asset: r.assets,
    }))
  }

  return { ...post, tweets: (tweets ?? []).map((t: { content: string }) => t.content), media }
}

export async function createDraft(
  env: Env,
  auth: AgentAuth,
  via: CreatedVia,
  input: PostWrite,
) {
  const status = assertDraftsOnly(input.status)
  const type = assertPostType(input.type)
  const tweets = type === 'artwork' ? artworkTweets(input.tweets) : assertTweets(input.tweets)
  if (!input.projectId) throw new AgentError(400, { error: 'project_id is required' })

  const media = assertMedia(input.media)
  await assertOwnedAssets(env, auth.userId, media)

  const client = db(env)
  const { data: project } = await client
    .from('projects')
    .select('id, brand_voice, x_premium, caption_preset')
    .eq('id', input.projectId)
    .eq('user_id', auth.userId)
    .maybeSingle()
  if (!project) throw new AgentError(404, { error: 'project not found' })

  assertCharLimit(type, tweets)
  assertBlacklist(project.brand_voice, [input.title ?? '', ...tweets, metaText(input.meta)].join('\n'))
  await assertDailyCap(env, auth.userId)
  const { contentText, contentHash } = await assertNoRepeat(env, auth.userId, tweets, {
    projectId: input.projectId,
    allowSimilar: input.allowSimilar,
    extraText: metaText(input.meta),
  })

  const { data: postId, error } = await client.rpc('save_post_with_tweets', {
    p_post_id: null,
    p_project_id: input.projectId,
    p_category: input.category ?? 'other',
    p_status: status,
    p_title: input.title ?? '',
    p_content_text: contentText,
    p_content_hash: contentHash,
    p_tweets: tweets,
    p_tag_names: input.tagNames ?? [],
    p_media: media,
    p_created_via: via,
    p_post_type: type,
    p_meta: input.meta ?? {},
    p_user_id: auth.userId,
  })
  if (error) fail(error)

  await applyPromptProvenance(env, auth.userId, media)
  await logActivity(env, auth, surfaceOf(via), 'post.create', { table: 'posts', id: postId as string }, { via, title: input.title ?? '' })
  const post = await getPost(env, auth.userId, postId as string)
  return { ...post, caption_lint: captionLint((project as { caption_preset?: unknown }).caption_preset, tweets) }
}

async function existingTagNames(env: Env, postId: string): Promise<string[]> {
  const { data, error } = await db(env)
    .from('post_tags')
    .select('tags(name)')
    .eq('post_id', postId)
  if (error) fail(error)
  return ((data ?? []) as unknown as Array<{ tags: { name: string } | null }>)
    .map((r) => r.tags?.name)
    .filter((n): n is string => !!n)
}

export async function updateDraft(
  env: Env,
  auth: AgentAuth,
  via: CreatedVia,
  id: string,
  patch: Partial<PostWrite>,
) {
  const existing = await getPost(env, auth.userId, id)
  // Agents edit drafts only: never demote an approved/published post by
  // omitting status, and keep idea posts as ideas.
  if (existing.status !== 'idea' && existing.status !== 'draft') {
    throw new AgentError(403, {
      error: 'agents_drafts_only',
      message: `Agents cannot edit a post with status ${existing.status}. A human edits it in the web app.`,
    })
  }
  const status = patch.status === undefined ? existing.status : assertDraftsOnly(patch.status)
  // a patch that omits `type` must keep the post's current type — otherwise
  // append_to_thread (which only sends tweets) silently turned every
  // article/artwork/quote into a plain post.
  const type = assertPostType(patch.type ?? (existing as { post_type?: string }).post_type ?? 'post')
  const tweets = patch.tweets !== undefined
    ? type === 'artwork'
      ? artworkTweets(patch.tweets)
      : assertTweets(patch.tweets)
    : (existing.tweets as string[])
  const meta = patch.meta ?? ((existing.meta ?? {}) as Record<string, unknown>)
  // A patch that omits `media` must keep the post's existing attachments — otherwise
  // every text-only PATCH (caption edit, type fix) silently detached the video/image.
  const media =
    patch.media === undefined
      ? ((existing.media ?? []) as Array<{
          tweet_position: number
          position: number
          asset: { id: string } | null
        }>)
          .filter((m) => m.asset?.id)
          .map((m) => ({
            asset_id: String(m.asset?.id),
            tweet_position: m.tweet_position,
            position: m.position,
          }))
      : assertMedia(patch.media)
  await assertOwnedAssets(env, auth.userId, media)

  const { data: projectRow } = await db(env)
    .from('projects')
    .select('brand_voice, x_premium, caption_preset')
    .eq('id', existing.project_id)
    .maybeSingle()
  assertCharLimit(type, tweets)
  assertBlacklist(projectRow?.brand_voice, [patch.title ?? existing.title, ...tweets, metaText(meta)].join('\n'))

  const { contentText, contentHash } = await assertNoRepeat(env, auth.userId, tweets, {
    excludePostId: id,
    projectId: patch.projectId ?? existing.project_id,
    allowSimilar: patch.allowSimilar,
    extraText: metaText(meta),
  })

  const { error } = await db(env).rpc('save_post_with_tweets', {
    p_post_id: id,
    p_project_id: existing.project_id,
    p_category: patch.category ?? existing.category,
    p_status: status,
    p_title: patch.title ?? existing.title,
    p_content_text: contentText,
    p_content_hash: contentHash,
    p_tweets: tweets,
    p_tag_names: patch.tagNames ?? (await existingTagNames(env, id)),
    p_media: media,
    p_created_via: via,
    p_post_type: type,
    p_meta: meta,
    p_user_id: auth.userId,
  })
  if (error) fail(error)

  await applyPromptProvenance(env, auth.userId, media)
  await logActivity(env, auth, surfaceOf(via), 'post.update', { table: 'posts', id }, { via })
  const post = await getPost(env, auth.userId, id)
  return { ...post, caption_lint: captionLint((projectRow as { caption_preset?: unknown } | null)?.caption_preset, tweets) }
}

export async function appendThread(
  env: Env,
  auth: AgentAuth,
  via: CreatedVia,
  id: string,
  newTweets: string[],
  opts: { allowSimilar?: boolean } = {},
) {
  const existing = await getPost(env, auth.userId, id)
  const add = assertTweets(newTweets)
  return updateDraft(env, auth, via, id, {
    tweets: [...(existing.tweets as string[]), ...add],
    allowSimilar: opts.allowSimilar,
  })
}

// ────────────────────────────── knowledge ──────────────────────────────

export async function addKnowledge(
  env: Env,
  auth: AgentAuth,
  input: {
    projectId?: string
    kind?: 'knowledge' | 'source'
    title?: string
    content?: string
    url?: string
    notes?: string
  },
) {
  if (!input.projectId) throw new AgentError(400, { error: 'project_id is required' })
  const title = (input.title ?? '').trim()
  if (!title) throw new AgentError(400, { error: 'title is required' })

  const { data, error } = await db(env)
    .from('knowledge')
    .insert({
      user_id: auth.userId,
      project_id: input.projectId,
      kind: input.kind ?? (input.url ? 'source' : 'knowledge'),
      title,
      content: input.content ?? null,
      url: input.url ?? null,
      notes: input.notes ?? null,
    })
    .select()
    .single()
  if (error) fail(error)

  await logActivity(env, auth, 'rest', 'knowledge.create', { table: 'knowledge', id: data.id }, { title })
  return data
}

// ─────────────────────────────── helpers ───────────────────────────────

export async function findSimilar(
  env: Env,
  userId: string,
  text: string,
  opts: { projectId?: string } = {},
) {
  const client = db(env)
  const { data, error } = await client.rpc('find_similar_posts', {
    p_content_text: threadToContentText([text]),
    p_exclude_post_id: null,
    p_project_id: opts.projectId ?? null,
    p_threshold: SIMILARITY_SHOW,
    p_user_id: userId,
  })
  if (error) fail(error)
  return { similar: (data ?? []) as Array<{ id: string; title: string; project_id: string; similarity: number }> }
}

// ────────────────────────────── assets ──────────────────────────────

/**
 * Short-lived signed URL for an R2 key. Absolute, because the caller is
 * often an external agent with no page origin to resolve a relative path
 * against. Falls back to null if media signing isn't configured.
 */
async function signedUrl(env: Env, key: string, origin: string): Promise<string | null> {
  try {
    const exp = Math.floor(Date.now() / 1000) + 900 // 15 min
    const sig = await signAsset(key, exp, env)
    return `${origin}/api/media/${key}?exp=${exp}&sig=${sig}`
  } catch {
    return null
  }
}

export type AssetSummary = {
  id: string
  project_id: string
  filename: string
  mime_type: string
  size_bytes: number
  width: number | null
  height: number | null
  alt_text: string | null
  kind: string
  source_prompt_id: string | null
  created_at: string
  url: string | null
}

/**
 * Lists the user's media, optionally for one project.
 * Each asset comes back with a signed URL so the caller can actually
 * fetch and look at the image — an opaque UUID is useless for choosing art.
 */
export async function listAssets(
  env: Env,
  userId: string,
  filters: { projectId?: string; kind?: string; origin: string },
): Promise<AssetSummary[]> {
  let q = db(env)
    .from('assets')
    .select('id, project_id, filename, mime_type, size_bytes, width, height, alt_text, kind, source_prompt_id, r2_key, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (filters.projectId) q = q.eq('project_id', filters.projectId)
  if (filters.kind) q = q.eq('kind', filters.kind)
  const { data, error } = await q
  if (error) fail(error)
  const rows = (data ?? []) as Array<Omit<AssetSummary, 'url'> & { r2_key: string }>
  return Promise.all(
    rows.map(async ({ r2_key, ...rest }) => ({ ...rest, url: await signedUrl(env, r2_key, filters.origin) })),
  )
}

// ────────────────────────── image prompts ──────────────────────────

export type ImagePromptRow = {
  id: string
  name: string
  prompt: string
  notes: string
  reference_asset_ids: string[]
  /** Projects this prompt is for; empty = global (any project). */
  project_ids: string[]
  /** When false (default) the reference images are a COVER — they show
   *  how the output looks and must NOT be used as generation references. */
  use_reference_images: boolean
  /** Optional hex palette (e.g. #FF1E2D) the image should use. */
  color_codes: string[]
  created_at: string
  updated_at: string
}

export type ImagePromptWithRefs = ImagePromptRow & {
  /** Cover images — how the output looks. Preview only. Always present. */
  cover_assets: AssetSummary[]
  /** Generation references — ONLY populated when use_reference_images
   *  is true. Agents must not feed cover_assets to an image model. */
  reference_assets: AssetSummary[]
}

const HEX_RE = /^#?[0-9a-fA-F]{6}$/

/** Normalize a color list: '#rrggbb' uppercase, deduped, max 12. */
export function cleanColorCodes(input: unknown): string[] {
  if (input == null) return []
  if (!Array.isArray(input)) throw new AgentError(400, { error: 'color_codes must be an array of hex colors' })
  const out: string[] = []
  for (const raw of input) {
    const c = String(raw).trim()
    if (!HEX_RE.test(c)) throw new AgentError(400, { error: 'invalid color code', message: `'${c}' is not a hex color like #FF1E2D` })
    const norm = `#${c.replace('#', '').toUpperCase()}`
    if (!out.includes(norm)) out.push(norm)
    if (out.length > 12) throw new AgentError(400, { error: 'too many color codes', message: 'max 12' })
  }
  return out
}

/**
 * Saved image prompts. Cover images are resolved for preview; they are
 * only exposed as generation references when the owner turned that on
 * for the prompt (use_reference_images) — otherwise reference_assets
 * stays empty on purpose.
 */
export async function listImagePrompts(
  env: Env,
  userId: string,
  origin: string,
  opts: { projectId?: string } = {},
): Promise<ImagePromptWithRefs[]> {
  const { data, error } = await db(env)
    .from('image_prompts')
    .select('id, name, prompt, notes, reference_asset_ids, project_ids, use_reference_images, color_codes, created_at, updated_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  // PGRST205 = table not in the schema cache yet (migration not applied).
  // Answer with an empty library rather than failing the agent's whole turn.
  if (error) {
    if (error.code === 'PGRST205' || /does not exist|schema cache/i.test(error.message)) return []
    fail(error)
  }
  let prompts = (data ?? []) as ImagePromptRow[]

  // Project filter: prompts tagged for this project first, then globals
  // (project_ids = []). Prompts tagged for OTHER projects are excluded —
  // visual style is project-specific unless the user says otherwise.
  if (opts.projectId) {
    const pid = opts.projectId
    prompts = prompts
      .filter((p) => (p.project_ids ?? []).length === 0 || (p.project_ids ?? []).includes(pid))
      .sort((a, b) => {
        const at = (a.project_ids ?? []).includes(pid) ? 0 : 1
        const bt = (b.project_ids ?? []).includes(pid) ? 0 : 1
        return at - bt
      })
  }

  // one pass over the union of referenced ids keeps this to two queries
  const wanted = [...new Set(prompts.flatMap((p) => p.reference_asset_ids ?? []))]
  let byId = new Map<string, AssetSummary>()
  if (wanted.length > 0) {
    const { data: assets, error: aErr } = await db(env)
      .from('assets')
      .select('id, project_id, filename, mime_type, size_bytes, width, height, alt_text, kind, source_prompt_id, r2_key, created_at')
      .eq('user_id', userId)
      .in('id', wanted)
    if (aErr) fail(aErr)
    const rows = (assets ?? []) as Array<Omit<AssetSummary, 'url'> & { r2_key: string }>
    byId = new Map(
      await Promise.all(
        rows.map(async (row) => {
          const { r2_key, ...rest } = row
          return [row.id, { ...rest, url: await signedUrl(env, r2_key, origin) }] as const
        }),
      ),
    )
  }

  const { data: generated } = await db(env)
    .from('assets')
    .select('id, source_prompt_id')
    .eq('user_id', userId)
    .in('source_prompt_id', prompts.map((p) => p.id))
  const generatedByPrompt = new Map<string, string[]>()
  for (const row of (generated ?? []) as Array<{ id: string; source_prompt_id: string }>) {
    generatedByPrompt.set(row.source_prompt_id, [...(generatedByPrompt.get(row.source_prompt_id) ?? []), row.id])
  }

  return prompts.map((p) => {
    // keep the stored order, and drop anything deleted since
    const covers = (p.reference_asset_ids ?? [])
      .map((id) => byId.get(id))
      .filter((a): a is AssetSummary => !!a)
    return {
      ...p,
      use_reference_images: p.use_reference_images ?? false,
      color_codes: p.color_codes ?? [],
      cover_assets: covers,
      // The gate: covers become generation references ONLY when the
      // owner enabled it for this prompt.
      reference_assets: p.use_reference_images ? covers : [],
      generated_asset_ids: generatedByPrompt.get(p.id) ?? [],
    }
  })
}

// ──────────────────── image prompt writes ────────────────────

const MAX_PROMPT_CHARS = 4000
const MAX_NOTES_CHARS = 1000

/** Every referenced asset must exist and belong to this user. */
async function assertOwnedAssetIds(env: Env, userId: string, ids: string[]) {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return
  const { data, error } = await db(env).from('assets').select('id').eq('user_id', userId).in('id', unique)
  if (error) fail(error)
  const owned = new Set((data ?? []).map((r: { id: string }) => r.id))
  const missing = unique.filter((id) => !owned.has(id))
  if (missing.length > 0) {
    throw new AgentError(400, { error: 'unknown asset_id', message: `not your assets: ${missing.join(', ')}` })
  }
}

/** Every tagged project must exist and belong to this user. */
async function assertOwnedProjectIds(env: Env, userId: string, ids: string[]) {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return
  const { data, error } = await db(env).from('projects').select('id').eq('user_id', userId).in('id', unique)
  if (error) fail(error)
  const owned = new Set((data ?? []).map((r: { id: string }) => r.id))
  const missing = unique.filter((id) => !owned.has(id))
  if (missing.length > 0) {
    throw new AgentError(400, { error: 'unknown project_id', message: `not your projects: ${missing.join(', ')}` })
  }
}

function cleanPromptInput(input: {
  name?: unknown
  prompt?: unknown
  notes?: unknown
  referenceAssetIds?: unknown
  projectIds?: unknown
  useReferenceImages?: unknown
  colorCodes?: unknown
}): {
  name: string
  prompt: string
  notes: string
  reference_asset_ids: string[]
  project_ids: string[]
  use_reference_images: boolean
  color_codes: string[]
} {
  const name = String(input.name ?? '').trim()
  const prompt = String(input.prompt ?? '').trim()
  const notes = String(input.notes ?? '').trim()
  if (!name) throw new AgentError(400, { error: 'name is required' })
  if (!prompt) throw new AgentError(400, { error: 'prompt is required' })
  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new AgentError(400, { error: 'prompt too long', message: `max ${MAX_PROMPT_CHARS} characters` })
  }
  if (notes.length > MAX_NOTES_CHARS) {
    throw new AgentError(400, { error: 'notes too long', message: `max ${MAX_NOTES_CHARS} characters` })
  }
  const refs = Array.isArray(input.referenceAssetIds) ? input.referenceAssetIds.map(String) : []
  if (refs.some((r) => !r)) throw new AgentError(400, { error: 'reference_asset_ids must be non-empty strings' })
  const projectIds = Array.isArray(input.projectIds) ? [...new Set(input.projectIds.map(String))] : []
  if (projectIds.some((r) => !UUID_RE.test(r))) {
    throw new AgentError(400, { error: 'project_ids must be project uuids' })
  }
  return {
    name,
    prompt,
    notes,
    reference_asset_ids: refs,
    project_ids: projectIds,
    use_reference_images: input.useReferenceImages === true,
    color_codes: cleanColorCodes(input.colorCodes),
  }
}

export async function createImagePrompt(
  env: Env,
  auth: AgentAuth,
  via: CreatedVia,
  input: { name?: unknown; prompt?: unknown; notes?: unknown; referenceAssetIds?: unknown; projectIds?: unknown; useReferenceImages?: unknown; colorCodes?: unknown },
) {
  const row = cleanPromptInput(input)
  await assertOwnedAssetIds(env, auth.userId, row.reference_asset_ids)
  await assertOwnedProjectIds(env, auth.userId, row.project_ids)
  const { data, error } = await db(env)
    .from('image_prompts')
    .insert({ user_id: auth.userId, ...row })
    .select()
    .single()
  if (error) fail(error)
  const created = data as ImagePromptRow
  await logActivity(env, auth, surfaceOf(via), 'image_prompt.create', { table: 'image_prompts', id: created.id }, {
    name: created.name,
    references: row.reference_asset_ids.length,
  })
  return created
}

export async function updateImagePrompt(
  env: Env,
  auth: AgentAuth,
  via: CreatedVia,
  id: string,
  input: { name?: unknown; prompt?: unknown; notes?: unknown; referenceAssetIds?: unknown; projectIds?: unknown; useReferenceImages?: unknown; colorCodes?: unknown },
) {
  const row = cleanPromptInput(input)
  await assertOwnedAssetIds(env, auth.userId, row.reference_asset_ids)
  await assertOwnedProjectIds(env, auth.userId, row.project_ids)
  const { data, error } = await db(env)
    .from('image_prompts')
    .update(row)
    .eq('id', id)
    .eq('user_id', auth.userId)
    .select()
    .single()
  // PGRST116 = no row matched the update
  if (error) {
    if (error.code === 'PGRST116') throw new AgentError(404, { error: 'image prompt not found' })
    fail(error)
  }
  const updated = data as ImagePromptRow
  await logActivity(env, auth, surfaceOf(via), 'image_prompt.update', { table: 'image_prompts', id: updated.id }, {
    name: updated.name,
    references: row.reference_asset_ids.length,
  })
  return updated
}

export async function deleteImagePrompt(env: Env, auth: AgentAuth, via: CreatedVia, id: string) {
  const { data, error } = await db(env)
    .from('image_prompts')
    .delete()
    .eq('id', id)
    .eq('user_id', auth.userId)
    .select()
    .single()
  if (error) {
    if (error.code === 'PGRST116') throw new AgentError(404, { error: 'image prompt not found' })
    fail(error)
  }
  const removed = data as ImagePromptRow
  await logActivity(env, auth, surfaceOf(via), 'image_prompt.delete', { table: 'image_prompts', id: removed.id }, {
    name: removed.name,
  })
  return removed
}

/** Drop ONE reference/cover asset from a prompt, keeping the rest in order. */
export async function removeImagePromptReference(
  env: Env,
  auth: AgentAuth,
  via: CreatedVia,
  id: string,
  assetId: string,
) {
  const { data: existing, error: readErr } = await db(env)
    .from('image_prompts')
    .select('*')
    .eq('id', id)
    .eq('user_id', auth.userId)
    .maybeSingle()
  if (readErr) fail(readErr)
  if (!existing) throw new AgentError(404, { error: 'image prompt not found' })
  const refs = ((existing as ImagePromptRow).reference_asset_ids ?? []).filter((r) => r !== assetId)
  const { data, error } = await db(env)
    .from('image_prompts')
    .update({ reference_asset_ids: refs })
    .eq('id', id)
    .eq('user_id', auth.userId)
    .select()
    .single()
  if (error) fail(error)
  await logActivity(env, auth, surfaceOf(via), 'image_prompt.reference_remove', { table: 'image_prompts', id }, {
    asset_id: assetId,
    references: refs.length,
  })
  return data as ImagePromptRow
}

// ────────────────────────────── agent jobs ──────────────────────────────
// Bulk-action queue: the owner creates jobs in the web app, a connected
// agent claims and does the work through the normal draft APIs, then
// marks the job complete or failed. PostGen only stores and tracks.

export type AgentJobType = 'expand_caption' | 'regenerate_image' | 'add_prompt' | 'archive_drafts'
export type AgentJobStatus = 'pending' | 'running' | 'done' | 'failed' | 'cancelled'

const JOB_COLUMNS =
  'id, user_id, type, status, project_id, post_ids, payload, result, error, created_at, updated_at, claimed_at, completed_at'

export async function listAgentJobs(
  env: Env,
  userId: string,
  opts: { status?: string; projectId?: string } = {},
) {
  let q = db(env)
    .from('agent_jobs')
    .select(JOB_COLUMNS)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100)
  if (opts.status) q = q.eq('status', opts.status)
  if (opts.projectId) q = q.eq('project_id', opts.projectId)
  const { data, error } = await q
  if (error) fail(error)
  return data ?? []
}

async function transitionAgentJob(
  env: Env,
  auth: AgentAuth,
  via: CreatedVia,
  id: string,
  from: AgentJobStatus[],
  patch: Record<string, unknown>,
  action: string,
) {
  if (!id) throw new AgentError(400, { error: 'job id required' })
  const { data, error } = await db(env)
    .from('agent_jobs')
    .update(patch)
    .eq('id', id)
    .eq('user_id', auth.userId)
    .in('status', from)
    .select(JOB_COLUMNS)
    .maybeSingle()
  if (error) fail(error)
  if (!data) {
    // Distinguish missing/not-owned from wrong state, without leaking others' jobs.
    const { data: existing } = await db(env)
      .from('agent_jobs')
      .select('id, status')
      .eq('id', id)
      .eq('user_id', auth.userId)
      .maybeSingle()
    if (!existing) throw new AgentError(404, { error: 'job not found' })
    throw new AgentError(409, {
      error: 'job_state',
      message: `Job is ${(existing as { status: string }).status}, expected ${from.join(' or ')}`,
    })
  }
  await logActivity(env, auth, surfaceOf(via), action, { table: 'agent_jobs', id }, {
    type: (data as { type?: string }).type,
    post_count: ((data as { post_ids?: unknown[] }).post_ids ?? []).length,
  })
  return data
}

export async function claimAgentJob(env: Env, auth: AgentAuth, via: CreatedVia, id: string) {
  return transitionAgentJob(
    env, auth, via, id, ['pending'],
    { status: 'running', claimed_at: new Date().toISOString(), error: null },
    'job.claim',
  )
}

export async function completeAgentJob(
  env: Env, auth: AgentAuth, via: CreatedVia, id: string, result: unknown,
) {
  return transitionAgentJob(
    env, auth, via, id, ['running', 'pending'],
    {
      status: 'done',
      result: result && typeof result === 'object' ? result : { summary: String(result ?? 'done') },
      error: null,
      completed_at: new Date().toISOString(),
    },
    'job.complete',
  )
}

export async function failAgentJob(
  env: Env, auth: AgentAuth, via: CreatedVia, id: string, errorText: unknown,
) {
  return transitionAgentJob(
    env, auth, via, id, ['running', 'pending'],
    {
      status: 'failed',
      error: typeof errorText === 'string' && errorText.trim() ? errorText.trim().slice(0, 2000) : 'agent reported failure',
      completed_at: new Date().toISOString(),
    },
    'job.fail',
  )
}
