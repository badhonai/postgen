import type { User } from '@supabase/supabase-js'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../features/auth/context'
import { supabase } from '../lib/supabase'
import {
  applyNewAssets,
  useCreateProject,
  useProjects,
  type ProjectInput,
} from '../features/projects/api'
import {
  LibraryGroupTile,
  SmallTile,
  type PostSummary,
} from '../features/projects/BentoTiles'
import { TILE_COLORS } from '../lib/types'
import ProjectForm from '../features/projects/ProjectForm'
import { useImagePrompts } from '../features/prompts/api'
import { applyTheme, getTheme, type ThemeMode } from '../lib/theme'
import TabBar from '../components/TabBar'
import { Button, ErrorBox, Skeleton, SparkleLogo } from '../components/ui'
import { useCreateApiKey } from '../features/agents/keys'
import { buildAgentSetupText } from '../features/agents/agentSetup'
import { cn } from '../lib/cn'

type Filter = 'all' | 'draft' | 'approved' | 'published'

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'draft', label: 'Drafts' },
  { id: 'approved', label: 'Approved' },
  { id: 'published', label: 'Published' },
]

function UserAvatar({ user }: { user: User | null }) {
  const [failed, setFailed] = useState(false)
  const handle = String(
    (user?.user_metadata as { x_username?: string } | undefined)?.x_username ?? '',
  )
  const email = user?.email ?? ''
  if (handle && !failed) {
    return (
      <img
        src={`https://unavatar.io/x/${encodeURIComponent(handle)}?fallback=false`}
        alt={`@${handle}`}
        onError={() => setFailed(true)}
        className="h-11 w-11 rounded-full object-cover ring-2 ring-white/80"
      />
    )
  }
  return (
    <span className="pg-glass flex h-11 w-11 items-center justify-center rounded-full font-display text-lg font-semibold text-ink">
      {(handle || email).slice(0, 1).toUpperCase()}
    </span>
  )
}

type StatusCounts = { drafts: number; approved: number }

/** Ideas count as drafts, like the Tabs do. */
function statusCounts(posts: PostSummary[]): StatusCounts {
  let drafts = 0
  let approved = 0
  for (const p of posts) {
    if (p.status === 'draft' || p.status === 'idea') drafts++
    else if (p.status === 'approved') approved++
  }
  return { drafts, approved }
}

function matchesFilter(status: string, filter: Filter): boolean {
  if (filter === 'all') return true
  if (filter === 'draft') return status === 'draft' || status === 'idea'
  return status === filter
}

export default function DashboardPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const projects = useProjects()
  const createProject = useCreateProject()
  const prompts = useImagePrompts()
  const [theme, setTheme] = useState<ThemeMode>(getTheme)
  const toggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    setTheme(next)
  }

  const createKey = useCreateApiKey()
  const [agentCopied, setAgentCopied] = useState(false)
  const [copyingAgent, setCopyingAgent] = useState(false)

  const handleCopyForAgent = async () => {
    if (!user || copyingAgent) return
    setCopyingAgent(true)
    try {
      const packKey = `postgen_agent_pack:${user.id}`
      let text = sessionStorage.getItem(packKey)
      if (!text) {
        const { key } = await createKey.mutateAsync({
          name: 'Agent (one-paste)',
          userId: user.id,
        })
        const origin = window.location.origin
        text = buildAgentSetupText(origin, key)
        sessionStorage.setItem(packKey, text)
      }
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.focus()
        ta.select()
        if (!document.execCommand('copy')) throw new Error('copy failed')
        document.body.removeChild(ta)
      }
      setAgentCopied(true)
      window.setTimeout(() => setAgentCopied(false), 2500)
    } catch (err) {
      console.error('Failed to create and copy agent setup:', err)
    } finally {
      setCopyingAgent(false)
    }
  }
  const [creating, setCreating] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')

  const summaries = useQuery({
    queryKey: ['post-summaries'],
    enabled: !!supabase,
    // Draft/approved/artwork counts must not lag behind edits made on
    // other screens (bulk actions, editor deletes) inside staleTime.
    refetchOnMount: 'always',
    queryFn: async (): Promise<PostSummary[]> => {
      const { data, error } = await supabase!
        .from('posts')
        .select('id, project_id, title, status, post_type')
        .order('created_at', { ascending: false })
      if (error) throw error
      return data as PostSummary[]
    },
  })

  const postsByProject = useMemo(() => {
    const map = new Map<string, PostSummary[]>()
    for (const s of summaries.data ?? []) {
      // Artworks get their own gallery + dashboard tile; they are not
      // posts and must not inflate post/draft/approved counts.
      if (s.post_type === 'artwork') continue
      const list = map.get(s.project_id) ?? []
      list.push(s)
      map.set(s.project_id, list)
    }
    return map
  }, [summaries.data])
  const artworkCount = (summaries.data ?? []).filter((s) => s.post_type === 'artwork').length

  const all = projects.data ?? []
  const visible =
    filter === 'all' ? all : all.filter((p) => (postsByProject.get(p.id) ?? []).some((s) => matchesFilter(s.status, filter)))

  const promptCount = prompts.data?.prompts.length ?? 0

  const handleCreate = (input: ProjectInput) => {
    if (createProject.isPending) return
    createProject.mutate(input, {
      onSuccess: (project) => {
        setCreating(false)
        // A status filter would hide the brand-new (empty) project.
        setFilter('all')
        void applyNewAssets(project.id, input)
          .catch((err: unknown) =>
            window.alert(err instanceof Error ? err.message : 'asset upload failed'),
          )
          .finally(() => {
            void projects.refetch()
            void summaries.refetch()
          })
      },
    })
  }

  return (
    <div className="pg-shell">
      <div className="mx-auto max-w-[440px] px-4 pt-8 pb-36 min-[430px]:px-5">
        {/* ── header ── */}
        <header className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 shrink items-center gap-2">
            <SparkleLogo size={42} />
            <div className="min-w-0">
              <p className="pg-title text-lg leading-none whitespace-nowrap text-ink">PostGen</p>
              <p className="mt-1 text-[11px] font-bold whitespace-nowrap text-ink-soft">X Post Studio</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <button
              type="button"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
              onClick={toggleTheme}
              className="pg-glass flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink transition active:scale-95"
            >
              {theme === 'dark' ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" />
                </svg>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigate('/studio')}
              aria-label="Studio working files"
              title="Studio — video working files"
              className="pg-glass flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink transition active:scale-95"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2.5" y="5" width="19" height="14" rx="3" />
                <path d="M10 9.5l5 2.5-5 2.5z" />
              </svg>
            </button>

            {/* "Copy for your agent" button */}
            <button
              type="button"
              onClick={() => void handleCopyForAgent()}
              aria-label="Copy setup for your agent"
              disabled={copyingAgent}
              title="One click to create key and copy setup for your AI agent"
              className={cn(
                'pg-glass flex h-11 w-11 items-center justify-center gap-1.5 rounded-full px-0 text-xs font-black whitespace-nowrap shadow-xs transition active:scale-95 shrink-0 disabled:opacity-60 sm:w-auto sm:min-w-[11.5rem] sm:gap-2 sm:px-3',
                agentCopied
                  ? 'bg-emerald-500/20 text-emerald-900 dark:text-emerald-200 ring-1 ring-emerald-500/50'
                  : 'text-ink hover:bg-white/80 dark:hover:bg-white/10 ring-1 ring-black/5',
              )}
            >
              {copyingAgent ? (
                <>
                  <span aria-hidden="true" className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  <span className="hidden sm:inline">Creating…</span>
                </>
              ) : agentCopied ? (
                <>
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">✓</span>
                  <span className="hidden sm:inline">Copied!</span>
                </>
              ) : (
                <>
                  <span className="text-sm">🤖</span>
                  <span className="hidden sm:inline">Copy for your agent</span>
                  
                </>
              )}
            </button>

            <button
              type="button"
              aria-label="Your profile"
              onClick={() => navigate('/profile')}
              className="flex h-11 w-11 shrink-0 items-center justify-center transition active:scale-95"
            >
              <UserAvatar user={user} />
            </button>
          </div>
        </header>

        <h1 className="pg-title mt-5 text-[2.1rem] leading-none whitespace-nowrap text-ink min-[430px]:text-[2.35rem]">
          Your Projects
        </h1>

        {/* ── filter pills ── */}
        <div className="pg-glass mt-5 flex gap-1 rounded-full p-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-full px-0.5 py-2 text-[12.5px] font-extrabold whitespace-nowrap transition min-[430px]:text-[13px] ${
                filter === f.id
                  ? 'bg-butter text-ink shadow-[0_2px_10px_rgba(251,193,60,0.45)]'
                  : 'text-ink-soft'
              }`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* ── bento grid ── */}
        <section className="mt-4 space-y-3">
          {projects.isPending ? (
            <div className="grid grid-cols-2 gap-3">
              <Skeleton className="h-[136px] rounded-[28px]" />
              <Skeleton className="h-[136px] rounded-[28px]" />
              <Skeleton className="h-[136px] rounded-[28px]" />
              <Skeleton className="h-[136px] rounded-[28px]" />
            </div>
          ) : projects.error ? (
            <ErrorBox
              message={
                projects.error instanceof Error ? projects.error.message : 'Failed to load projects'
              }
            />
          ) : visible.length === 0 ? (
            <div className="pg-glass rounded-[28px] p-8 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-butter text-2xl shadow-[0_10px_24px_rgba(242,193,78,0.4)]">
                ✦
              </div>
              <h2 className="pg-title mt-4 text-xl text-ink">
                {filter === 'all' ? 'No projects yet' : `Nothing ${FILTERS.find((f) => f.id === filter)?.label.toLowerCase()}`}
              </h2>
              <p className="mx-auto mt-2 max-w-[260px] text-sm font-semibold text-ink-soft">
                {filter === 'all'
                  ? 'A project holds your posts, brand voice, links and assets for one venture.'
                  : 'No project has posts in that state yet.'}
              </p>
              {filter === 'all' ? (
                <Button className="mt-5 min-h-11" onClick={() => setCreating(true)}>
                  + New project
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <LibraryGroupTile promptCount={promptCount} artworkCount={artworkCount} />
              {visible.map((p, i) => {
                const projectPosts = postsByProject.get(p.id) ?? []
                const counts = statusCounts(projectPosts)
                return (
                  <SmallTile
                    key={p.id}
                    project={p}
                    color={TILE_COLORS[i % TILE_COLORS.length]}
                    postCount={projectPosts.length}
                    draftCount={counts.drafts}
                    approvedCount={counts.approved}
                    statusTab={filter}
                  />
                )
              })}
            </div>
          )}
        </section>
      </div>

      {/* ── create sheet ── */}
      {creating ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/25 backdrop-blur-sm">
          <div className="pg-glass-strong max-h-[92dvh] w-full max-w-[440px] overflow-y-auto rounded-t-[32px] p-6 pb-12">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="pg-title text-2xl text-ink">New project</h2>
              <button
                type="button"
                aria-label="Close"
                className="pg-glass flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink transition active:scale-95"
                onClick={() => setCreating(false)}
              >
                ✕
              </button>
            </div>
            <ProjectForm
              busy={createProject.isPending}
              error={createProject.error instanceof Error ? createProject.error.message : null}
              onSubmit={handleCreate}
              onCancel={() => setCreating(false)}
            />
          </div>
        </div>
      ) : null}

      <TabBar active="projects" onPlus={() => setCreating(true)} />
    </div>
  )
}
