import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'
import { uploadAsset } from '../../lib/media'
import type { Asset, BrandVoice, CaptionPreset, OfficialLink, Project } from '../../lib/types'
import { captionPresetOf } from '../../lib/types'
import { useAuth } from '../auth/context'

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

function cleanList(list: string[] | undefined): string[] {
  return (list ?? []).map((s) => s.trim()).filter(Boolean)
}

function cleanLinks(links: OfficialLink[] | undefined): OfficialLink[] {
  return (links ?? [])
    .map((l) => ({ label: l.label.trim(), url: l.url.trim() }))
    .filter((l) => l.label && l.url)
}

function projectRow(input: ProjectInput): Record<string, unknown> {
  return {
    name: input.name.trim(),
    description: input.description.trim() || null,
    brand_voice: input.brandVoice,
    x_username: input.xUsername.trim().replace(/^@/, '') || null,
    website_url: input.websiteUrl.trim() || null,
    content_pillars: cleanList(input.contentPillars),
    sample_posts: cleanList(input.samplePosts),
    custom_instructions: input.customInstructions.trim() || null,
    official_links: cleanLinks(input.officialLinks),
    caption_preset: input.captionPreset,
    image_theme: input.imageTheme.trim() || null,
    image_theme_colors: cleanList(input.imageThemeColors),
  }
}

/**
 * Display order for projects: the user's own order from Settings
 * (`sort_order`, lower first) wins; unordered projects (null — e.g.
 * freshly imported ones) go last, newest first among themselves.
 */
export function orderProjects(list: Project[]): Project[] {
  // One row per id, always: an optimistic insert racing a refetch (or a
  // stale tile beside its replacement) must never render duplicates.
  const byId = new Map<string, Project>()
  for (const p of list) byId.set(p.id, p)
  return [...byId.values()].sort((a, b) => {
    const ao = a.sort_order ?? null
    const bo = b.sort_order ?? null
    if (ao !== null && bo !== null) return ao - bo
    if (ao !== null) return -1
    if (bo !== null) return 1
    return b.created_at.localeCompare(a.created_at)
  })
}

type PostSummaryLike = { project_id: string }

/**
 * Everything that shows project-derived data. Invalidating only
 * ['projects'] left the dashboard draft/artwork counts (post-summaries),
 * prompt project tags and the reference-media library stale for up to
 * the global staleTime after a create/delete.
 */
function invalidateProjectDependents(qc: QueryClient) {
  for (const key of [
    ['projects'],
    ['post-summaries'],
    ['posts'],
    ['assets'],
    ['all-assets-by-project'],
    ['image-prompts'],
    ['agent-jobs'],
  ] as const) {
    void qc.invalidateQueries({ queryKey: [...key] })
  }
}

export function useProjects() {
  const { session } = useAuth()
  return useQuery({
    queryKey: ['projects'],
    // Never fetch before the session is known: anon RLS returns an
    // empty list that then sits in cache as "no projects" (stale
    // dashboard) until staleTime expires.
    enabled: !!supabase && !!session,
    refetchOnMount: 'always',
    queryFn: async (): Promise<Project[]> => {
      const { data, error } = await supabase!
        .from('projects')
        .select('*, logo:assets!projects_logo_asset_id_fkey(r2_key)')
      if (error) throw error
      return orderProjects(data as Project[])
    },
  })
}

/** Persist a new display order (ids in the order they should show). */
export function useReorderProjects() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]): Promise<void> => {
      const results = await Promise.all(
        ids.map((id, i) => supabase!.from('projects').update({ sort_order: i }).eq('id', id)),
      )
      const failed = results.find((r) => r.error)
      if (failed?.error) throw failed.error
    },
    // Instant feedback: rearrange the cached list while the writes run.
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: ['projects'] })
      const prev = qc.getQueryData<Project[]>(['projects'])
      if (prev) {
        const rank = new Map(ids.map((id, i) => [id, i]))
        qc.setQueryData<Project[]>(
          ['projects'],
          orderProjects(prev.map((p) => ({ ...p, sort_order: rank.get(p.id) ?? null }))),
        )
      }
      return { prev }
    },
    onError: (_err, _ids, ctx) => {
      if (ctx?.prev) qc.setQueryData(['projects'], ctx.prev)
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['projects'] }),
  })
}

export function useProject(id: string) {
  const { session } = useAuth()
  const qc = useQueryClient()
  return useQuery({
    queryKey: ['projects', id],
    enabled: !!supabase && !!session && !!id,
    // Seed from the list cache so tapping a tile never flashes
    // "project not found" while the detail fetch runs.
    placeholderData: () =>
      qc.getQueryData<Project[]>(['projects'])?.find((p) => p.id === id),
    queryFn: async (): Promise<Project | null> => {
      const { data, error } = await supabase!
        .from('projects')
        .select('*, logo:assets!projects_logo_asset_id_fkey(r2_key)')
        .eq('id', id)
        .maybeSingle()
      if (error) throw error
      return data as Project | null
    },
  })
}

export type ProjectInput = {
  name: string
  description: string
  brandVoice: BrandVoice
  xUsername: string
  websiteUrl: string
  contentPillars: string[]
  samplePosts: string[]
  customInstructions: string
  officialLinks: OfficialLink[]
  captionPreset: CaptionPreset
  imageTheme: string
  imageThemeColors: string[]
  /** Files picked in the form, uploaded after the project row exists (or after save). */
  newAssets: File[]
  /** Asset kind per file in newAssets (same order); defaults to 'other'. */
  newAssetKinds: string[]
  /** Index into newAssets that becomes the project logo (default: first image). */
  newLogoIndex: number | null
}

export const EMPTY_PROJECT_INPUT: ProjectInput = {
  name: '',
  description: '',
  brandVoice: {},
  xUsername: '',
  websiteUrl: '',
  contentPillars: [],
  samplePosts: [],
  customInstructions: '',
  officialLinks: [],
  captionPreset: 'premium_big',
  imageTheme: '',
  imageThemeColors: [],
  newAssets: [],
  newAssetKinds: [],
  newLogoIndex: null,
}

export function projectInputOf(project: Project): ProjectInput {
  return {
    name: project.name,
    description: project.description ?? '',
    brandVoice: project.brand_voice ?? {},
    xUsername: project.x_username ?? '',
    websiteUrl: project.website_url ?? '',
    contentPillars: project.content_pillars ?? [],
    samplePosts: project.sample_posts ?? [],
    customInstructions: project.custom_instructions ?? '',
    officialLinks: project.official_links ?? [],
    captionPreset: captionPresetOf(project.caption_preset),
    imageTheme: project.image_theme ?? '',
    imageThemeColors: project.image_theme_colors ?? [],
    newAssets: [],
    newAssetKinds: [],
    newLogoIndex: null,
  }
}

async function insertProject(input: ProjectInput, slug: string): Promise<Project> {
  const { data: authData, error: authErr } = await supabase!.auth.getUser()
  const userId = authData.user?.id
  if (authErr || !userId) throw authErr ?? new Error('Not signed in')
  // New projects go last in the user's chosen order. If the sort_order
  // column isn't there yet (migration pending), insert without it.
  let sortOrder: number | undefined
  const { data: rows, error: orderErr } = await supabase!
    .from('projects')
    .select('sort_order')
    .eq('user_id', userId)
  if (!orderErr) {
    const max = ((rows ?? []) as Array<{ sort_order: number | null }>).reduce(
      (m, r) => (typeof r.sort_order === 'number' ? Math.max(m, r.sort_order) : m),
      -1,
    )
    sortOrder = max + 1
  }
  const { data, error } = await supabase!
    .from('projects')
    .insert({ ...projectRow(input), slug, user_id: userId, ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}) })
    .select()
    .single()
  if (error) throw error
  return data as Project
}

export function useCreateProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: ProjectInput): Promise<Project> => {
      const base = slugify(input.name)
      try {
        return await insertProject(input, base)
      } catch (err) {
        // unique (user_id, slug) collision → retry once with a suffix
        const code = (err as { code?: string }).code
        if (code === '23505') {
          return insertProject(input, `${base}-${Date.now().toString(36).slice(-4)}`)
        }
        throw err
      }
    },
    onSuccess: (project) => {
      // Show the new tile immediately; the refetch below only confirms it.
      qc.setQueryData<Project[]>(['projects'], (prev) =>
        prev && !prev.some((p) => p.id === project.id)
          ? orderProjects([...prev, project])
          : prev,
      )
      qc.setQueryData(['projects', project.id], project)
      invalidateProjectDependents(qc)
    },
  })
}

export function useUpdateProject(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: ProjectInput): Promise<Project> => {
      const { data, error } = await supabase!
        .from('projects')
        .update(projectRow(input))
        .eq('id', id)
        .select()
        .single()
      if (error) throw error
      return data as Project
    },
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: ['projects'] })
      const prevList = qc.getQueryData<Project[]>(['projects'])
      const prevDetail = qc.getQueryData<Project | null>(['projects', id])
      const fields = projectRow(input) as Partial<Project>
      qc.setQueryData<Project[]>(['projects'], (prev) =>
        prev?.map((p) => (p.id === id ? { ...p, ...fields } : p)),
      )
      if (prevDetail) qc.setQueryData<Project>(['projects', id], { ...prevDetail, ...fields })
      return { prevList, prevDetail }
    },
    onError: (_err, _input, ctx) => {
      if (ctx?.prevList) qc.setQueryData(['projects'], ctx.prevList)
      if (ctx?.prevDetail !== undefined) qc.setQueryData(['projects', id], ctx.prevDetail)
    },
    onSuccess: (project) => {
      // Keep the joined logo the update response does not carry.
      qc.setQueryData<Project[]>(['projects'], (prev) =>
        prev?.map((p) => (p.id === project.id ? { ...p, ...project, logo: p.logo } : p)),
      )
      qc.setQueryData<Project | null>(['projects', project.id], (prev) =>
        prev ? { ...prev, ...project, logo: prev.logo } : project,
      )
      invalidateProjectDependents(qc)
    },
  })
}

export function useSetProjectLogo(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (logoAssetId: string | null) => setProjectLogo(id, logoAssetId),
    onSuccess: () => invalidateProjectDependents(qc),
  })
}

export async function setProjectLogo(id: string, logoAssetId: string | null): Promise<void> {
  const { error } = await supabase!
    .from('projects')
    .update({ logo_asset_id: logoAssetId })
    .eq('id', id)
  if (error) throw error
}

/**
 * Uploads files picked in the project form (after the project row exists)
 * and marks the chosen one as project logo (default: first image).
 */
export async function applyNewAssets(projectId: string, input: ProjectInput): Promise<void> {
  const files = input.newAssets ?? []
  if (!files.length) return
  const uploaded: Asset[] = []
  for (const [i, file] of files.entries()) {
    const asset = await uploadAsset(file, projectId)
    const kind = input.newAssetKinds?.[i]
    if (kind && kind !== asset.kind) {
      const { error } = await supabase!.from('assets').update({ kind }).eq('id', asset.id)
      if (!error) asset.kind = kind
    }
    uploaded.push(asset)
  }
  const firstImage = uploaded.find((a) => a.mime_type.startsWith('image/'))
  const chosen = input.newLogoIndex != null ? uploaded[input.newLogoIndex] : undefined
  const logo = chosen && chosen.mime_type.startsWith('image/') ? chosen : firstImage
  if (logo) await setProjectLogo(projectId, logo.id)
}

export function useSetAssetKind() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ assetId, kind }: { assetId: string; kind: string }): Promise<void> => {
      const { error } = await supabase!.from('assets').update({ kind: kind.trim() || 'other' }).eq('id', assetId)
      if (error) throw error
    },
    onSuccess: () => invalidateProjectDependents(qc),
  })
}

export function useDeleteProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      // .select() so a delete that matched no row (RLS / already gone)
      // is an error the sheet can show, not a silent "nothing happened".
      const { data, error } = await supabase!
        .from('projects')
        .delete()
        .eq('id', id)
        .select('id')
      if (error) throw error
      if (!data?.length) throw new Error('Project could not be deleted. It may already be gone.')
    },
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ['projects'] })
      const prevList = qc.getQueryData<Project[]>(['projects'])
      const prevSummaries = qc.getQueryData<PostSummaryLike[]>(['post-summaries'])
      qc.setQueryData<Project[]>(['projects'], (prev) => prev?.filter((p) => p.id !== id))
      qc.setQueryData<PostSummaryLike[]>(['post-summaries'], (prev) =>
        prev?.filter((s) => s.project_id !== id),
      )
      return { prevList, prevSummaries }
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prevList) qc.setQueryData(['projects'], ctx.prevList)
      if (ctx?.prevSummaries) qc.setQueryData(['post-summaries'], ctx.prevSummaries)
    },
    onSettled: () => invalidateProjectDependents(qc),
  })
}
