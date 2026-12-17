import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type TouchEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { usePosts, type PostListItem } from '../features/posts/api'
import { useProjects } from '../features/projects/api'
import { useAssetUrl } from '../lib/media'
import { ErrorBox, Skeleton } from '../components/ui'
import TabBar from '../components/TabBar'
import {
  CADENCE_INTERVAL_OPTIONS,
  DEFAULT_INTERVAL_DAYS,
  computeCadenceStatus,
  isCadenceEnabled,
  loadCadences,
  loadManualPosts,
  logManualPost,
  removeManualPost,
  saveCadences,
  summarizeReminderStatuses,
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

function exactDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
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

function toDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1, 12)
}

function addDaysToKey(key: string, days: number): string {
  const date = parseDateKey(key)
  date.setDate(date.getDate() + days)
  return toDateKey(date)
}

function relativeDayLabel(key: string, todayKey: string): string {
  if (key === todayKey) return 'Today'
  if (key === addDaysToKey(todayKey, -1)) return 'Yesterday'
  if (key === addDaysToKey(todayKey, 1)) return 'Tomorrow'
  return parseDateKey(key).toLocaleDateString(undefined, { weekday: 'long' })
}

function formatPostTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

function ProjectLogo({ r2Key, name, small }: { r2Key?: string | null; name: string; small?: boolean }) {
  const url = useAssetUrl(r2Key)
  const size = small ? 'h-9 w-9 rounded-[13px] text-xs ring-1 ring-white/90' : 'h-11 w-11 rounded-[14px] text-sm'
  if (!url.data) {
    return (
      <div className={`flex shrink-0 items-center justify-center pg-rem-logo font-display font-semibold text-ink ${size}`}>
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
        className="pg-mini-logo flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[8px] font-black"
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
      className="pg-mini-logo h-4 w-4 shrink-0 rounded-full object-cover"
    />
  )
}

function CalendarChipLogo({ r2Key, name }: { r2Key?: string | null; name: string }) {
  const url = useAssetUrl(r2Key)
  if (!url.data) {
    return (
      <span className="pg-calendar-logo flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-black">
        {name.slice(0, 1).toUpperCase()}
      </span>
    )
  }
  return <img src={url.data} alt="" loading="lazy" className="h-6 w-6 shrink-0 rounded-full object-cover" />
}

function CalendarRowLogo({ r2Key, name }: { r2Key?: string | null; name: string }) {
  const url = useAssetUrl(r2Key)
  if (!url.data) {
    return (
      <span className="pg-calendar-logo flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] text-sm font-black">
        {name.slice(0, 1).toUpperCase()}
      </span>
    )
  }
  return <img src={url.data} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded-[13px] object-cover" />
}

/** Clear due marker: bell pill with count, matching the legend. */
function CalendarDueMarker({ count, overdue }: { count: number; overdue: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pg-cal-due-marker flex h-[18px] shrink-0 items-center gap-px rounded-full px-[3px] text-[9px] leading-none font-black',
        overdue ? 'pg-cal-pill-rose' : 'pg-cal-pill-amber',
      )}
    >
      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" />
        <path d="M10.3 21a2 2 0 0 0 3.4 0" />
      </svg>
      {count}
    </span>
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
  const [calendarProjectFilter, setCalendarProjectFilter] = useState<string>('all')
  const [calendarDirection, setCalendarDirection] = useState<'left' | 'right'>('right')
  const calendarTouchStart = useRef<{ x: number; y: number } | null>(null)
  const calendarSuppressClickUntil = useRef(0)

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

  // Published posts (newest first). No hard cap here: calendar and the
  // per-project "latest post" must see every published post the query
  // returned, or old projects look never-posted. The history list below
  // pages its rendering instead.
  const publishedEntries = useMemo(() => {
    const list = allPosts.filter((p) => p.status === 'published')
    list.sort((a, b) => publishedAt(b).localeCompare(publishedAt(a)))
    return list
  }, [allPosts])
  const [historyShown, setHistoryShown] = useState(100)

  // Approved posts grouped by project. Only approved counts as ready:
  // drafts still need review, so counting them as ready misled users
  // into thinking a post was one tap from publishing.
  const readyPostsByProject = useMemo(() => {
    const map = new Map<string, PostListItem[]>()
    for (const p of allPosts) {
      if (p.status === 'approved' && p.post_type !== 'artwork') {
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
    for (const e of publishedEntries.slice(0, historyShown)) {
      const s = sectionOf(publishedAt(e))
      map.set(s, [...(map.get(s) ?? []), e])
    }
    return SECTIONS.filter((s) => map.has(s)).map((s) => ({ name: s, items: map.get(s)! }))
  }, [publishedEntries, historyShown])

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

  // ── Cadence / Reminders state ──
  const [cadences, setCadences] = useState<Record<string, ProjectCadence>>(loadCadences)

  const updateCadence = (projectId: string, update: Partial<ProjectCadence>) => {
    setCadences((prev) => {
      const current = prev[projectId] ?? { intervalDays: DEFAULT_INTERVAL_DAYS }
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
      const cadence = cadences[project.id] ?? { intervalDays: DEFAULT_INTERVAL_DAYS }
      const latestInfo = latestPostByProject.get(project.id)
      const lastIso = latestInfo?.iso ?? null
      const readyPosts = readyPostsByProject.get(project.id) ?? []

      const { status, statusLabel, daysElapsed, nextDueInDays, lateDays } = computeCadenceStatus(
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
        nextDueInDays,
        lateDays,
      }
    })
  }, [projectsQ.data, cadences, latestPostByProject, readyPostsByProject])

  const reminderCounts = useMemo(
    () => summarizeReminderStatuses(projectStatuses.map((ps) => ps.status)),
    [projectStatuses],
  )
  const plannerLoading = postsQ.isPending || projectsQ.isPending
  const plannerError = postsQ.error ?? projectsQ.error

  // Undo toast for reminder toggles/snoozes: the card can move into a
  // collapsed section the moment you tap, so offer a way back.
  const [undoToast, setUndoToast] = useState<{ message: string; restore: () => void } | null>(null)
  useEffect(() => {
    if (!undoToast) return
    const t = window.setTimeout(() => setUndoToast(null), 6000)
    return () => window.clearTimeout(t)
  }, [undoToast])
  const updateCadenceWithUndo = (projectId: string, projectName: string, message: string, update: Partial<ProjectCadence>) => {
    const previous = cadences[projectId]
    updateCadence(projectId, update)
    setUndoToast({
      message: `${projectName}: ${message}`,
      restore: () => {
        setCadences((prev) => {
          const next = { ...prev }
          if (previous) next[projectId] = previous
          else delete next[projectId]
          saveCadences(next)
          return next
        })
        setUndoToast(null)
      },
    })
  }

  // Reminders filters: Due / Overdue / On track, plus a small All.
  // No duplicate tiles or pills for needs/off/snoozed/quiet: off and
  // snoozed projects only appear collapsed under All.
  type ReminderFilter = 'due' | 'overdue' | 'on_track' | 'all'
  const [reminderFilter, setReminderFilter] = useState<ReminderFilter>('due')
  const [reminderSearch, setReminderSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [menuProject, setMenuProject] = useState<string | null>(null)
  const [expandedProject, setExpandedProject] = useState<string | null>(null)
  const [showQuiet, setShowQuiet] = useState(false)

  const sortedStatuses = useMemo(() => {
    const rank = (st: string) =>
      st === 'overdue' ? 0 : st === 'due' ? 1 : st === 'none' ? 2 : st === 'on_track' ? 3 : st === 'snoozed' ? 4 : 5
    return [...projectStatuses].sort((a, b) => {
      const r = rank(a.status) - rank(b.status)
      if (r !== 0) return r
      if (a.status === 'overdue' && b.lateDays !== a.lateDays) return b.lateDays - a.lateDays
      if (a.status === 'on_track') {
        const nextA = a.nextDueInDays ?? Number.MAX_SAFE_INTEGER
        const nextB = b.nextDueInDays ?? Number.MAX_SAFE_INTEGER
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

  // Due includes never-posted (first post is due now; its row pill
  // still says "Never posted" so the status stays clear).
  const dueList = searchedStatuses.filter((ps) => ps.status === 'due' || ps.status === 'none')
  const overdueList = searchedStatuses.filter((ps) => ps.status === 'overdue')
  const onTrackList = searchedStatuses.filter((ps) => ps.status === 'on_track')
  const quietList = searchedStatuses.filter((ps) => ps.status === 'off' || ps.status === 'snoozed')

  const [filterTouched, setFilterTouched] = useState(false)
  useEffect(() => {
    if (!filterTouched && !plannerLoading && reminderCounts.overdue > 0) {
      setReminderFilter('overdue')
    }
    // Only the first loaded counts decide the opening filter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plannerLoading])

  const todayKey = toDateKey(new Date())

  // ── Calendar derived data ──
  // One filter drives the grid, month stats, due markers and the
  // selected day, so every number on the calendar agrees.
  const calendarProjects = projectsQ.data ?? []
  const matchesCalendarProject = (projectId: string) =>
    calendarProjectFilter === 'all' || calendarProjectFilter === projectId
  const filteredProjectStatuses = projectStatuses.filter((ps) => matchesCalendarProject(ps.project.id))

  const filteredPostsByDateKey = useMemo(() => {
    const map = new Map<string, PostListItem[]>()
    for (const [key, posts] of postsByDateKey) {
      const filtered = posts.filter((post) => matchesCalendarProject(post.project_id))
      if (filtered.length) map.set(key, filtered)
    }
    return map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postsByDateKey, calendarProjectFilter])

  const filteredManualByDateKey = useMemo(() => {
    const map = new Map<string, ManualPostLog[]>()
    for (const [key, logs] of manualByDateKey) {
      const filtered = logs.filter((log) => matchesCalendarProject(log.projectId))
      if (filtered.length) map.set(key, filtered)
    }
    return map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualByDateKey, calendarProjectFilter])

  // Only the weeks the month needs (35 or 42 cells): adjacent days
  // stay visible and selectable, without a blank sixth week.
  const calendarGrid = useMemo(() => {
    const year = calDate.getFullYear()
    const month = calDate.getMonth()
    const first = new Date(year, month, 1)
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const cellCount = Math.ceil((first.getDay() + daysInMonth) / 7) * 7
    const start = new Date(year, month, 1 - first.getDay())
    return Array.from({ length: cellCount }, (_, index) => {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
      const dateKey = toDateKey(date)
      return {
        day: date.getDate(),
        dateKey,
        isToday: dateKey === todayKey,
        inMonth: date.getMonth() === month,
      }
    })
  }, [calDate, todayKey])

  type CalendarDueEntry = {
    ps: (typeof projectStatuses)[number]
    kind: 'overdue' | 'due' | 'none' | 'on_track' | 'snoozed'
  }
  const dueByDateKey = useMemo(() => {
    const map = new Map<string, CalendarDueEntry[]>()
    const add = (key: string, entry: CalendarDueEntry) => map.set(key, [...(map.get(key) ?? []), entry])
    for (const ps of filteredProjectStatuses) {
      if (ps.status === 'off') continue
      if (ps.status === 'overdue' || ps.status === 'due' || ps.status === 'none') {
        add(todayKey, { ps, kind: ps.status })
      } else if (ps.status === 'on_track' && ps.nextDueInDays != null) {
        add(addDaysToKey(todayKey, ps.nextDueInDays), { ps, kind: 'on_track' })
      } else if (ps.status === 'snoozed' && ps.cadence.snoozeUntil) {
        add(toDateKey(new Date(ps.cadence.snoozeUntil)), { ps, kind: 'snoozed' })
      }
    }
    return map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredProjectStatuses, todayKey])

  const calendarMonthKey = `${calDate.getFullYear()}-${String(calDate.getMonth() + 1).padStart(2, '0')}`
  const calendarMonthStats = useMemo(() => {
    let posted = 0
    const activeDays = new Set<string>()
    for (const [key, posts] of filteredPostsByDateKey) {
      if (!key.startsWith(calendarMonthKey)) continue
      posted += posts.length
      activeDays.add(key)
    }
    for (const [key, logs] of filteredManualByDateKey) {
      if (!key.startsWith(calendarMonthKey)) continue
      posted += logs.length
      activeDays.add(key)
    }
    let due = 0
    for (const [key, entries] of dueByDateKey) {
      if (key.startsWith(calendarMonthKey)) due += entries.length
    }
    const allActive = new Set([...filteredPostsByDateKey.keys(), ...filteredManualByDateKey.keys()])
    let cursor = allActive.has(todayKey) ? todayKey : addDaysToKey(todayKey, -1)
    let streak = 0
    while (allActive.has(cursor)) {
      streak += 1
      cursor = addDaysToKey(cursor, -1)
    }
    return { posted, activeDays: activeDays.size, due, streak }
  }, [filteredPostsByDateKey, filteredManualByDateKey, dueByDateKey, calendarMonthKey, todayKey])

  const selectedDayPosts = filteredPostsByDateKey.get(selectedDateKey) ?? []
  const selectedDayManuals = filteredManualByDateKey.get(selectedDateKey) ?? []
  const selectedDueEntries = dueByDateKey.get(selectedDateKey) ?? []
  const selectedIsFuture = selectedDateKey > todayKey
  const selectedTimeline = [
    ...selectedDayPosts.map((post) => ({
      kind: 'post' as const,
      id: post.id,
      iso: publishedAt(post),
      post,
    })),
    ...selectedDayManuals.map((log) => ({
      kind: 'manual' as const,
      id: log.id,
      iso: log.publishedAt,
      log,
    })),
  ].sort((a, b) => a.iso.localeCompare(b.iso))

  const calendarLogProjects =
    calendarProjectFilter === 'all'
      ? calendarProjects
      : calendarProjects.filter((project) => project.id === calendarProjectFilter)
  const effectiveCalendarLogProject = calendarLogProjects.some((project) => project.id === calendarLogProject)
    ? calendarLogProject
    : (calendarLogProjects[0]?.id ?? '')

  const goCalendarMonth = (delta: number) => {
    setCalendarDirection(delta > 0 ? 'right' : 'left')
    setCalDate((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1))
  }
  const goCalendarToday = () => {
    const now = new Date()
    setCalendarDirection(now.getTime() >= calDate.getTime() ? 'right' : 'left')
    setCalDate(new Date(now.getFullYear(), now.getMonth(), 1))
    setSelectedDateKey(todayKey)
  }
  const selectCalendarDate = (dateKey: string) => {
    if (Date.now() < calendarSuppressClickUntil.current) return
    const date = parseDateKey(dateKey)
    if (date.getMonth() !== calDate.getMonth() || date.getFullYear() !== calDate.getFullYear()) {
      setCalendarDirection(date.getTime() > calDate.getTime() ? 'right' : 'left')
      setCalDate(new Date(date.getFullYear(), date.getMonth(), 1))
    }
    setSelectedDateKey(dateKey)
  }
  const onCalendarTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('input, [data-calendar-no-swipe]')) return
    const touch = event.touches[0]
    if (touch) calendarTouchStart.current = { x: touch.clientX, y: touch.clientY }
  }
  const onCalendarTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = calendarTouchStart.current
    const touch = event.changedTouches[0]
    calendarTouchStart.current = null
    if (!start || !touch) return
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      calendarSuppressClickUntil.current = Date.now() + 350
      goCalendarMonth(dx < 0 ? 1 : -1)
    }
  }
  const onCalendarKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).tagName === 'INPUT') return
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      goCalendarMonth(-1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      goCalendarMonth(1)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      selectCalendarDate(addDaysToKey(selectedDateKey, event.key === 'ArrowUp' ? -7 : 7))
    }
  }
  const calendarDueLabel = (entry: CalendarDueEntry): string => {
    if (entry.kind === 'overdue') return `Overdue ${entry.ps.lateDays}d`
    if (entry.kind === 'none') return 'First post due'
    if (entry.kind === 'due') return 'Due today'
    if (entry.kind === 'snoozed') return 'Reminder returns'
    return `Due ${parseDateKey(selectedDateKey).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
  }

  return (
    <div className="pg-shell">
      <div className="mx-auto max-w-[1060px] px-3 pt-3 pb-[calc(132px+env(safe-area-inset-bottom))] sm:px-4">
        {/* ── Top Header ── */}
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              aria-label="Back to projects"
              onClick={() => navigate('/dashboard')}
              className="pg-glass flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink transition active:scale-95"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <div>
              <h1 className="pg-title text-lg leading-none text-ink">Planner & History</h1>
              {activeTab !== 'reminders' ? (
                <p className="mt-1 text-[11px] font-bold text-ink-soft">Plan posts & published history</p>
              ) : null}
            </div>
          </div>
        </header>

        {/* ── 3 Main Segmented Tabs ── */}
        <div className="pg-glass mt-3 flex max-w-[520px] gap-1 rounded-full p-1 shadow-sm" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'calendar'}
            onClick={() => setActiveTab('calendar')}
            className={cn(
              'flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-extrabold transition active:scale-95',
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
              'relative flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-extrabold transition active:scale-95',
              activeTab === 'reminders' ? 'bg-ink text-white shadow' : 'text-ink-soft hover:text-ink',
            )}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            Reminders
            {!plannerLoading && reminderCounts.needs > 0 ? (
              <span className="flex h-2 w-2 rounded-full bg-amber-500" />
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            onClick={() => setActiveTab('history')}
            className={cn(
              'flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-extrabold transition active:scale-95',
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
          <div className="pg-calendar mt-2.5 grid items-start gap-2.5 lg:grid-cols-[minmax(0,1fr)_380px]">
            {/* One calendar surface: month, filters, stats and grid. */}
            <section
              aria-label="Calendar. Swipe or use arrow keys to change month."
              tabIndex={0}
              onTouchStart={onCalendarTouchStart}
              onTouchEnd={onCalendarTouchEnd}
              onKeyDown={onCalendarKeyDown}
              className="pg-cal-surface min-w-0 rounded-[26px] p-3 outline-none sm:p-4"
            >
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="pg-cal-month-jump relative inline-flex max-w-full items-center gap-1 rounded-full pr-1">
                    <h2 className="pg-title truncate text-[21px] leading-tight text-ink">
                      {calDate.toLocaleString(undefined, { month: 'long', year: 'numeric' })}
                    </h2>
                    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-soft"><path d="m6 9 6 6 6-6" /></svg>
                    <label className="sr-only" htmlFor="postgen-calendar-month">Jump to month</label>
                    <input
                      id="postgen-calendar-month"
                      type="month"
                      aria-label="Jump to month"
                      value={calendarMonthKey}
                      onChange={(event) => {
                        const [year, month] = event.target.value.split('-').map(Number)
                        if (!year || !month) return
                        const target = new Date(year, month - 1, 1)
                        setCalendarDirection(target.getTime() >= calDate.getTime() ? 'right' : 'left')
                        setCalDate(target)
                        setSelectedDateKey(
                          year === new Date().getFullYear() && month === new Date().getMonth() + 1
                            ? todayKey
                            : toDateKey(target),
                        )
                      }}
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                  </div>
                  <p className="mt-0.5 truncate text-[11px] font-bold text-ink-soft" aria-live="polite">
                    {plannerLoading
                      ? 'Loading your month'
                      : `${calendarMonthStats.posted} posted · ${calendarMonthStats.activeDays} active ${calendarMonthStats.activeDays === 1 ? 'day' : 'days'} · ${calendarMonthStats.streak} day streak`}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={() => goCalendarMonth(-1)}
                  className="pg-cal-control flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-95"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
                </button>
                <button
                  type="button"
                  aria-label="Next month"
                  onClick={() => goCalendarMonth(1)}
                  className="pg-cal-control flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-95"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6" /></svg>
                </button>
              </div>

              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={goCalendarToday}
                  className="pg-cal-control min-h-11 shrink-0 rounded-full px-3.5 text-xs font-extrabold transition active:scale-95"
                >
                  Today
                </button>
                {calendarMonthStats.due > 0 ? (
                  <span className="pg-cal-pill-amber ml-auto shrink-0 rounded-full px-2.5 py-1.5 text-[11px] font-extrabold">
                    {calendarMonthStats.due} due this month
                  </span>
                ) : null}
              </div>

              <div data-calendar-no-swipe className="pg-scroll pg-cal-filter-scroll -mx-1 mt-1.5 flex gap-1.5 overflow-x-auto px-1 pb-1" aria-label="Filter calendar by project">
                <button
                  type="button"
                  aria-pressed={calendarProjectFilter === 'all'}
                  onClick={() => setCalendarProjectFilter('all')}
                  className={cn(
                    'flex min-h-11 shrink-0 items-center gap-2 rounded-full py-1.5 pr-3.5 pl-2 text-xs font-extrabold transition active:scale-95',
                    calendarProjectFilter === 'all' ? 'pg-cal-chip-active' : 'pg-cal-chip',
                  )}
                >
                  <span className="pg-calendar-logo flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-black">All</span>
                  All projects
                </button>
                {calendarProjects.map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    aria-pressed={calendarProjectFilter === project.id}
                    onClick={() => setCalendarProjectFilter(project.id)}
                    className={cn(
                      'flex min-h-11 shrink-0 items-center gap-2 rounded-full py-1.5 pr-3.5 pl-1.5 text-xs font-extrabold transition active:scale-95',
                      calendarProjectFilter === project.id ? 'pg-cal-chip-active' : 'pg-cal-chip',
                    )}
                  >
                    <CalendarChipLogo r2Key={project.logo?.r2_key} name={project.name} />
                    {project.name}
                  </button>
                ))}
                <span aria-hidden="true" className="w-7 shrink-0" />
              </div>

              <div className="mt-1 grid grid-cols-7" aria-hidden="true">
                {WEEKDAYS.map((day) => (
                  <span key={day} className="py-0.5 text-center text-[10px] font-extrabold tracking-[0.08em] text-ink-soft uppercase">
                    {day}
                  </span>
                ))}
              </div>

              <div
                key={calendarMonthKey}
                data-direction={calendarDirection}
                className="pg-calendar-month grid grid-cols-7 gap-1"
                aria-label={calDate.toLocaleString(undefined, { month: 'long', year: 'numeric' })}
              >
                {calendarGrid.map((cell) => {
                  const postList = filteredPostsByDateKey.get(cell.dateKey) ?? []
                  const manualList = filteredManualByDateKey.get(cell.dateKey) ?? []
                  const dueList = dueByDateKey.get(cell.dateKey) ?? []
                  const totalPosts = postList.length + manualList.length
                  const projectIds = Array.from(
                    new Set([...postList.map((post) => post.project_id), ...manualList.map((log) => log.projectId)]),
                  )
                  const isSelected = selectedDateKey === cell.dateKey
                  const dateLabel = parseDateKey(cell.dateKey).toLocaleDateString(undefined, {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })
                  const ariaLabel = [
                    dateLabel,
                    cell.isToday ? 'today' : null,
                    totalPosts ? `${totalPosts} ${totalPosts === 1 ? 'post' : 'posts'}` : 'no posts',
                    dueList.length ? `${dueList.length} ${dueList.length === 1 ? 'project' : 'projects'} due` : null,
                  ].filter(Boolean).join(', ')

                  return (
                    <button
                      key={cell.dateKey}
                      type="button"
                      aria-label={ariaLabel}
                      aria-pressed={isSelected}
                      onClick={() => selectCalendarDate(cell.dateKey)}
                      className={cn(
                        'pg-cal-cell relative flex min-h-[52px] min-w-0 flex-col justify-between gap-0.5 rounded-[14px] p-1 text-left transition active:scale-[0.97] sm:min-h-[60px] sm:p-1.5',
                        isSelected && 'pg-cal-cell-selected',
                        !cell.inMonth && !isSelected && 'pg-cal-cell-adjacent',
                      )}
                    >
                      <span className="flex w-full items-start justify-between gap-1">
                        <span
                          className={cn(
                            'flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[12px] leading-none font-extrabold',
                            cell.isToday && !isSelected && 'pg-cal-today-date',
                            cell.isToday && isSelected && 'pg-cal-selected-today-date',
                          )}
                        >
                          {cell.day}
                        </span>
                        {totalPosts > 1 ? (
                          <span className="pg-cal-count rounded-full px-1.5 py-0.5 text-[9px] leading-none font-black">
                            {totalPosts}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex min-h-4 w-full items-end justify-between gap-0.5">
                        {projectIds.length ? (
                          <span className="flex min-w-0 items-center">
                            {projectIds.slice(0, dueList.length ? 1 : 3).map((projectId, index) => {
                              const project = projectById.get(projectId)
                              return (
                                <span key={projectId} className={index ? '-ml-1.5' : ''}>
                                  <MiniProjectLogo r2Key={project?.logo?.r2_key} name={project?.name ?? 'P'} />
                                </span>
                              )
                            })}
                            {!dueList.length && projectIds.length > 3 ? (
                              <span className="ml-1 text-[9px] leading-none font-black opacity-80">+{projectIds.length - 3}</span>
                            ) : null}
                          </span>
                        ) : (
                          <span />
                        )}
                        {dueList.length ? (
                          <CalendarDueMarker
                            count={dueList.length}
                            overdue={dueList.some((entry) => entry.kind === 'overdue')}
                          />
                        ) : null}
                      </span>
                    </button>
                  )
                })}
              </div>
              <p className="mt-1.5 flex items-center gap-3 px-1 text-[10px] font-bold text-ink-soft">
                <span className="flex items-center gap-1.5"><CalendarDueMarker count={1} overdue={false} /> Due</span>
                <span className="flex items-center gap-1.5"><CalendarDueMarker count={1} overdue /> Overdue</span>
                <span className="ml-auto hidden sm:inline">Swipe or arrow keys</span>
              </p>
            </section>

            {/* Selected day: due first, then one clean timeline. */}
            <aside className="pg-cal-surface min-w-0 rounded-[26px] p-3 sm:p-4 lg:sticky lg:top-4" aria-label="Selected day">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
                    {relativeDayLabel(selectedDateKey, todayKey)}
                  </p>
                  <h3 className="pg-title mt-0.5 truncate text-[19px] leading-tight text-ink">
                    {parseDateKey(selectedDateKey).toLocaleDateString(undefined, {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </h3>
                </div>
                <span className="pg-cal-soft shrink-0 rounded-full px-2.5 py-1.5 text-[11px] font-extrabold text-ink">
                  {selectedTimeline.length} {selectedTimeline.length === 1 ? 'post' : 'posts'}
                </span>
              </div>

              {selectedDueEntries.length ? (
                <div className="mt-2.5 space-y-1.5" aria-label="Due projects">
                  {selectedDueEntries.map((entry) => {
                    const hasReadyPosts = entry.ps.readyPosts.length > 0
                    return (
                      <div key={entry.ps.project.id} className="pg-cal-soft flex min-h-11 items-center gap-2.5 rounded-[16px] p-2">
                        <CalendarChipLogo r2Key={entry.ps.project.logo?.r2_key} name={entry.ps.project.name} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-extrabold text-ink">{entry.ps.project.name}</p>
                          <p className="truncate text-[10px] font-bold text-ink-soft">
                            {calendarDueLabel(entry)} · {entry.ps.readyPosts.length} ready
                          </p>
                        </div>
                        <Link
                          to={hasReadyPosts ? `/projects/${entry.ps.project.id}?status=approved` : `/projects/${entry.ps.project.id}`}
                          className="pg-cal-primary flex min-h-11 shrink-0 items-center rounded-full px-3.5 text-xs font-extrabold transition active:scale-95"
                        >
                          {hasReadyPosts ? 'Post' : 'Open'}
                        </Link>
                      </div>
                    )
                  })}
                </div>
              ) : null}

              {plannerLoading ? (
                <div className="mt-3 space-y-2" aria-label="Loading posts">
                  <Skeleton className="h-14 w-full rounded-[16px]" />
                  <Skeleton className="h-14 w-full rounded-[16px]" />
                </div>
              ) : plannerError ? (
                <div className="mt-3">
                  <ErrorBox message="Could not load your posts, so this day may be incomplete." />
                  <button
                    type="button"
                    onClick={() => { void postsQ.refetch(); void projectsQ.refetch() }}
                    className="pg-cal-primary mt-2 min-h-11 rounded-full px-4 text-xs font-extrabold active:scale-95"
                  >
                    Retry
                  </button>
                </div>
              ) : selectedTimeline.length === 0 ? (
                <div className="pg-cal-soft mt-2.5 rounded-[18px] px-4 py-4 text-center">
                  <p className="text-sm font-extrabold text-ink">
                    {selectedIsFuture
                      ? 'Nothing planned here yet'
                      : selectedDateKey === todayKey
                        ? 'No posts yet today'
                        : 'No posts on this day'}
                  </p>
                  <p className="mx-auto mt-1 max-w-[280px] text-[11px] leading-relaxed font-semibold text-ink-soft">
                    {selectedIsFuture
                      ? 'This day is still ahead. Due projects are shown above.'
                      : selectedDueEntries.length
                        ? 'A project above is ready when you are.'
                        : 'Posted outside PostGen? Log it below and your streak stays true.'}
                  </p>
                </div>
              ) : (
                <ol className="mt-2.5 space-y-1.5" aria-label="Posts on selected day">
                  {selectedTimeline.map((item) => {
                    if (item.kind === 'post') {
                      const project = projectById.get(item.post.project_id)
                      return (
                        <li key={item.id}>
                          <Link
                            to={`/posts/${item.post.id}`}
                            className="pg-cal-row flex min-h-11 items-center gap-2.5 rounded-[16px] p-2 transition active:scale-[0.99]"
                          >
                            <span className="w-[52px] shrink-0 text-right text-[10px] font-extrabold text-ink-soft">
                              {formatPostTime(item.iso)}
                            </span>
                            <CalendarRowLogo r2Key={project?.logo?.r2_key} name={project?.name ?? 'Project'} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-extrabold text-ink">{item.post.title || 'Untitled post'}</span>
                              <span className="block truncate text-[10px] font-bold text-ink-soft">{project?.name ?? 'Project'}</span>
                            </span>
                            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-soft"><path d="M9 18l6-6-6-6" /></svg>
                          </Link>
                        </li>
                      )
                    }
                    const project = projectById.get(item.log.projectId)
                    return (
                      <li key={item.id} className="pg-cal-row flex min-h-11 items-center gap-2.5 rounded-[16px] p-2">
                        <span className="w-[52px] shrink-0 text-right text-[10px] font-extrabold text-ink-soft">
                          {formatPostTime(item.iso)}
                        </span>
                        <CalendarRowLogo r2Key={project?.logo?.r2_key} name={project?.name ?? 'Project'} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-extrabold text-ink">{item.log.note || 'External post on X'}</span>
                          <span className="block truncate text-[10px] font-bold text-ink-soft">{project?.name ?? 'Project'} · Logged manually</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => removeManualPost(item.log.id)}
                          aria-label={`Remove manual log for ${project?.name ?? 'project'}`}
                          className="pg-cal-pill-rose min-h-11 shrink-0 rounded-full px-3 text-[11px] font-extrabold transition active:scale-95"
                        >
                          Remove
                        </button>
                      </li>
                    )
                  })}
                </ol>
              )}

              <div className="pg-cal-divider mt-3 border-t pt-2.5">
                <p className="text-[10px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
                  Posted outside PostGen?
                </p>
                {calendarLogProjects.length ? (
                  <>
                    <div
                      className={cn(
                        'mt-2 grid gap-1.5',
                        calendarLogProjects.length === 1
                          ? 'grid-cols-1'
                          : calendarLogProjects.length === 2
                            ? 'grid-cols-2'
                            : 'grid-cols-3',
                      )}
                      aria-label="Choose project to log"
                    >
                      {calendarLogProjects.map((project) => (
                        <button
                          key={project.id}
                          type="button"
                          disabled={selectedIsFuture}
                          aria-pressed={effectiveCalendarLogProject === project.id}
                          onClick={() => setCalendarLogProject(project.id)}
                          className={cn(
                            'flex min-h-11 min-w-0 items-center gap-1.5 rounded-full py-1.5 pr-2 pl-1.5 text-[11px] font-extrabold transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-45',
                            effectiveCalendarLogProject === project.id ? 'pg-cal-chip-active' : 'pg-cal-chip',
                          )}
                        >
                          <CalendarChipLogo r2Key={project.logo?.r2_key} name={project.name} />
                          <span className="min-w-0 truncate">{project.name}</span>
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={selectedIsFuture || !effectiveCalendarLogProject}
                      onClick={() => {
                        if (effectiveCalendarLogProject) logManualPost(effectiveCalendarLogProject, selectedDateKey)
                      }}
                      className="pg-cal-primary mt-2 min-h-11 w-full rounded-full px-4 text-xs font-extrabold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      Log post for this day
                    </button>
                    <p className="mt-1.5 text-center text-[10px] font-semibold text-ink-soft">
                      {selectedIsFuture ? 'Future days cannot be logged yet.' : 'One tap keeps reminders and streaks correct.'}
                    </p>
                  </>
                ) : (
                  <p className="mt-1.5 text-[11px] font-semibold text-ink-soft">Add a project first, then log outside posts here.</p>
                )}
              </div>
            </aside>
          </div>
        ) : null}

        {/* ═══════════════════════════════════════════════════════════════
            TAB 2: REMINDERS & CADENCE PLANNER
            ═══════════════════════════════════════════════════════════════ */}
        {activeTab === 'reminders' ? (
          <div className="pg-reminders relative isolate mt-2.5 space-y-2.5">
            {/* One slim header: title, search icon, Due / Overdue /
                On track filters plus a small All. No tiles, no
                duplicate pills. Quiet projects live under All. */}
            <div className="sticky top-2 z-20 pg-rem-sticky rounded-[20px] px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="pg-title text-[17px] leading-tight text-ink">Reminders</p>
                  <p className="truncate text-[11px] font-semibold text-ink-soft">
                    Posted on X outside PostGen? Tap ⋯ then Mark posted.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={searchOpen ? 'Close search' : 'Search projects'}
                  aria-expanded={searchOpen}
                  onClick={() => {
                    setSearchOpen(!searchOpen)
                    if (searchOpen) setReminderSearch('')
                  }}
                  className={cn(
                    'flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-95',
                    searchOpen ? 'bg-ink text-white' : 'pg-rem-option',
                  )}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                </button>
              </div>
              {searchOpen ? (
                <input
                  autoFocus
                  value={reminderSearch}
                  onChange={(e) => setReminderSearch(e.target.value)}
                  placeholder="Search projects"
                  aria-label="Search projects"
                  className="pg-rem-search mt-2 min-h-11 w-full rounded-full px-4 text-xs font-bold outline-none"
                />
              ) : null}
              <div className="pg-rem-panel mt-2 flex gap-1 rounded-full p-1" role="tablist" aria-label="Reminder filter">
                {[
                  { key: 'due' as ReminderFilter, label: 'Due', count: reminderCounts.due + reminderCounts.none, small: false },
                  { key: 'overdue' as ReminderFilter, label: 'Overdue', count: reminderCounts.overdue, small: false },
                  { key: 'on_track' as ReminderFilter, label: 'On track', count: reminderCounts.onTrack, small: false },
                  { key: 'all' as ReminderFilter, label: 'All', count: reminderCounts.total, small: true },
                ].map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    role="tab"
                    aria-selected={reminderFilter === f.key}
                    onClick={() => { setFilterTouched(true); setReminderFilter(f.key) }}
                    className={cn(
                      'flex min-h-11 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-extrabold whitespace-nowrap transition active:scale-95',
                      f.small ? 'flex-none px-3' : 'flex-1',
                      reminderFilter === f.key ? 'bg-ink text-white shadow' : 'text-ink-soft hover:text-ink',
                    )}
                  >
                    {f.label}
                    <span className={cn('rounded-full px-1.5 py-px text-[10px] leading-tight font-extrabold', reminderFilter === f.key ? 'bg-white/20 text-white' : 'pg-rem-chip-count')}>
                      {plannerLoading ? '…' : f.count}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {plannerLoading ? (
              <div className="space-y-2" aria-label="Loading reminders">
                <Skeleton className="h-[76px] w-full rounded-[20px]" />
                <Skeleton className="h-[76px] w-full rounded-[20px]" />
                <Skeleton className="h-[76px] w-full rounded-[20px]" />
                <p className="px-1 text-xs font-semibold text-ink-soft">Loading your projects and posts…</p>
              </div>
            ) : plannerError ? (
              <div className="pg-rem-empty rounded-[20px] p-5 text-center">
                <p className="pg-title text-base text-ink">Could not load reminders</p>
                <p className="mx-auto mt-1 max-w-[300px] text-xs font-semibold text-ink-soft">
                  Your due list may be incomplete, so nothing is marked all clear.
                </p>
                <button
                  type="button"
                  onClick={() => { void postsQ.refetch(); void projectsQ.refetch() }}
                  className="mt-3 min-h-11 rounded-full bg-ink px-4 text-xs font-extrabold text-white active:scale-95"
                >
                  Retry
                </button>
              </div>
            ) : (() => {
              const renderRow = (ps: (typeof sortedStatuses)[number]) => {
                const { project, cadence, status, readyPosts, latestInfo } = ps
                const remindersOn = isCadenceEnabled(cadence)
                const expanded = expandedProject === project.id
                const late = ps.lateDays
                const nextIn = ps.nextDueInDays ?? 0
                const snoozeDate = cadence.snoozeUntil
                  ? new Date(cadence.snoozeUntil).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
                  : null
                const pill =
                  status === 'overdue'
                    ? { text: `Overdue ${late}d`, tone: 'pg-rem-pill-rose', dot: 'bg-rose-400' }
                    : status === 'due'
                      ? { text: 'Due today', tone: 'pg-rem-pill-amber', dot: 'bg-amber-400' }
                      : status === 'none'
                        ? { text: 'Never posted', tone: 'pg-rem-pill-quiet', dot: 'bg-slate-300' }
                        : status === 'on_track'
                          ? { text: nextIn === 1 ? 'Due tomorrow' : `On track · ${nextIn}d`, tone: 'pg-rem-pill-green', dot: 'bg-emerald-400' }
                          : status === 'snoozed'
                            ? { text: `Snoozed to ${snoozeDate}`, tone: 'pg-rem-pill-quiet', dot: 'bg-slate-300' }
                            : { text: 'Off', tone: 'pg-rem-pill-quiet', dot: 'bg-slate-300' }
                const agoText =
                  ps.daysSince === null
                    ? null
                    : ps.daysSince === 0
                      ? 'today'
                      : ps.daysSince === 1
                        ? 'yesterday'
                        : `${ps.daysSince}d ago`
                const lastText = latestInfo ? `Last ${exactDate(latestInfo.iso)} · ${agoText}` : 'No post yet'
                const approvedText =
                  readyPosts.length > 0
                    ? `${readyPosts.length} approved ready`
                    : 'No approved ready'
                const isLoggedToday = latestInfo?.isManual && latestInfo?.dateKey === todayKey
                const menuOpen = menuProject === project.id

                return (
                  <div key={project.id} className={cn('pg-rem-card relative rounded-[20px] px-3 py-2.5 transition', (status === 'off' || status === 'snoozed') && 'opacity-80', expanded && 'sm:col-span-2 xl:col-span-3')}>
                    <div className="flex items-center gap-2.5">
                      <ProjectLogo small r2Key={project.logo?.r2_key} name={project.name} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] leading-tight font-extrabold tracking-[-0.01em] text-ink">
                          {project.name}
                        </p>
                        <p className="mt-1 flex min-w-0 items-center gap-1.5 text-[10.5px] leading-tight font-semibold text-ink-soft">
                          <span className={cn('flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px] font-extrabold whitespace-nowrap', pill.tone)}>
                            <span className={cn('h-1.5 w-1.5 rounded-full', pill.dot)} />
                            {pill.text}
                          </span>
                          <span className="truncate">{lastText}</span>
                        </p>
                        <p className="mt-1 truncate text-[10.5px] leading-tight font-semibold text-ink-soft">
                          {approvedText} · every {cadence.intervalDays}d
                        </p>
                      </div>
                      <Link
                        to={readyPosts.length > 0 ? `/projects/${project.id}?status=approved` : `/projects/${project.id}`}
                        className="pg-rem-btn-primary inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-[12px] font-extrabold whitespace-nowrap transition hover:brightness-110 active:scale-95"
                      >
                        Post
                      </Link>
                      <div className="relative shrink-0">
                        <button
                          type="button"
                          aria-haspopup="menu"
                          aria-expanded={menuOpen}
                          aria-label={`More actions for ${project.name}`}
                          onClick={() => setMenuProject(menuOpen ? null : project.id)}
                          className={cn('flex h-11 w-11 items-center justify-center rounded-full text-base font-extrabold transition active:scale-95', menuOpen ? 'bg-ink text-white' : 'pg-rem-option')}
                        >
                          ⋯
                        </button>
                        {menuOpen ? (
                          <div role="menu" className="pg-rem-card absolute top-12 right-0 z-30 w-52 rounded-[16px] p-1.5 shadow-lg">
                            {!isLoggedToday ? (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  logManualPost(project.id, todayKey)
                                  setMenuProject(null)
                                }}
                                className="flex min-h-11 w-full items-center rounded-[12px] px-3 text-left text-xs font-extrabold text-ink transition hover:bg-black/5 active:scale-[0.99] dark:hover:bg-white/10"
                              >
                                Mark posted today
                              </button>
                            ) : (
                              <p className="flex min-h-11 items-center px-3 text-xs font-extrabold text-ink-soft">
                                Logged as posted today
                              </p>
                            )}
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMenuProject(null)
                                setExpandedProject(project.id)
                                setCustomDateOpen(project.id)
                              }}
                              className="flex min-h-11 w-full items-center rounded-[12px] px-3 text-left text-xs font-extrabold text-ink transition hover:bg-black/5 active:scale-[0.99] dark:hover:bg-white/10"
                            >
                              Mark posted, other date
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMenuProject(null)
                                setExpandedProject(expanded ? null : project.id)
                              }}
                              className="flex min-h-11 w-full items-center rounded-[12px] px-3 text-left text-xs font-extrabold text-ink transition hover:bg-black/5 active:scale-[0.99] dark:hover:bg-white/10"
                            >
                              Reminder settings
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                    {expanded ? (
                      <div className="pg-rem-divider mt-3 grid gap-3 pt-3 sm:grid-cols-2">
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
                              updateCadenceWithUndo(
                                project.id,
                                project.name,
                                remindersOn ? 'reminders off' : 'reminders on',
                                {
                                  enabled: !remindersOn,
                                  snoozeUntil: remindersOn ? cadence.snoozeUntil : null,
                                },
                              )
                            }
                            className={cn('relative h-11 w-16 shrink-0 rounded-full transition active:scale-95', remindersOn ? 'bg-ink' : 'bg-ink-soft/30')}
                          >
                            <span className={cn('absolute top-1.5 h-8 w-8 rounded-full bg-white shadow transition-all', remindersOn ? 'left-[26px]' : 'left-1.5')} />
                            <span className={cn('absolute inset-y-0 flex items-center text-[9px] font-extrabold', remindersOn ? 'left-2 text-white' : 'right-1.5 text-ink-soft')}>
                              {remindersOn ? 'ON' : 'OFF'}
                            </span>
                          </button>
                        </div>

                        <div>
                          <p className="text-[10px] font-extrabold tracking-wider text-ink-soft uppercase">Post every</p>
                          <p className="mt-1 text-[11px] font-semibold text-ink-soft">
                            {remindersOn
                              ? `Due ${cadence.intervalDays}d after your last post. Nothing else changes it.`
                              : 'Turn reminders on to change the schedule.'}
                          </p>
                          <div className="mt-1.5 flex gap-1.5">
                            {CADENCE_INTERVAL_OPTIONS.map((days) => (
                              <button
                                key={days}
                                type="button"
                                disabled={!remindersOn}
                                onClick={() => updateCadence(project.id, { intervalDays: days })}
                                className={cn(
                                  'min-h-11 flex-1 rounded-xl text-xs font-extrabold transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-35',
                                  cadence.intervalDays === days ? 'bg-ink text-white shadow-sm' : 'pg-rem-option',
                                )}
                              >
                                {days}d
                              </button>
                            ))}
                          </div>
                        </div>

                        {remindersOn ? (
                          status === 'snoozed' ? (
                            <button
                              type="button"
                              onClick={() => updateCadenceWithUndo(project.id, project.name, 'snooze ended', { snoozeUntil: null })}
                              className="min-h-11 w-full rounded-[12px] bg-ink text-center text-xs font-extrabold text-white transition active:scale-95"
                            >
                              End snooze now
                            </button>
                          ) : (
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => updateCadenceWithUndo(project.id, project.name, 'snoozed 1 day', { snoozeUntil: new Date(Date.now() + 86400000).toISOString() })}
                                className="pg-rem-option min-h-11 flex-1 rounded-full text-center text-xs font-extrabold transition active:scale-95"
                              >
                                Snooze 1 day
                              </button>
                              <button
                                type="button"
                                onClick={() => updateCadenceWithUndo(project.id, project.name, 'snoozed 1 week', { snoozeUntil: new Date(Date.now() + 7 * 86400000).toISOString() })}
                                className="pg-rem-option min-h-11 flex-1 rounded-full text-center text-xs font-extrabold transition active:scale-95"
                              >
                                Snooze 1 week
                              </button>
                            </div>
                          )
                        ) : null}

                        <div className="pg-rem-panel rounded-[20px] p-3">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-extrabold tracking-wide text-ink-soft uppercase">Posted on X outside PostGen?</span>
                            {latestInfo?.isManual && latestInfo.manualId ? (
                              <button type="button" onClick={() => removeManualPost(latestInfo.manualId!)} className="pg-rem-text-rose inline-flex min-h-11 items-center px-2 text-[11px] font-extrabold hover:underline">
                                Undo log
                              </button>
                            ) : null}
                          </div>
                          {isLoggedToday ? (
                            <p className="pg-rem-soft-green mt-2 rounded-full px-3 py-1.5 text-xs font-bold">
                              Logged as posted today
                            </p>
                          ) : (
                            <div className="mt-2 flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => logManualPost(project.id, todayKey)}
                                className="pg-rem-soft-green min-h-11 flex-1 rounded-full text-center text-xs font-extrabold transition active:scale-95"
                              >
                                Mark posted today
                              </button>
                              <button
                                type="button"
                                onClick={() => setCustomDateOpen(customDateOpen === project.id ? null : project.id)}
                                className="pg-rem-btn-soft min-h-11 rounded-full px-3 text-xs font-extrabold transition active:scale-95"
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
                                className="pg-rem-input min-h-11 min-w-0 flex-1 rounded-[10px] px-2 text-xs font-bold outline-none"
                              />
                              <button
                                type="button"
                                disabled={!customDateValue || customDateValue > todayKey}
                                title={!customDateValue || customDateValue > todayKey ? 'Pick a date up to today' : undefined}
                                onClick={() => {
                                  logManualPost(project.id, customDateValue)
                                  setCustomDateOpen(null)
                                }}
                                className="min-h-11 rounded-[10px] bg-ink px-3 text-xs font-extrabold text-white active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                Confirm
                              </button>
                            </div>
                          ) : null}
                        </div>

                        {readyPosts.length > 0 ? (
                          <div>
                            <p className="text-[10px] font-extrabold tracking-wider text-ink-soft uppercase">
                              Approved ready ({readyPosts.length})
                            </p>
                            <div className="mt-1.5 space-y-1.5">
                              {readyPosts.slice(0, 2).map((rp) => (
                                <Link
                                  key={rp.id}
                                  to={`/posts/${rp.id}`}
                                  className="pg-rem-option flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-xs font-bold transition active:scale-[0.99]"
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
                  className="pg-rem-section flex min-h-11 w-full items-center justify-between rounded-[16px] px-3.5 py-2 text-left transition active:scale-[0.99]"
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
                  <div className="pg-rem-empty rounded-[20px] p-5 text-center">
                    <p className="pg-title text-base text-ink">No project found</p>
                    <p className="mt-1 text-xs font-semibold text-ink-soft">Try another name or handle.</p>
                    <button type="button" onClick={() => setReminderSearch('')} className="mt-3 min-h-11 rounded-full bg-ink px-4 text-xs font-extrabold text-white active:scale-95">
                      Clear search
                    </button>
                  </div>
                )
              }

              const emptyBox = (title: string, text: string) => (
                <div className="pg-rem-empty rounded-[20px] p-5 text-center">
                  <p className="pg-title text-base text-ink">{title}</p>
                  <p className="mx-auto mt-1 max-w-[280px] text-xs font-semibold text-ink-soft">{text}</p>
                </div>
              )

              if (reminderFilter === 'due') {
                return dueList.length > 0 ? (
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{dueList.map(renderRow)}</div>
                ) : (
                  emptyBox('Nothing due', reminderCounts.overdue > 0
                    ? `${reminderCounts.overdue} overdue. Check the Overdue tab.`
                    : `All clear. ${reminderCounts.onTrack} on track.`)
                )
              }

              if (reminderFilter === 'overdue') {
                return overdueList.length > 0 ? (
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{overdueList.map(renderRow)}</div>
                ) : (
                  emptyBox('Nothing overdue', 'Every project is inside its schedule.')
                )
              }

              if (reminderFilter === 'on_track') {
                return onTrackList.length > 0 ? (
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{onTrackList.map(renderRow)}</div>
                ) : (
                  emptyBox('Nothing on track', 'Projects you post for will show here until they are due again.')
                )
              }

              // All: overdue and due first, then on track, quiet collapsed.
              return (
                <div className="space-y-2">
                  {overdueList.length + dueList.length > 0 ? (
                    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{[...overdueList, ...dueList].map(renderRow)}</div>
                  ) : null}
                  {onTrackList.length > 0 ? (
                    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{onTrackList.map(renderRow)}</div>
                  ) : null}
                  {overdueList.length === 0 && dueList.length === 0 && onTrackList.length === 0 && quietList.length === 0
                    ? emptyBox('No projects yet', 'Add a project and its reminder will show here.')
                    : null}
                  {quietList.length > 0 ? (
                    <>
                      {sectionHeader('Off and snoozed', quietList.length, showQuiet, () => setShowQuiet(!showQuiet))}
                      {showQuiet ? <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{quietList.map(renderRow)}</div> : null}
                    </>
                  ) : null}
                </div>
              )
            })()}
          </div>
        ) : null}


        {/* ═══════════════════════════════════════════════════════════════
            TAB 3: PUBLISHED HISTORY
            ═══════════════════════════════════════════════════════════════ */}
        {activeTab === 'history' ? (
          <div className="mx-auto mt-4 w-full max-w-[860px]">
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
                    <p className="mt-1 text-[11px] font-bold text-ink-soft">
                      across {usedProjects} project{usedProjects === 1 ? '' : 's'}
                      {publishedEntries.length > historyShown ? ` · showing latest ${historyShown}` : ''}
                    </p>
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
                    <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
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
                              <span className="inline-block rounded-full bg-[#e4ebff] px-2 py-0.5 text-[10px] font-extrabold whitespace-nowrap text-[#2f4ea3] dark:bg-white/10 dark:text-[#b9c8ff]">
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
                {publishedEntries.length > historyShown ? (
                  <button
                    type="button"
                    onClick={() => setHistoryShown((n) => n + 100)}
                    className="mt-5 min-h-11 w-full rounded-full bg-ink px-4 text-xs font-extrabold text-white transition active:scale-[0.99]"
                  >
                    Show more ({publishedEntries.length - historyShown} older)
                  </button>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>

      {undoToast ? (
        <div
          role="status"
          className="fixed right-3 bottom-24 left-3 z-40 mx-auto flex max-w-[440px] items-center gap-3 rounded-full bg-ink px-4 py-2 text-white shadow-xl dark:bg-white dark:text-ink"
        >
          <p className="min-w-0 flex-1 truncate text-xs font-bold">{undoToast.message}</p>
          <button
            type="button"
            onClick={undoToast.restore}
            className="min-h-11 shrink-0 rounded-full px-3 text-xs font-extrabold underline underline-offset-2 active:scale-95"
          >
            Undo
          </button>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setUndoToast(null)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full active:scale-95"
          >
            ✕
          </button>
        </div>
      ) : null}

      {/* ── Docked TabBar with Plan active ── */}
      <TabBar active="plan" />
    </div>
  )
}
