import { useEffect, useMemo, useState } from 'react'
import { useProjects } from '../features/projects/api'
import { usePosts } from '../features/posts/api'

export interface ProjectCadence {
  intervalDays: number
  targetDays?: number[]
  /** false = reminders off for this project. Missing (old saves) = on. */
  enabled?: boolean
  /** ISO timestamp: reminders paused until this moment. */
  snoozeUntil?: string | null
}

export function isCadenceEnabled(cadence: ProjectCadence | undefined): boolean {
  return cadence?.enabled !== false
}

export function isSnoozed(cadence: ProjectCadence | undefined, nowMs = Date.now()): boolean {
  if (!cadence?.snoozeUntil) return false
  return new Date(cadence.snoozeUntil).getTime() > nowMs
}

export interface ManualPostLog {
  id: string
  projectId: string
  dateKey: string // YYYY-MM-DD
  publishedAt: string // ISO string
  note?: string
}

export const CADENCE_STORAGE_KEY = 'postgen_project_cadence_v1'
export const MANUAL_POSTS_STORAGE_KEY = 'postgen_manual_posts_v1'

export function loadCadences(): Record<string, ProjectCadence> {
  try {
    const raw = localStorage.getItem(CADENCE_STORAGE_KEY)
    if (raw) return JSON.parse(raw) as Record<string, ProjectCadence>
  } catch {
    /* fallback to empty */
  }
  return {}
}

export function saveCadences(data: Record<string, ProjectCadence>) {
  try {
    localStorage.setItem(CADENCE_STORAGE_KEY, JSON.stringify(data))
    // TabBar due badge listens for this, so turning a reminder off
    // clears its count immediately without a reload.
    window.dispatchEvent(new Event('postgen_cadence_updated'))
  } catch {
    /* ignore storage errors */
  }
}

export function loadManualPosts(): ManualPostLog[] {
  try {
    const raw = localStorage.getItem(MANUAL_POSTS_STORAGE_KEY)
    if (raw) return JSON.parse(raw) as ManualPostLog[]
  } catch {
    /* fallback to empty */
  }
  return []
}

export function saveManualPosts(list: ManualPostLog[]) {
  try {
    localStorage.setItem(MANUAL_POSTS_STORAGE_KEY, JSON.stringify(list))
    window.dispatchEvent(new Event('postgen_manual_posts_updated'))
  } catch {
    /* ignore storage errors */
  }
}

export function logManualPost(projectId: string, dateKey: string, note?: string): ManualPostLog {
  const list = loadManualPosts()
  const publishedAt = `${dateKey}T12:00:00.000Z`
  const entry: ManualPostLog = {
    id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    projectId,
    dateKey,
    publishedAt,
    note: note || 'External post on X',
  }
  saveManualPosts([entry, ...list])
  return entry
}

export function removeManualPost(id: string) {
  const list = loadManualPosts()
  saveManualPosts(list.filter((m) => m.id !== id))
}

/**
 * Number of whole calendar days elapsed in UTC between an ISO timestamp and now.
 * A new calendar day begins strictly at 0:00 UTC, so due states transition at
 * 0:00 UTC regardless of what time of day the post was originally published.
 */
export function getUtcDaysElapsed(isoDate: string, nowMs = Date.now()): number {
  const then = new Date(isoDate)
  const thenUtcMidnight = Date.UTC(then.getUTCFullYear(), then.getUTCMonth(), then.getUTCDate())
  const now = new Date(nowMs)
  const nowUtcMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const dayMs = 86400000
  return Math.max(0, Math.floor((nowUtcMidnight - thenUtcMidnight) / dayMs))
}

export type CadenceStatusKind = 'on_track' | 'due' | 'overdue' | 'none' | 'off' | 'snoozed'

export interface ProjectCadenceStatus {
  status: CadenceStatusKind
  daysElapsed: number | null
  statusLabel: string
  isDueOrOverdue: boolean
  /** Days until the next post is due (0 = due today). Null when off/snoozed/never posted. */
  nextDueInDays: number | null
  /** Days past the due date (0 when not overdue). */
  lateDays: number
}

/**
 * The one source of truth for reminder counts. Every surface (summary
 * tiles, filter chips, tab badge) must derive from this so the numbers
 * can never disagree:
 * - needs  = due + overdue + never-posted ("none")
 * - quiet  = off + snoozed
 */
export interface ReminderCounts {
  due: number
  overdue: number
  onTrack: number
  off: number
  snoozed: number
  none: number
  needs: number
  quiet: number
  total: number
}

export function summarizeReminderStatuses(statuses: CadenceStatusKind[]): ReminderCounts {
  const counts: ReminderCounts = {
    due: 0, overdue: 0, onTrack: 0, off: 0, snoozed: 0, none: 0,
    needs: 0, quiet: 0, total: statuses.length,
  }
  for (const status of statuses) {
    if (status === 'due') counts.due++
    else if (status === 'overdue') counts.overdue++
    else if (status === 'on_track') counts.onTrack++
    else if (status === 'off') counts.off++
    else if (status === 'snoozed') counts.snoozed++
    else counts.none++
  }
  counts.needs = counts.due + counts.overdue + counts.none
  counts.quiet = counts.off + counts.snoozed
  return counts
}

/**
 * Evaluates whether a project is on track, due today, or overdue.
 *
 * Rules:
 * - Every calendar day begins at 0:00 UTC.
 * - If user posts once (in app or logged externally), the latest post timestamp
 *   updates to that date (0 days elapsed if today), completely resetting any
 *   previous overdue count and starting fresh.
 */
export function computeCadenceStatus(
  lastPublishedIso: string | null | undefined,
  intervalDays: number,
  nowMs = Date.now(),
  opts: { enabled?: boolean; snoozeUntil?: string | null; targetDays?: number[] } = {},
): ProjectCadenceStatus {
  const daysElapsed = lastPublishedIso ? getUtcDaysElapsed(lastPublishedIso, nowMs) : null
  if (opts.enabled === false) {
    return {
      status: 'off',
      daysElapsed,
      statusLabel: 'Reminders off for this project. Turn them on any time.',
      isDueOrOverdue: false,
      nextDueInDays: null,
      lateDays: 0,
    }
  }
  if (opts.snoozeUntil && new Date(opts.snoozeUntil).getTime() > nowMs) {
    const until = new Date(opts.snoozeUntil).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
    })
    return {
      status: 'snoozed',
      daysElapsed,
      statusLabel: `Snoozed until ${until}. No due reminders until then.`,
      isDueOrOverdue: false,
      nextDueInDays: null,
      lateDays: 0,
    }
  }
  // Explicit target weekdays (0 = Sunday .. 6 = Saturday, UTC) take over
  // from the plain interval. Only applied when the user actually picked
  // days, so projects that never touched the setting keep interval logic.
  const targetDays = [...new Set(opts.targetDays ?? [])].filter((d) => d >= 0 && d <= 6)
  if (!lastPublishedIso) {
    return {
      status: 'none',
      daysElapsed: null,
      statusLabel:
        targetDays.length > 0
          ? 'No posts yet · first post pending'
          : `No posts yet · Target: every ${intervalDays}d (0:00 UTC reset)`,
      isDueOrOverdue: false,
      nextDueInDays: null,
      lateDays: 0,
    }
  }
  const elapsed = daysElapsed ?? 0

  if (targetDays.length > 0) {
    const now = new Date(nowMs)
    const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    const dayMs = 86400000
    // Most recent target day on or before today, and the next one after today.
    let lastTargetOffset = -1
    let nextTargetIn = 7
    for (let offset = 0; offset <= 7; offset++) {
      const weekday = new Date(todayUtc - offset * dayMs).getUTCDay()
      if (offset <= 6 && lastTargetOffset === -1 && targetDays.includes(weekday)) {
        lastTargetOffset = offset
      }
      const aheadWeekday = new Date(todayUtc + offset * dayMs).getUTCDay()
      if (offset >= 1 && nextTargetIn === 7 && targetDays.includes(aheadWeekday)) {
        nextTargetIn = offset
      }
    }
    // Posted on/after the most recent target day: covered until the next one.
    if (lastTargetOffset === -1 || elapsed <= lastTargetOffset) {
      return {
        status: 'on_track',
        daysElapsed: elapsed,
        statusLabel:
          nextTargetIn === 1
            ? 'On track · due tomorrow (target day)'
            : `On track · next target day in ${nextTargetIn}d`,
        isDueOrOverdue: false,
        nextDueInDays: nextTargetIn,
        lateDays: 0,
      }
    }
    if (lastTargetOffset === 0) {
      return {
        status: 'due',
        daysElapsed: elapsed,
        statusLabel: 'Due today · today is a target day (resets on post)',
        isDueOrOverdue: true,
        nextDueInDays: 0,
        lateDays: 0,
      }
    }
    return {
      status: 'overdue',
      daysElapsed: elapsed,
      statusLabel: `Overdue by ${lastTargetOffset}d · missed a target day (resets on post)`,
      isDueOrOverdue: true,
      nextDueInDays: 0,
      lateDays: lastTargetOffset,
    }
  }

  if (elapsed < intervalDays) {
    const left = intervalDays - elapsed
    const leftText = left === 1 ? 'due tomorrow' : `next in ${left}d`
    const postedText = elapsed === 0 ? 'posted today' : `${elapsed}d ago`
    return {
      status: 'on_track',
      daysElapsed: elapsed,
      statusLabel: `On track · ${leftText} (last ${postedText})`,
      isDueOrOverdue: false,
      nextDueInDays: left,
      lateDays: 0,
    }
  }

  if (elapsed === intervalDays) {
    return {
      status: 'due',
      daysElapsed: elapsed,
      statusLabel: `Due today · ${elapsed}d since last post (resets on post)`,
      isDueOrOverdue: true,
      nextDueInDays: 0,
      lateDays: 0,
    }
  }

  const late = elapsed - intervalDays
  return {
    status: 'overdue',
    daysElapsed: elapsed,
    statusLabel: `Overdue by ${late}d · last posted ${elapsed}d ago (resets on post)`,
    isDueOrOverdue: true,
    nextDueInDays: 0,
    lateDays: late,
  }
}

/**
 * Counts how many projects currently have a post due today or overdue.
 * Respects 0:00 UTC day boundaries, considers both in-app and external post logs,
 * and resets immediately as soon as a project is posted or marked as posted.
 */
export function useDueProjectsCount(): number {
  const projectsQ = useProjects()
  const postsQ = usePosts({ status: 'published' })
  const [manualVersion, setManualVersion] = useState(0)

  useEffect(() => {
    const handleUpdate = () => setManualVersion((v) => v + 1)
    window.addEventListener('postgen_manual_posts_updated', handleUpdate)
    window.addEventListener('postgen_cadence_updated', handleUpdate)
    window.addEventListener('storage', handleUpdate)
    return () => {
      window.removeEventListener('postgen_manual_posts_updated', handleUpdate)
      window.removeEventListener('postgen_cadence_updated', handleUpdate)
      window.removeEventListener('storage', handleUpdate)
    }
  }, [])

  return useMemo(() => {
    const projects = projectsQ.data ?? []
    const posts = postsQ.data ?? []
    if (projects.length === 0) return 0

    const cadences = loadCadences()
    const now = Date.now()

    // Find latest published post per project (database posts)
    const latestByProject = new Map<string, string>()
    for (const p of posts) {
      const iso = p.published_at ?? p.updated_at
      const existing = latestByProject.get(p.project_id)
      if (!existing || new Date(iso).getTime() > new Date(existing).getTime()) {
        latestByProject.set(p.project_id, iso)
      }
    }

    // Merge manual / external post logs
    const manualPosts = loadManualPosts()
    for (const m of manualPosts) {
      const existing = latestByProject.get(m.projectId)
      if (!existing || new Date(m.publishedAt).getTime() > new Date(existing).getTime()) {
        latestByProject.set(m.projectId, m.publishedAt)
      }
    }

    const statuses = projects.map((proj) => {
      const cadence = cadences[proj.id] ?? { intervalDays: 2 }
      return computeCadenceStatus(latestByProject.get(proj.id), cadence.intervalDays, now, {
        enabled: cadence.enabled,
        snoozeUntil: cadence.snoozeUntil,
        targetDays: cadence.targetDays,
      }).status
    })
    // Same "needs" number the planner tiles/chips show (incl. never-posted).
    return summarizeReminderStatuses(statuses).needs
    // manualVersion triggers re-evaluation when manual posts are added/removed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectsQ.data, postsQ.data, manualVersion])
}
