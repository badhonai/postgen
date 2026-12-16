import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { usePosts, type PostListItem } from '../features/posts/api'
import { useProjects } from '../features/projects/api'
import { useAssetUrl } from '../lib/media'
import { ErrorBox, Skeleton } from '../components/ui'
import TabBar from '../components/TabBar'
import {
  computeCadenceStatus,
  isCadenceEnabled,
  loadCadences,
  loadManualPosts,
  logManualPost,
  removeManualPost,
  saveCadences,
  type ManualPostLog,
  type ProjectCadence,
} from '../lib/cadence'
import { cn } from '../lib/cn'

type PlanTab = 'calendar' | 'reminders' | 'history'

/** "2h ago" / "3d ago" style relative time. */
function timeAgo(iso: string): string {
  const then = new Date(iso).getTime()
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const h = Math.floor(mins / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d ago`
  const w = Math.floor(d / 7)
  if (d < 30) return `${w}w ago`
  const mo = Math.floor(d / 30)
  if (d < 365) return `${mo}mo ago`
  return `${Math.floor(d / 365)}y ago`
}

function exactWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function sectionOf(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const dayMs = 86400000
  const diff = startOf(now) - startOf(d)
  if (diff <= 0) return 'Today'
  if (diff === dayMs) return 'Yesterday'
  if (diff < 7 * dayMs) return 'This week'
  if (diff < 30 * dayMs) return 'This month'
  return 'Earlier'
}

const SECTIONS = ['Today', 'Yesterday', 'This week', 'This month', 'Earlier']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

function toDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function ProjectLogo({ r2Key, name, small }: { r2Key?: string | null; name: string; small?: boolean }) {
  const url = useAssetUrl(r2Key)
  const size = small ? 'h-9 w-9 rounded-[13px] text-xs shadow-[0_6px_16px_rgba(90,140,180,0.18)] ring-1 ring-white/90' : 'h-11 w-11 rounded-[14px] text-sm'
  if (!url.data) {
    return (
      <div className={`flex shrink-0 items-center justify-center bg-gradient-to-br from-mint/80 via-sky/70 to-lilac/70 font-display font-semibold text-ink ${size}`}>
        {name.slice(0, 1).toUpperCase()}
      </div>
    )
  }
  return <img src={url.data} alt="" loading="lazy" className={`shrink-0 object-cover ${size}`} />
}

/** Small project logo icon rendered at the bottom of calendar date cells */
function MiniProjectLogo({ r2Key, name }: { r2Key?: string | null; name: string }) {
  const url = useAssetUrl(r2Key)
  if (!url.data) {
    return (
      <span
        title={name}
        className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-white/90 text-[7.5px] font-black text-ink shadow-2xs ring-1 ring-black/10"
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
    )
  }
  return (
    <img
      src={url.data}
      alt={name}
      title={name}
      loading="lazy"
      className="h-3.5 w-3.5 shrink-0 rounded-full object-cover shadow-2xs ring-1 ring-white/90"
    />
  )
}

export default function HistoryPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()

  const initialTab: PlanTab =
    (searchParams.get('tab') as PlanTab) ||
    (location.pathname === '/history' ? 'history' : 'calendar')

  const [activeTab, setActiveTab] = useState<PlanTab>(initialTab)

  // Fetch all posts so we have both published (for history/calendar) and unposted (for reminders)
  const postsQ = usePosts({})
  const projectsQ = useProjects()

  // Manual / external posts logged by user (from Twitter, phone app, Hootsuite, etc.)
  const [manualPosts, setManualPosts] = useState<ManualPostLog[]>(loadManualPosts)
  const [customDateOpen, setCustomDateOpen] = useState<string | null>(null) // projectId or null
  const [customDateValue, setCustomDateValue] = useState<string>(() => toDateKey(new Date()))
  const [calendarLogProject, setCalendarLogProject] = useState<string>('')

  useEffect(() => {
    const refresh = () => setManualPosts(loadManualPosts())
    window.addEventListener('postgen_manual_posts_updated', refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener('postgen_manual_posts_updated', refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])

  const publishedAt = (p: PostListItem) => p.published_at ?? p.updated_at

  const allPosts = postsQ.data ?? []

  // Published posts (newest first)
  const publishedEntries = useMemo(() => {
    const list = allPosts.filter((p) => p.status === 'published')
    list.sort((a, b) => publishedAt(b).localeCompare(publishedAt(a)))
    return list.slice(0, 100)
  }, [allPosts])

  // Ready / unposted posts grouped by project (drafts, approved posts)
  const readyPostsByProject = useMemo(() => {
    const map = new Map<string, PostListItem[]>()
    for (const p of allPosts) {
      if (p.status !== 'published') {
        map.set(p.project_id, [...(map.get(p.project_id) ?? []), p])
      }
    }
    return map
  }, [allPosts])

  const projectById = useMemo(
    () => new Map((projectsQ.data ?? []).map((p) => [p.id, p])),
    [projectsQ.data],
  )

  const groupedHistory = useMemo(() => {
    const map = new Map<string, PostListItem[]>()
    for (const e of publishedEntries) {
      const s = sectionOf(publishedAt(e))
      map.set(s, [...(map.get(s) ?? []), e])
    }
    return SECTIONS.filter((s) => map.has(s)).map((s) => ({ name: s, items: map.get(s)! }))
  }, [publishedEntries])

  const usedProjects = useMemo(() => new Set(publishedEntries.map((e) => e.project_id)).size, [publishedEntries])

  // ── Calendar state ──
  const [calDate, setCalDate] = useState<Date>(() => new Date())
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => toDateKey(new Date()))

  // Map of YYYY-MM-DD -> published database posts on that date
  const postsByDateKey = useMemo(() => {
    const map = new Map<string, PostListItem[]>()
    for (const p of publishedEntries) {
      const key = toDateKey(new Date(publishedAt(p)))
      map.set(key, [...(map.get(key) ?? []), p])
    }
    return map
  }, [publishedEntries])

  // Map of YYYY-MM-DD -> manual external post logs on that date
  const manualByDateKey = useMemo(() => {
    const map = new Map<string, ManualPostLog[]>()
    for (const m of manualPosts) {
      map.set(m.dateKey, [...(map.get(m.dateKey) ?? []), m])
    }
    return map
  }, [manualPosts])

  // Calendar month days calculation
  const calendarGrid = useMemo(() => {
    const year = calDate.getFullYear()
    const month = calDate.getMonth()
    const firstDay = new Date(year, month, 1).getDay()
    const daysInMonth = new Date(year, month + 1, 0).getDate()

    const cells: Array<{ day: number | null; dateKey: string | null; isToday: boolean }> = []
    const todayKey = toDateKey(new Date())

    for (let i = 0; i < firstDay; i++) {
      cells.push({ day: null, dateKey: null, isToday: false })
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateObj = new Date(year, month, d)
      const key = toDateKey(dateObj)
      cells.push({ day: d, dateKey: key, isToday: key === todayKey })
    }
    return cells
  }, [calDate])

  const selectedDayPosts = useMemo(() => {
    return postsByDateKey.get(selectedDateKey) ?? []
  }, [postsByDateKey, selectedDateKey])

  const selectedDayManuals = useMemo(() => {
    return manualByDateKey.get(selectedDateKey) ?? []
  }, [manualByDateKey, selectedDateKey])

  // ── Cadence / Reminders state ──
  const [cadences, setCadences] = useState<Record<string, ProjectCadence>>(loadCadences)

  const updateCadence = (projectId: string, update: Partial<ProjectCadence>) => {
    setCadences((prev) => {
      const current = prev[projectId] ?? { intervalDays: 2, targetDays: [1, 3, 5] }
      const next = { ...prev, [projectId]: { ...current, ...update } }
      saveCadences(next)
      return next
    })
  }

  // Find latest published post per project (merging DB posts + manual logs)
  const latestPostByProject = useMemo(() => {
    const map = new Map<string, { iso: string; isManual: boolean; manualId?: string; dateKey?: string }>()
    for (const p of publishedEntries) {
      if (!map.has(p.project_id)) {
        map.set(p.project_id, { iso: publishedAt(p), isManual: false })
      }
    }
    for (const m of manualPosts) {
      const existing = map.get(m.projectId)
      if (!existing || new Date(m.publishedAt).getTime() > new Date(existing.iso).getTime()) {
        map.set(m.projectId, { iso: m.publishedAt, isManual: true, manualId: m.id, dateKey: m.dateKey })
      }
    }
    return map
  }, [publishedEntries, manualPosts])

  // Compute status per project
  const projectStatuses = useMemo(() => {
    const now = Date.now()

    return (projectsQ.data ?? []).map((project) => {
      const cadence = cadences[project.id] ?? { intervalDays: 2, targetDays: [1, 3, 5] }
      const latestInfo = latestPostByProject.get(project.id)
      const lastIso = latestInfo?.iso ?? null
      const readyPosts = readyPostsByProject.get(project.id) ?? []

      const { status, statusLabel, daysElapsed } = computeCadenceStatus(
        lastIso,
        cadence.intervalDays,
        now,
        { enabled: cadence.enabled, snoozeUntil: cadence.snoozeUntil },
      )

      return {
        project,
        cadence,
        latestInfo,
        daysSince: daysElapsed,
        status,
        statusLabel,
        readyPosts,
      }
    })
  }, [projectsQ.data, cadences, latestPostByProject, readyPostsByProject])

  const reminderCounts = useMemo(() => {
    let due = 0
    let onTrack = 0
    let overdue = 0
    let off = 0
    let snoozed = 0
    let none = 0
    for (const ps of projectStatuses) {
      if (ps.status === 'due') due++
      else if (ps.status === 'overdue') overdue++
      else if (ps.status === 'on_track') onTrack++
      else if (ps.status === 'off') off++
      else if (ps.status === 'snoozed') snoozed++
      else if (ps.status === 'none') none++
    }
    return { due, onTrack, overdue, off, snoozed, none, needs: due + overdue + none, total: projectStatuses.length }
  }, [projectStatuses])


  // Reminders redesign: due first, everything else tucked away
  type ReminderFilter = 'needs' | 'all' | 'due' | 'overdue' | 'on_track' | 'off' | 'snoozed' | 'quiet'
  const [reminderFilter, setReminderFilter] = useState<ReminderFilter>('needs')
  const [reminderSearch, setReminderSearch] = useState('')
  const [expandedProject, setExpandedProject] = useState<string | null>(null)
  const [showOnTrack, setShowOnTrack] = useState<boolean | null>(null)
  const [showQuiet, setShowQuiet] = useState<boolean | null>(null)

  const sortedStatuses = useMemo(() => {
    const rank = (st: string) =>
      st === 'overdue' ? 0 : st === 'due' ? 1 : st === 'none' ? 2 : st === 'on_track' ? 3 : st === 'snoozed' ? 4 : 5
    return [...projectStatuses].sort((a, b) => {
      const r = rank(a.status) - rank(b.status)
      if (r !== 0) return r
      if (a.status === 'overdue') {
        const lateA = (a.daysSince ?? 0) - a.cadence.intervalDays
        const lateB = (b.daysSince ?? 0) - b.cadence.intervalDays
        if (lateB !== lateA) return lateB - lateA
      }
      if (a.status === 'on_track') {
        const nextA = a.cadence.intervalDays - (a.daysSince ?? 0)
        const nextB = b.cadence.intervalDays - (b.daysSince ?? 0)
        if (nextA !== nextB) return nextA - nextB
      }
      return a.project.name.localeCompare(b.project.name)
    })
  }, [projectStatuses])

  const searchedStatuses = useMemo(() => {
    const q = reminderSearch.trim().toLowerCase()
    if (!q) return sortedStatuses
    return sortedStatuses.filter(
      (ps) =>
        ps.project.name.toLowerCase().includes(q) ||
        (ps.project.x_username ?? '').toLowerCase().includes(q),
    )
  }, [sortedStatuses, reminderSearch])

  const needsList = searchedStatuses.filter((ps) => ['overdue', 'due', 'none'].includes(ps.status))
  const onTrackList = searchedStatuses.filter((ps) => ps.status === 'on_track')
  const quietList = searchedStatuses.filter((ps) => ps.status === 'off' || ps.status === 'snoozed')
  const filteredList =
    reminderFilter === 'all'
      ? searchedStatuses
      : reminderFilter === 'needs'
        ? needsList
        : reminderFilter === 'quiet'
          ? quietList
          : searchedStatuses.filter((ps) => ps.status === reminderFilter)

  const todayKey = toDateKey(new Date())

  return (
    <div className="pg-shell">
      <div className={cn('mx-auto pb-24', activeTab === 'reminders' ? 'max-w-[1060px] px-3 pt-3 sm:px-4' : 'max-w-[440px] px-5 pt-8 pb-28')}>
        {/* ── Top Header ── */}
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              aria-label="Back to projects"
              onClick={() => navigate('/dashboard')}
              className="pg-glass flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink transition active:scale-95"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <div>
              <h1 className="pg-title text-lg leading-none text-ink">Planner & History</h1>
              {activeTab !== 'reminders' ? (
                <p className="mt-1 text-[11px] font-bold text-ink-soft">Plan days, target cadence & published history</p>
              ) : null}
            </div>
          </div>
        </header>

        {/* ── 3 Main Segmented Tabs ── */}
        <div className={cn('flex gap-1 rounded-full p-1', activeTab === 'reminders' ? 'mt-3 max-w-[440px] border border-white/80 bg-white/80 shadow-[0_8px_24px_rgba(70,60,130,0.08)] backdrop-blur-xl' : 'pg-glass mt-5 shadow-sm')} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'calendar'}
            onClick={() => setActiveTab('calendar')}
            className={cn(
              'flex flex-1 items-center justify-center gap-1.5 rounded-full py-1.5 text-xs font-extrabold transition active:scale-95',
              activeTab === 'calendar' ? 'bg-ink text-white shadow' : 'text-ink-soft hover:text-ink',
            )}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2.5" ry="2.5" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            Calendar
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'reminders'}
            onClick={() => setActiveTab('reminders')}
            className={cn(
              'relative flex flex-1 items-center justify-center gap-1.5 rounded-full py-1.5 text-xs font-extrabold transition active:scale-95',
              activeTab === 'reminders' ? 'bg-ink text-white shadow' : 'text-ink-soft hover:text-ink',
            )}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            Reminders
            {reminderCounts.due + reminderCounts.overdue > 0 ? (
              <span className="flex h-2 w-2 rounded-full bg-amber-500" />
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            onClick={() => setActiveTab('history')}
            className={cn(
              'flex flex-1 items-center justify-center gap-1.5 rounded-full py-1.5 text-xs font-extrabold transition active:scale-95',
              activeTab === 'history' ? 'bg-ink text-white shadow' : 'text-ink-soft hover:text-ink',
            )}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 12a9 9 0 1 0 3-6.7" />
              <path d="M3 4v5h5" />
              <path d="M12 7v5l3.5 2" />
            </svg>
            History
          </button>
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            TAB 1: CALENDAR VIEW
            ═══════════════════════════════════════════════════════════════ */}
        {activeTab === 'calendar' ? (
          <div className="mt-5 space-y-4">
            {/* Month switcher */}
            <div className="pg-glass flex items-center justify-between rounded-[22px] px-4 py-3">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => setCalDate(new Date(calDate.getFullYear(), calDate.getMonth() - 1, 1))}
                className="flex h-8 w-8 items-center justify-center rounded-full text-ink hover:bg-white/40 active:scale-90"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
              <div className="text-center">
                <p className="pg-title text-base font-extrabold text-ink">
                  {calDate.toLocaleString(undefined, { month: 'long', year: 'numeric' })}
                </p>
                <p className="text-[10px] font-bold text-ink-soft">
                  Project logos show what was posted on each day
                </p>
              </div>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => setCalDate(new Date(calDate.getFullYear(), calDate.getMonth() + 1, 1))}
                className="flex h-8 w-8 items-center justify-center rounded-full text-ink hover:bg-white/40 active:scale-90"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            </div>

            {/* Calendar Grid */}
            <div className="pg-glass rounded-[26px] p-3.5">
              <div className="grid grid-cols-7 gap-1 text-center">
                {WEEKDAYS.map((w, idx) => (
                  <span key={w} className="py-1 text-[11px] font-extrabold tracking-wider text-ink-soft uppercase">
                    {DAY_LABELS[idx]}
                  </span>
                ))}
              </div>

              <div className="mt-1.5 grid grid-cols-7 gap-1">
                {calendarGrid.map((cell, idx) => {
                  if (!cell.day || !cell.dateKey) {
                    return <div key={`empty-${idx}`} className="h-13.5" />
                  }
                  const postList = postsByDateKey.get(cell.dateKey) ?? []
                  const manualList = manualByDateKey.get(cell.dateKey) ?? []
                  // All unique project IDs that posted on this day (DB or external manual log)
                  const projectIds = Array.from(
                    new Set([...postList.map((p) => p.project_id), ...manualList.map((m) => m.projectId)]),
                  )
                  const isSelected = selectedDateKey === cell.dateKey

                  return (
                    <button
                      key={cell.dateKey}
                      type="button"
                      onClick={() => setSelectedDateKey(cell.dateKey!)}
                      className={cn(
                        'relative flex h-13.5 flex-col items-center justify-between rounded-[14px] px-0.5 py-1.5 transition active:scale-95',
                        isSelected
                          ? 'bg-ink text-white shadow'
                          : cell.isToday
                            ? 'bg-lilac/70 text-ink ring-1.5 ring-ink/30'
                            : 'text-ink hover:bg-white/40',
                      )}
                    >
                      <span className="text-[12px] font-extrabold leading-none">{cell.day}</span>

                      {/* Small project logo icon(s) on bottom of the date */}
                      {projectIds.length > 0 ? (
                        <div className="flex items-center justify-center gap-0.5">
                          {projectIds.slice(0, 2).map((pid) => {
                            const proj = projectById.get(pid)
                            return (
                              <MiniProjectLogo
                                key={pid}
                                r2Key={proj?.logo?.r2_key}
                                name={proj?.name ?? 'P'}
                              />
                            )
                          })}
                          {projectIds.length > 2 ? (
                            <span
                              className={cn(
                                'text-[8px] font-black leading-none',
                                isSelected ? 'text-white/80' : 'text-ink-soft',
                              )}
                            >
                              +{projectIds.length - 2}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <div className="h-3.5" />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Selected Date Posts & Manual External Logs */}
            <div className="pg-glass rounded-[24px] p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-extrabold tracking-wider text-ink-soft uppercase">Selected Day</p>
                  <p className="pg-title mt-0.5 text-base text-ink">
                    {new Date(selectedDateKey + 'T12:00:00').toLocaleDateString(undefined, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </p>
                </div>
                <span className="rounded-full bg-lilac px-2.5 py-1 text-xs font-extrabold text-ink">
                  {selectedDayPosts.length + selectedDayManuals.length} post{selectedDayPosts.length + selectedDayManuals.length === 1 ? '' : 's'}
                </span>
              </div>

              {selectedDayPosts.length === 0 && selectedDayManuals.length === 0 ? (
                <div className="mt-4 rounded-[18px] bg-white/40 p-4 text-center">
                  <p className="text-xs font-semibold text-ink-soft">
                    No posts published on this day.
                  </p>
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  {/* Database published posts */}
                  {selectedDayPosts.map((post) => {
                    const project = projectById.get(post.project_id)
                    return (
                      <Link
                        key={post.id}
                        to={`/posts/${post.id}`}
                        className="flex items-center gap-3 rounded-[18px] bg-white/60 p-2.5 transition active:scale-[0.99]"
                      >
                        <ProjectLogo r2Key={project?.logo?.r2_key} name={project?.name ?? 'Project'} />
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-1 text-xs font-bold text-ink">{post.title || 'Untitled'}</p>
                          <p className="text-[10px] font-bold text-ink-soft">{project?.name ?? 'Project'}</p>
                        </div>
                        <span className="text-[11px] font-extrabold text-ink-soft">View →</span>
                      </Link>
                    )
                  })}

                  {/* External posts logged manually */}
                  {selectedDayManuals.map((man) => {
                    const project = projectById.get(man.projectId)
                    return (
                      <div
                        key={man.id}
                        className="flex items-center gap-3 rounded-[18px] bg-emerald-500/10 p-2.5"
                      >
                        <ProjectLogo r2Key={project?.logo?.r2_key} name={project?.name ?? 'Project'} />
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-1 text-xs font-bold text-ink">
                            {man.note || 'External post on X'}
                          </p>
                          <p className="text-[10px] font-bold text-emerald-800">
                            {project?.name ?? 'Project'} · Logged manually
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeManualPost(man.id)}
                          className="rounded-full bg-rose-500/10 px-2.5 py-1 text-[10px] font-extrabold text-rose-700 hover:bg-rose-500/20 active:scale-95"
                        >
                          Remove
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Option to log an external post for this selected calendar date */}
              <div className="mt-3.5 border-t border-ink/8 pt-3">
                <p className="text-[10px] font-extrabold tracking-wider text-ink-soft uppercase">
                  Posted from Twitter / other tool on this day?
                </p>
                <div className="mt-1.5 flex gap-2">
                  <select
                    value={calendarLogProject}
                    onChange={(e) => setCalendarLogProject(e.target.value)}
                    className="min-w-0 flex-1 rounded-[14px] bg-white/70 px-3 py-2 text-xs font-bold text-ink outline-none ring-1 ring-black/5"
                  >
                    <option value="">Select project to log post…</option>
                    {(projectsQ.data ?? []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!calendarLogProject}
                    onClick={() => {
                      if (calendarLogProject) {
                        logManualPost(calendarLogProject, selectedDateKey)
                        setCalendarLogProject('')
                      }
                    }}
                    className="shrink-0 rounded-[14px] bg-ink px-3 py-2 text-xs font-extrabold text-white transition disabled:opacity-40 active:scale-95"
                  >
                    + Log post
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* ═══════════════════════════════════════════════════════════════
            TAB 2: REMINDERS & CADENCE PLANNER
            ═══════════════════════════════════════════════════════════════ */}
        {activeTab === 'reminders' ? (
          <div className="relative isolate mt-2.5 space-y-2.5">
            <div aria-hidden className="pointer-events-none absolute -top-10 -left-8 -z-10 h-52 w-64 rounded-full bg-emerald-200/40 blur-3xl" />
            <div aria-hidden className="pointer-events-none absolute top-16 right-0 -z-10 h-56 w-72 rounded-full bg-sky-200/45 blur-3xl" />
            <div aria-hidden className="pointer-events-none absolute top-72 left-1/3 -z-10 h-48 w-64 rounded-full bg-orange-100/60 blur-3xl" />
            {/* Sticky summary + filters: answer "who is due" without scrolling */}
            <div className="sticky top-2 z-20 rounded-[26px] bg-gradient-to-br from-white/95 via-white/80 to-sky-50/70 p-2.5 shadow-[0_18px_42px_rgba(96,130,190,0.16)] ring-1 ring-white/80 backdrop-blur-2xl">
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { key: 'needs' as ReminderFilter, label: 'Due now', value: reminderCounts.due + reminderCounts.overdue, tone: 'bg-gradient-to-br from-amber-100/95 to-orange-50/90 text-amber-700', dot: 'bg-amber-400', glow: 'shadow-[0_10px_24px_rgba(245,180,80,0.28)] ring-amber-200/80' },
                  { key: 'overdue' as ReminderFilter, label: 'Overdue', value: reminderCounts.overdue, tone: 'bg-gradient-to-br from-rose-100/95 to-pink-50/90 text-rose-600', dot: 'bg-rose-400', glow: 'shadow-[0_10px_24px_rgba(244,130,160,0.28)] ring-rose-200/80' },
                  { key: 'on_track' as ReminderFilter, label: 'On track', value: reminderCounts.onTrack, tone: 'bg-gradient-to-br from-emerald-100/95 to-teal-50/90 text-emerald-700', dot: 'bg-emerald-400', glow: 'shadow-[0_10px_24px_rgba(80,200,160,0.26)] ring-emerald-200/80' },
                  { key: 'quiet' as ReminderFilter, label: 'Off', value: reminderCounts.off + reminderCounts.snoozed, tone: 'bg-gradient-to-br from-sky-100/90 to-slate-50/90 text-ink-soft', dot: 'bg-sky-300', glow: 'shadow-[0_10px_24px_rgba(120,170,230,0.26)] ring-sky-200/80' },
                ].map((tile) => (
                  <button
                    key={tile.key}
                    type="button"
                    onClick={() => setReminderFilter(tile.key)}
                    aria-pressed={reminderFilter === tile.key}
                    className={cn(
                      'flex min-w-0 items-center justify-center gap-1 rounded-[18px] px-0.5 py-2 text-center ring-1 ring-white/70 transition hover:-translate-y-px active:scale-95 sm:gap-1.5 sm:px-1',
                      tile.tone,
                      reminderFilter === tile.key ? tile.glow : 'shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]',
                    )}
                  >
                    <span className={cn('hidden h-1.5 w-1.5 shrink-0 rounded-full min-[430px]:block', tile.dot)} />
                    <span className="shrink-0 rounded-full bg-white/70 px-1.5 py-0.5 text-[14px] leading-none font-extrabold tracking-tight shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] sm:text-[15px]">{tile.value}</span>
                    <span className="truncate text-[8.5px] font-extrabold tracking-[0.03em] whitespace-nowrap uppercase opacity-80 sm:text-[9px] sm:tracking-[0.08em]">{tile.label}</span>
                  </button>
                ))}
              </div>

              <div className="mt-2 flex items-center gap-1.5 rounded-[22px] bg-gradient-to-r from-emerald-50/80 via-white/85 to-orange-50/80 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_10px_26px_rgba(110,160,200,0.12)] ring-1 ring-white/90 sm:rounded-full">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto px-0.5 py-0.5 [mask-image:linear-gradient(to_right,transparent,black_14px,black_calc(100%-18px),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {[
                  { key: 'needs' as ReminderFilter, label: 'Needs post', count: reminderCounts.needs, dot: 'bg-amber-400', active: 'bg-gradient-to-r from-amber-200/90 to-orange-100 text-amber-800 shadow-[0_8px_18px_rgba(245,180,80,0.30)] ring-amber-200/70' },
                  { key: 'all' as ReminderFilter, label: 'All', count: reminderCounts.total, dot: 'bg-violet-400', active: 'bg-gradient-to-r from-lilac/90 to-sky/80 text-ink shadow-[0_8px_18px_rgba(150,140,230,0.30)] ring-white/80' },
                  { key: 'due' as ReminderFilter, label: 'Due', count: reminderCounts.due, dot: 'bg-amber-400', active: 'bg-gradient-to-r from-amber-200/90 to-yellow-100 text-amber-800 shadow-[0_8px_18px_rgba(245,180,80,0.30)] ring-amber-200/70' },
                  { key: 'overdue' as ReminderFilter, label: 'Overdue', count: reminderCounts.overdue, dot: 'bg-rose-400', active: 'bg-gradient-to-r from-rose-200/90 to-pink-100 text-rose-700 shadow-[0_8px_18px_rgba(244,130,160,0.30)] ring-rose-200/70' },
                  { key: 'on_track' as ReminderFilter, label: 'On track', count: reminderCounts.onTrack, dot: 'bg-emerald-400', active: 'bg-gradient-to-r from-emerald-200/90 to-teal-100 text-emerald-800 shadow-[0_8px_18px_rgba(80,200,160,0.30)] ring-emerald-200/70' },
                  { key: 'off' as ReminderFilter, label: 'Off', count: reminderCounts.off, dot: 'bg-slate-300', active: 'bg-gradient-to-r from-slate-200/90 to-sky-100 text-ink shadow-[0_8px_18px_rgba(130,160,200,0.28)] ring-white/80' },
                  { key: 'snoozed' as ReminderFilter, label: 'Snoozed', count: reminderCounts.snoozed, dot: 'bg-sky-400', active: 'bg-gradient-to-r from-sky-200/90 to-cyan-100 text-sky-800 shadow-[0_8px_18px_rgba(110,180,240,0.30)] ring-sky-200/70' },
                ].map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => setReminderFilter(chip.key)}
                    aria-pressed={reminderFilter === chip.key}
                    className={cn(
                      'flex shrink-0 items-center gap-1.5 rounded-full py-1.5 pr-1.5 pl-2.5 text-[11px] font-extrabold whitespace-nowrap ring-1 transition hover:-translate-y-px active:scale-95',
                      reminderFilter === chip.key ? chip.active : 'bg-white/70 text-ink-soft shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] ring-white/80 hover:bg-white hover:text-ink',
                    )}
                  >
                    <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', chip.dot)} />
                    {chip.label}
                    <span className={cn('rounded-full px-1.5 py-px text-[9.5px] leading-tight font-extrabold', reminderFilter === chip.key ? 'bg-white/75' : 'bg-slate-100/90 text-ink-soft')}>
                      {chip.count}
                    </span>
                  </button>
                ))}
              </div>
              <div className="relative w-[104px] shrink-0 sm:w-44">
                <span className="pointer-events-none absolute top-1/2 left-1 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-gradient-to-br from-sky-100 to-emerald-50 text-ink-soft ring-1 ring-white/90">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                </span>
                <input
                  value={reminderSearch}
                  onChange={(e) => setReminderSearch(e.target.value)}
                  placeholder="Search"
                  aria-label="Search projects"
                  className="w-full rounded-full bg-white/90 py-2 pr-2.5 pl-8.5 text-xs font-bold text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-white/90 outline-none placeholder:text-ink-soft/60 focus:bg-white focus:ring-2 focus:ring-emerald-300/60"
                />
              </div>
              </div>
            </div>

            {(() => {
              const renderRow = (ps: (typeof sortedStatuses)[number]) => {
                const { project, cadence, status, readyPosts, latestInfo } = ps
                const remindersOn = isCadenceEnabled(cadence)
                const expanded = expandedProject === project.id
                const late = (ps.daysSince ?? 0) - cadence.intervalDays
                const nextIn = cadence.intervalDays - (ps.daysSince ?? 0)
                const snoozeDate = cadence.snoozeUntil
                  ? new Date(cadence.snoozeUntil).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
                  : null
                const pill =
                  status === 'overdue'
                    ? { text: `Overdue ${late}d`, tone: 'bg-gradient-to-r from-rose-100/95 to-pink-50 text-rose-600 ring-white/80 shadow-[0_6px_14px_rgba(244,130,160,0.20)]', dot: 'bg-rose-400' }
                    : status === 'due'
                      ? { text: 'Due today', tone: 'bg-gradient-to-r from-amber-100/95 to-orange-50 text-amber-700 ring-white/80 shadow-[0_6px_14px_rgba(245,180,80,0.20)]', dot: 'bg-amber-400' }
                      : status === 'none'
                        ? { text: 'No posts yet', tone: 'bg-gradient-to-r from-amber-100/95 to-orange-50 text-amber-700 ring-white/80 shadow-[0_6px_14px_rgba(245,180,80,0.20)]', dot: 'bg-amber-400' }
                        : status === 'on_track'
                          ? { text: nextIn === 1 ? 'Due tomorrow' : `On track · ${nextIn}d`, tone: 'bg-gradient-to-r from-emerald-100/95 to-teal-50 text-emerald-700 ring-white/80 shadow-[0_6px_14px_rgba(80,200,160,0.20)]', dot: 'bg-emerald-400' }
                          : status === 'snoozed'
                            ? { text: `Snoozed to ${snoozeDate}`, tone: 'bg-gradient-to-r from-sky-50 to-slate-50 text-ink-soft ring-white/80', dot: 'bg-slate-300' }
                            : { text: 'Off', tone: 'bg-gradient-to-r from-sky-50 to-slate-50 text-ink-soft ring-white/80', dot: 'bg-slate-300' }
                const lastText = latestInfo ? `Last ${timeAgo(latestInfo.iso)}` : 'Never posted'
                const nextText =
                  status === 'overdue' || status === 'due'
                    ? 'Post today'
                    : status === 'none'
                      ? 'First post pending'
                      : status === 'on_track'
                        ? nextIn === 1
                          ? 'Next due tomorrow'
                          : `Next due in ${nextIn}d`
                        : status === 'snoozed'
                          ? `Back ${snoozeDate}`
                          : 'Reminders off'
                const isLoggedToday = latestInfo?.isManual && latestInfo?.dateKey === todayKey

                const cardWash =
                  status === 'overdue'
                    ? 'from-white/95 via-white/90 to-rose-50/80'
                    : status === 'due' || status === 'none'
                      ? 'from-white/95 via-white/90 to-amber-50/80'
                      : status === 'on_track'
                        ? 'from-white/95 via-white/90 to-emerald-50/80'
                        : 'from-white/95 via-white/90 to-sky-50/80'
                const accentBar =
                  status === 'overdue' ? 'bg-gradient-to-b from-rose-300 to-pink-300' : status === 'due' || status === 'none' ? 'bg-gradient-to-b from-amber-300 to-orange-300' : status === 'on_track' ? 'bg-gradient-to-b from-emerald-300 to-teal-300' : 'bg-gradient-to-b from-sky-200 to-slate-200'

                return (
                  <div key={project.id} className={cn('relative overflow-hidden rounded-[24px] bg-gradient-to-br px-3.5 py-2.5 shadow-[0_12px_30px_rgba(96,130,190,0.12)] ring-1 ring-white/90 backdrop-blur transition hover:-translate-y-px hover:shadow-[0_16px_36px_rgba(96,130,190,0.16)]', cardWash, (status === 'off' || status === 'snoozed') && 'opacity-80', expanded && 'sm:col-span-2 xl:col-span-3')}>
                    <span aria-hidden className={cn('absolute top-3 bottom-3 left-0 w-1 rounded-r-full', accentBar)} />
                    <div className="flex items-center gap-2.5">
                      <ProjectLogo small r2Key={project.logo?.r2_key} name={project.name} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] leading-tight font-extrabold tracking-[-0.01em] text-ink">
                          {project.name}
                          {project.x_username ? <span className="font-bold text-ink-soft"> · @{project.x_username}</span> : null}
                        </p>
                        <p className="mt-0.5 truncate text-[10.5px] leading-tight font-semibold text-ink-soft/90">
                          {lastText} · {readyPosts.length} ready · every {cadence.intervalDays}d{status === 'on_track' ? ` · ${nextText}` : ''}
                        </p>
                      </div>
                      <span className={cn('flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-extrabold whitespace-nowrap ring-1', pill.tone)}>
                        <span className={cn('h-1.5 w-1.5 rounded-full', pill.dot)} />
                        {pill.text}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5 pl-[46px]">
                      {readyPosts.length > 0 ? (
                        <Link to={`/posts/${readyPosts[0].id}`} className="rounded-full bg-gradient-to-r from-ink to-[#5548a8] px-3.5 py-1.5 text-[11px] font-extrabold whitespace-nowrap text-white shadow-[0_8px_18px_rgba(85,72,168,0.30)] transition hover:brightness-110 active:scale-95">
                          Post draft
                        </Link>
                      ) : (
                        <Link to={`/projects/${project.id}`} className="rounded-full bg-gradient-to-r from-ink to-[#5548a8] px-3.5 py-1.5 text-[11px] font-extrabold whitespace-nowrap text-white shadow-[0_8px_18px_rgba(85,72,168,0.30)] transition hover:brightness-110 active:scale-95">
                          Open
                        </Link>
                      )}
                      {(status === 'due' || status === 'overdue' || status === 'none') && !isLoggedToday ? (
                        <button type="button" onClick={() => logManualPost(project.id, todayKey)} className="rounded-full bg-gradient-to-r from-emerald-100/95 to-teal-50 px-3.5 py-1.5 text-[11px] font-extrabold whitespace-nowrap text-emerald-700 shadow-[0_6px_14px_rgba(80,200,160,0.20)] ring-1 ring-white/80 transition hover:brightness-[1.02] active:scale-95">
                          Mark posted
                        </button>
                      ) : readyPosts.length > 0 ? (
                        <Link to={`/projects/${project.id}`} className="rounded-full bg-white/80 px-3.5 py-1.5 text-[11px] font-extrabold whitespace-nowrap text-ink ring-1 ring-white/90 transition hover:bg-white active:scale-95">
                          Open
                        </Link>
                      ) : null}
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={`Reminder settings for ${project.name}`}
                        onClick={() => setExpandedProject(expanded ? null : project.id)}
                        className={cn('ml-auto flex h-7 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95', expanded ? 'bg-ink text-white' : 'bg-slate-50 text-ink-soft ring-1 ring-slate-100 hover:text-ink')}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={cn('transition-transform', expanded && 'rotate-180')}>
                          <path d="m6 9 6 6 6-6" />
                        </svg>
                      </button>
                    </div>
                    {expanded ? (
                      <div className="mt-3 grid gap-3 border-t border-white/80 pt-3 sm:grid-cols-2">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="text-xs font-extrabold text-ink">Reminders {remindersOn ? 'on' : 'off'}</p>
                            <p className="text-[11px] font-semibold text-ink-soft">
                              {remindersOn ? 'Due status and badge count are active.' : 'No due status, no badge count.'}
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={remindersOn}
                            aria-label={`Reminders for ${project.name}`}
                            onClick={() =>
                              updateCadence(project.id, {
                                enabled: !remindersOn,
                                snoozeUntil: remindersOn ? cadence.snoozeUntil : null,
                              })
                            }
                            className={cn('relative h-8 w-14 shrink-0 rounded-full transition active:scale-95', remindersOn ? 'bg-ink' : 'bg-ink-soft/30')}
                          >
                            <span className={cn('absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all', remindersOn ? 'left-7' : 'left-1')} />
                            <span className={cn('absolute inset-y-0 flex items-center text-[9px] font-extrabold', remindersOn ? 'left-2 text-white' : 'right-1.5 text-ink-soft')}>
                              {remindersOn ? 'ON' : 'OFF'}
                            </span>
                          </button>
                        </div>

                        <div>
                          <p className="text-[10px] font-extrabold tracking-wider text-ink-soft uppercase">Post every</p>
                          <div className="mt-1.5 flex gap-1.5">
                            {[1, 2, 3, 5, 7].map((days) => (
                              <button
                                key={days}
                                type="button"
                                disabled={!remindersOn}
                                onClick={() => updateCadence(project.id, { intervalDays: days })}
                                className={cn(
                                  'flex-1 rounded-xl py-1.5 text-xs font-extrabold transition active:scale-95 disabled:pointer-events-none disabled:opacity-35',
                                  cadence.intervalDays === days ? 'bg-ink text-white shadow-sm' : 'bg-slate-50 text-ink-soft ring-1 ring-slate-100 hover:text-ink',
                                )}
                              >
                                {days}d
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <p className="text-[10px] font-extrabold tracking-wider text-ink-soft uppercase">Target days</p>
                          <div className="mt-1.5 flex gap-1.5">
                            {DAY_LABELS.map((label, dayIdx) => {
                              const active = (cadence.targetDays ?? [1, 3, 5]).includes(dayIdx)
                              return (
                                <button
                                  key={dayIdx}
                                  type="button"
                                  disabled={!remindersOn}
                                  aria-label={WEEKDAYS[dayIdx]}
                                  aria-pressed={active}
                                  onClick={() => {
                                    const current = cadence.targetDays ?? [1, 3, 5]
                                    const next = active ? current.filter((d) => d !== dayIdx) : [...current, dayIdx].sort()
                                    updateCadence(project.id, { targetDays: next })
                                  }}
                                  className={cn(
                                    'flex-1 rounded-xl py-1.5 text-xs font-extrabold transition active:scale-95 disabled:pointer-events-none disabled:opacity-35',
                                    active ? 'bg-ink text-white shadow-sm' : 'bg-slate-50 text-ink-soft ring-1 ring-slate-100 hover:text-ink',
                                  )}
                                >
                                  {label}
                                </button>
                              )
                            })}
                          </div>
                        </div>

                        {remindersOn ? (
                          status === 'snoozed' ? (
                            <button
                              type="button"
                              onClick={() => updateCadence(project.id, { snoozeUntil: null })}
                              className="w-full rounded-[12px] bg-ink py-2 text-center text-xs font-extrabold text-white transition active:scale-95"
                            >
                              End snooze now
                            </button>
                          ) : (
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => updateCadence(project.id, { snoozeUntil: new Date(Date.now() + 86400000).toISOString() })}
                                className="flex-1 rounded-full bg-slate-50 py-2 text-center text-xs font-extrabold text-ink ring-1 ring-slate-100 transition hover:bg-slate-100 active:scale-95"
                              >
                                Snooze 1 day
                              </button>
                              <button
                                type="button"
                                onClick={() => updateCadence(project.id, { snoozeUntil: new Date(Date.now() + 7 * 86400000).toISOString() })}
                                className="flex-1 rounded-full bg-slate-50 py-2 text-center text-xs font-extrabold text-ink ring-1 ring-slate-100 transition hover:bg-slate-100 active:scale-95"
                              >
                                Snooze 1 week
                              </button>
                            </div>
                          )
                        ) : null}

                        <div className="rounded-[20px] bg-gradient-to-br from-white/85 to-sky-50/70 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-white/90">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-extrabold tracking-wide text-ink-soft uppercase">Posted outside PostGen?</span>
                            {latestInfo?.isManual && latestInfo.manualId ? (
                              <button type="button" onClick={() => removeManualPost(latestInfo.manualId!)} className="text-[10px] font-extrabold text-rose-700 hover:underline">
                                Undo log
                              </button>
                            ) : null}
                          </div>
                          {isLoggedToday ? (
                            <p className="mt-2 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 ring-1 ring-emerald-100">
                              Logged as posted today
                            </p>
                          ) : (
                            <div className="mt-2 flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => logManualPost(project.id, todayKey)}
                                className="flex-1 rounded-full bg-emerald-50 py-1.5 text-center text-xs font-extrabold text-emerald-700 ring-1 ring-emerald-100 transition active:scale-95"
                              >
                                Mark posted today
                              </button>
                              <button
                                type="button"
                                onClick={() => setCustomDateOpen(customDateOpen === project.id ? null : project.id)}
                                className="rounded-full bg-white px-3 py-1.5 text-xs font-extrabold text-ink ring-1 ring-slate-200 transition active:scale-95"
                              >
                                {customDateOpen === project.id ? 'Cancel' : 'Other date'}
                              </button>
                            </div>
                          )}
                          {customDateOpen === project.id ? (
                            <div className="mt-2 flex items-center gap-1.5">
                              <input
                                type="date"
                                max={todayKey}
                                value={customDateValue}
                                onChange={(e) => setCustomDateValue(e.target.value)}
                                className="min-w-0 flex-1 rounded-[10px] bg-white px-2 py-1 text-xs font-bold text-ink outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  logManualPost(project.id, customDateValue)
                                  setCustomDateOpen(null)
                                }}
                                className="rounded-[10px] bg-ink px-3 py-1 text-xs font-extrabold text-white active:scale-95"
                              >
                                Confirm
                              </button>
                            </div>
                          ) : null}
                        </div>

                        {readyPosts.length > 0 ? (
                          <div>
                            <p className="text-[10px] font-extrabold tracking-wider text-ink-soft uppercase">
                              Ready drafts ({readyPosts.length})
                            </p>
                            <div className="mt-1.5 space-y-1.5">
                              {readyPosts.slice(0, 2).map((rp) => (
                                <Link
                                  key={rp.id}
                                  to={`/posts/${rp.id}`}
                                  className="flex items-center justify-between gap-2 rounded-2xl bg-slate-50 px-3 py-2 text-xs font-bold text-ink ring-1 ring-slate-100 transition hover:bg-slate-100/70 active:scale-[0.99]"
                                >
                                  <span className="min-w-0 flex-1 truncate">{rp.title || 'Untitled post'}</span>
                                  <span className="shrink-0 rounded-full bg-ink px-2.5 py-1 text-[10px] font-extrabold text-white">Post on X</span>
                                </Link>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )
              }

              const sectionHeader = (title: string, count: number, open: boolean, onToggle: () => void) => (
                <button
                  type="button"
                  onClick={onToggle}
                  aria-expanded={open}
                  className="flex w-full items-center justify-between rounded-[20px] bg-gradient-to-r from-white/85 via-white/70 to-sky-50/70 px-3.5 py-2 text-left shadow-[0_8px_22px_rgba(96,130,190,0.10)] ring-1 ring-white/90 backdrop-blur transition hover:bg-white/90 active:scale-[0.99]"
                >
                  <span className="text-[11px] font-extrabold tracking-wider text-ink-soft uppercase">
                    {title} · {count}
                  </span>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={cn('text-ink-soft transition-transform', open && 'rotate-180')}>
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              )

              if (reminderSearch.trim() && searchedStatuses.length === 0) {
                return (
                  <div className="rounded-[26px] bg-gradient-to-br from-white/95 via-white/90 to-emerald-50/70 p-5 text-center shadow-[0_16px_38px_rgba(96,160,150,0.14)] ring-1 ring-white/90 backdrop-blur">
                    <p className="pg-title text-base text-ink">No project found</p>
                    <p className="mt-1 text-xs font-semibold text-ink-soft">Try another name or handle.</p>
                    <button type="button" onClick={() => setReminderSearch('')} className="mt-3 rounded-full bg-ink px-4 py-2 text-xs font-extrabold text-white active:scale-95">
                      Clear search
                    </button>
                  </div>
                )
              }

              if (reminderFilter === 'needs' || reminderFilter === 'all') {
                return (
                  <div className="space-y-2">
                    {needsList.length > 0 ? (
                      <>
                        <p className="flex items-center gap-2 px-1 pt-1 text-[11px] font-extrabold tracking-[0.08em] text-rose-600 uppercase"><span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                          Needs post now · {needsList.length}
                        </p>
                        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{needsList.map(renderRow)}</div>
                      </>
                    ) : (
                      <div className="rounded-[26px] bg-gradient-to-br from-white/95 via-white/90 to-emerald-50/70 p-5 text-center shadow-[0_16px_38px_rgba(96,160,150,0.14)] ring-1 ring-white/90 backdrop-blur">
                        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
                          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M20 6 9 17l-5-5" />
                          </svg>
                        </div>
                        <p className="pg-title mt-2 text-base text-ink">All clear</p>
                        <p className="mx-auto mt-1 max-w-[250px] text-xs font-semibold text-ink-soft">
                          Nothing is due right now. Every project is on track, off, or snoozed.
                        </p>
                        {onTrackList.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setReminderFilter('on_track')
                            }}
                            className="mt-3 rounded-full bg-ink px-4 py-2 text-xs font-extrabold text-white active:scale-95"
                          >
                            View on track ({onTrackList.length})
                          </button>
                        ) : null}
                      </div>
                    )}

                    {onTrackList.length > 0 ? (
                      <>
                        {sectionHeader('On track', onTrackList.length, showOnTrack ?? reminderFilter === 'all', () => setShowOnTrack(!(showOnTrack ?? reminderFilter === 'all')))}
                        {(showOnTrack ?? reminderFilter === 'all') ? <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{onTrackList.map(renderRow)}</div> : null}
                      </>
                    ) : null}

                    {quietList.length > 0 ? (
                      <>
                        {sectionHeader('Off and snoozed', quietList.length, showQuiet ?? false, () => setShowQuiet(!(showQuiet ?? false)))}
                        {showQuiet ? <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{quietList.map(renderRow)}</div> : null}
                      </>
                    ) : null}
                  </div>
                )
              }

              if (filteredList.length === 0) {
                return (
                  <div className="rounded-[26px] bg-gradient-to-br from-white/95 via-white/90 to-emerald-50/70 p-5 text-center shadow-[0_16px_38px_rgba(96,160,150,0.14)] ring-1 ring-white/90 backdrop-blur">
                    <p className="pg-title text-base text-ink">Nothing here</p>
                    <p className="mt-1 text-xs font-semibold text-ink-soft">No projects match this filter right now.</p>
                    <button type="button" onClick={() => setReminderFilter('needs')} className="mt-3 rounded-full bg-ink px-4 py-2 text-xs font-extrabold text-white active:scale-95">
                      Back to due now
                    </button>
                  </div>
                )
              }

              return <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{filteredList.map(renderRow)}</div>
            })()}
          </div>
        ) : null}


        {/* ═══════════════════════════════════════════════════════════════
            TAB 3: PUBLISHED HISTORY
            ═══════════════════════════════════════════════════════════════ */}
        {activeTab === 'history' ? (
          <div className="mt-5">
            {postsQ.isPending ? (
              <div className="space-y-3">
                <Skeleton className="h-20 w-full rounded-[24px]" />
                <Skeleton className="h-[76px] w-full rounded-[22px]" />
                <Skeleton className="h-[76px] w-full rounded-[22px]" />
              </div>
            ) : postsQ.error ? (
              <ErrorBox message={postsQ.error instanceof Error ? postsQ.error.message : 'Failed to load published history'} />
            ) : publishedEntries.length === 0 ? (
              <div className="pg-glass rounded-[28px] p-8 text-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-lilac text-ink">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 12a9 9 0 1 0 3-6.7" />
                    <path d="M3 4v5h5" />
                    <path d="M12 7v5l3.5 2" />
                  </svg>
                </div>
                <h2 className="pg-title mt-4 text-xl text-ink">Nothing published yet</h2>
                <p className="mx-auto mt-2 max-w-[260px] text-sm font-semibold text-ink-soft">
                  When you publish a post, it will show up here with the project and how long ago it went out.
                </p>
              </div>
            ) : (
              <>
                <div className="pg-glass flex items-center justify-between rounded-[24px] px-4 py-3.5">
                  <div>
                    <p className="pg-title text-lg leading-none text-ink">{publishedEntries.length} published</p>
                    <p className="mt-1 text-[11px] font-bold text-ink-soft">across {usedProjects} project{usedProjects === 1 ? '' : 's'}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] font-bold tracking-wide text-ink-soft uppercase">Latest</p>
                    <p className="mt-0.5 text-sm font-extrabold text-ink">{timeAgo(publishedAt(publishedEntries[0]))}</p>
                  </div>
                </div>

                {groupedHistory.map((section) => (
                  <section key={section.name} className="mt-6">
                    <h2 className="flex items-baseline gap-2 text-[12px] font-extrabold tracking-wide text-ink-soft uppercase">
                      {section.name}
                      <span className="text-[10px] font-bold normal-case">{section.items.length}</span>
                    </h2>
                    <div className="mt-2.5 space-y-2">
                      {section.items.map((post) => {
                        const project = projectById.get(post.project_id)
                        const when = publishedAt(post)
                        return (
                          <Link
                            key={post.id}
                            to={`/posts/${post.id}`}
                            className="pg-glass flex items-center gap-3 rounded-[22px] p-3 transition active:scale-[0.99]"
                          >
                            <ProjectLogo r2Key={project?.logo?.r2_key} name={project?.name ?? 'Project'} />
                            <div className="min-w-0 flex-1">
                              <p className="line-clamp-2 text-[13px] leading-snug font-bold text-ink">
                                {post.title || 'Untitled post'}
                              </p>
                              <p className="mt-0.5 truncate text-[11px] font-bold text-ink-soft">
                                {project?.name ?? 'Project'}
                                {project?.x_username ? ` · @${project.x_username}` : ''}
                              </p>
                            </div>
                            <div className="shrink-0 text-right">
                              <span className="inline-block rounded-full bg-[#e4ebff] px-2 py-0.5 text-[10px] font-extrabold whitespace-nowrap text-[#3f63c8]">
                                {timeAgo(when)}
                              </span>
                              <p className="mt-1 text-[10px] font-bold whitespace-nowrap text-ink-soft">{exactWhen(when)}</p>
                            </div>
                          </Link>
                        )
                      })}
                    </div>
                  </section>
                ))}
              </>
            )}
          </div>
        ) : null}
      </div>

      {/* ── Docked TabBar with Plan active ── */}
      <TabBar active="plan" />
    </div>
  )
}
