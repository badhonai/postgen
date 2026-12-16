import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Asset, CaptionPreset, PostCategory, PostStatus, PostType, Project } from '../../lib/types'
import {
  CATEGORY_LABELS,
  POST_TYPES,
  POST_TYPE_HINT,
  POST_TYPE_LABEL,
  postTypeLimit,
  STATUS_DOT,
  STATUS_LABEL,
  CAPTION_PRESET_GUIDE,
  CAPTION_PRESET_LABEL,
  captionPresetOf,
} from '../../lib/types'
import { blacklistHits } from '../../lib/blacklist'
import { weightedLength } from '../../lib/text'
import { useAssetUrl } from '../../lib/media'
import { ErrorBox, Input, Select } from '../../components/ui'
import AssetPickerDialog from '../media/AssetPickerDialog'
import type { SavePostInput } from './api'

const STATUSES: PostStatus[] = ['idea', 'draft', 'approved', 'scheduled', 'published', 'archived']

/** Types that hold exactly one content block (tweets[0]). */
const SINGLE_BLOCK: PostType[] = ['post', 'article', 'artwork', 'quote']

const TYPE_ICON: Record<PostType, string> = {
  post: '💬',
  thread: '🧵',
  article: '📄',
  artwork: '🎨',
  quote: '❝',
}

function csvToList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim().replace(/^#/, '').toLowerCase())
    .filter(Boolean)
}

function PreviewAvatar({ project }: { project?: (Pick<Project, 'name' | 'x_username' | 'logo'> & { caption_preset?: CaptionPreset }) | null }) {
  const url = useAssetUrl(project?.logo?.r2_key)
  if (url.data) {
    return <img src={url.data} alt="" className="h-11 w-11 rounded-full object-cover ring-1 ring-white/70" />
  }
  return (
    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-mint font-display text-lg text-ink">
      {(project?.name ?? 'P').slice(0, 1)}
    </div>
  )
}

function CardHead({
  project,
  status,
  badge,
}: {
  project?: (Pick<Project, 'name' | 'x_username' | 'logo'> & { caption_preset?: CaptionPreset }) | null
  status: PostStatus
  badge?: string
}) {
  return (
    <div className="flex items-center gap-2.5">
      <PreviewAvatar project={project} />
      <div className="min-w-0">
        <p className="truncate text-[15px] font-extrabold text-ink">{project?.name ?? 'Project'}</p>
        <p className="truncate text-xs font-bold text-ink-soft">@{project?.x_username ?? 'project'}</p>
      </div>
      {badge ? (
        <span className="ml-auto shrink-0 rounded-full bg-butter px-2.5 py-1 text-[11px] font-extrabold text-ink ring-1 ring-butter-deep/50">
          {badge}
        </span>
      ) : null}
      {badge !== 'Artwork' ? (
        <span
          className={`flex shrink-0 items-center gap-1.5 rounded-full bg-white/60 px-2.5 py-1 text-[11px] font-extrabold text-ink ${badge ? '' : 'ml-auto'}`}
          aria-label={`Status: ${STATUS_LABEL[status]}`}
        >
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full ring-1 ring-ink/20"
            style={{ background: STATUS_DOT[status] ?? '#a09cc4' }}
          />
          {STATUS_LABEL[status]}
        </span>
      ) : null}
    </div>
  )
}

/**
 * Post composer — one editor per post type.
 *
 *   post     a single post (280)
 *   thread   n posts (280 each) with the focus-mode stepper
 *   article  title + long-form body (no 280 cap)
 *   artwork  media first, then a caption (280)
 *   quote    the quote, who said it, your take
 *
 * Keeps the SavePostInput contract: onChange snapshots, onSubmit,
 * blacklist warning.
 */
export default function PostForm({
  initial,
  busy,
  error,
  blacklist,
  project,
  onSubmit,
  onChange,
  statusValue,
}: {
  initial?: SavePostInput
  busy: boolean
  error?: string | null
  /** Project blacklist entries — hits warn (not block) while writing. */
  blacklist?: string[]
  /** For the preview header (name, @handle, logo). */
  project?: (Pick<Project, 'name' | 'x_username' | 'logo'> & { caption_preset?: CaptionPreset }) | null
  onSubmit: (input: SavePostInput) => void
  onCancel: () => void
  /** Fires on every edit with the current snapshot (used for autosave + ⌘S). */
  onChange?: (snapshot: SavePostInput) => void
  /**
   * The post's status as last saved on the server. The editor's Approve /
   * Publish buttons change status outside the form; this pulls the form's
   * own status field along so a later save can't silently revert it.
   */
  statusValue?: PostStatus
}) {
  const meta = (initial?.meta ?? {}) as { source?: string; comment?: string }
  const [type, setType] = useState<PostType>(initial?.type ?? 'post')
  const [title, setTitle] = useState(initial?.title ?? '')
  const [category, setCategory] = useState<PostCategory>(initial?.category ?? 'promotional')
  const [status, setStatus] = useState<PostStatus>(initial?.status ?? 'draft')
  const [tagNames, setTagNames] = useState((initial?.tagNames ?? []).join(', '))
  const [tweets, setTweets] = useState<string[]>(initial?.tweets.length ? initial.tweets : [''])
  const [source, setSource] = useState(meta.source ?? '')
  const [comment, setComment] = useState(meta.comment ?? '')
  const [attachments, setAttachments] = useState<Array<{ tweetIndex: number; asset: Asset }>>(
    initial?.media ?? [],
  )
  const [attachFor, setAttachFor] = useState<number | null>(null)
  const [focus, setFocus] = useState(0)
  // Type / category / status / tags live in a collapsible "Post details"
  // section so the card itself stays the focus. Open for brand-new posts
  // (type matters there), closed when editing an existing one.
  const [detailsOpen, setDetailsOpen] = useState<boolean>(!initial?.postId)
  const typeRowRef = useRef<HTMLDivElement>(null)

  // The type row scrolls horizontally and Quote sits off-screen: when
  // details open (or the type changes), bring the active chip into
  // view inside the row only, without scrolling the page.
  useEffect(() => {
    if (!detailsOpen) return
    const row = typeRowRef.current
    const active = row?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!row || !active) return
    row.scrollTo({ left: Math.max(0, active.offsetLeft - 16), behavior: 'smooth' })
  }, [detailsOpen, type])

  const snapshot = (): SavePostInput => ({
    postId: initial?.postId,
    projectId: initial!.projectId,
    type,
    category,
    status,
    title: title.trim(),
    tweets,
    tagNames: csvToList(tagNames),
    contentText: '', // filled by caller (normalize + hash)
    contentHash: '',
    media: attachments,
    meta: type === 'quote' ? { ...(initial?.meta ?? {}), source: source.trim(), comment: comment.trim() } : { ...(initial?.meta ?? {}) },
    createdVia: initial?.createdVia,
  })

  useEffect(() => {
    onChange?.(snapshot())
    // eslint-disable-next-line react-hooks/exhaustive-deps -- snapshot mirrors form state
  }, [type, title, category, status, tagNames, tweets, source, comment, attachments])

  // follow status changes made outside the form (Approve / Publish buttons)
  useEffect(() => {
    if (statusValue && statusValue !== status) setStatus(statusValue)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the external value drives this
  }, [statusValue])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (busy) return // single-flight: Enter key must not double-save
    onSubmit(snapshot())
  }

  // ── derived ──
  const limit = postTypeLimit(type)
  const current = tweets[focus] ?? ''
  const count = weightedLength(current)
  const overLimit = count > limit
  const words = current.trim() ? current.trim().split(/\s+/).length : 0
  const blacklistHitList = blacklistHits(
    [title, ...tweets, source, comment].join('\n'),
    blacklist,
  )
  const mediaHere = attachments.filter((a) => a.tweetIndex === focus)
  const isThread = type === 'thread'

  // ── type switching: multi-block types keep every tweet, others collapse to one ──
  const switchType = (next: PostType) => {
    if (next === type) return
    setType(next)
    if (!SINGLE_BLOCK.includes(next)) return
    setTweets((prev) => [prev[0] ?? ''])
    setAttachments((prev) => prev.filter((m) => m.tweetIndex === 0))
    setFocus(0)
  }

  const setAt = (i: number, value: string) => {
    const next = [...tweets]
    next[i] = value
    setTweets(next)
  }

  const addTweet = () => {
    setTweets((t) => [...t, ''])
    setFocus(tweets.length)
  }

  const removeTweet = (i: number) => {
    if (tweets.length <= 1) return
    setTweets((t) => t.filter((_, j) => j !== i))
    setAttachments((a) =>
      a
        .filter((m) => m.tweetIndex !== i)
        .map((m) => (m.tweetIndex > i ? { ...m, tweetIndex: m.tweetIndex - 1 } : m)),
    )
    setFocus((f) => (f > i ? f - 1 : f === i ? Math.max(0, i - 1) : f))
  }

  const move = (dir: -1 | 1) => {
    const j = focus + dir
    if (j < 0 || j >= tweets.length) return
    const next = [...tweets]
    ;[next[focus], next[j]] = [next[j], next[focus]]
    setTweets(next)
    setAttachments((a) =>
      a.map((m) =>
        m.tweetIndex === focus
          ? { ...m, tweetIndex: j }
          : m.tweetIndex === j
            ? { ...m, tweetIndex: focus }
            : m,
      ),
    )
    setFocus(j)
  }

  const counter = (
    <span
      className={`ml-auto min-w-0 shrink rounded-full px-2.5 py-1 text-xs font-extrabold whitespace-nowrap tabular-nums ${
        overLimit ? 'bg-rose-soft text-rose-700' : 'bg-white/60 text-ink'
      }`}
      aria-label={
        type === 'article'
          ? `${words.toLocaleString()} words`
          : `${count.toLocaleString()} of ${limit.toLocaleString()} characters${overLimit ? ', over the limit' : ''}`
      }
    >
      {type === 'article'
        ? `${words.toLocaleString()} words`
        : `${count.toLocaleString()} / ${limit.toLocaleString()}`}
    </span>
  )

  return (
    <form onSubmit={submit} className="space-y-5">
      {error ? <ErrorBox message={error} /> : null}
      {blacklistHitList.length > 0 ? (
        <div className="rounded-[18px] border border-amber-300/70 bg-butter/50 px-4 py-3 text-sm font-bold text-ink">
          ⚠ Blacklisted terms: <strong>{blacklistHitList.join(', ')}</strong> — agents can't
          publish these; you're the human, so this is just a warning.
        </div>
      ) : null}

      {/* title */}
      <div>
        <label htmlFor="post-title" className="text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
          {type === 'article' ? 'Article title' : 'Title (internal only)'}
        </label>
        <input
          id="post-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          autoComplete="off"
          placeholder={type === 'article' ? 'Article title' : 'Give this post a title'}
          className="pg-title min-h-11 w-full bg-transparent text-[1.7rem] text-ink placeholder:text-ink-soft focus:outline-none"
        />
      </div>

      {/* ── post details: the rarely-touched fields, minimized into one
            collapsible section so the card stays front and center ── */}
      <div className="pg-glass overflow-hidden rounded-[22px]">
        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((v) => !v)}
          className="flex min-h-11 w-full items-center gap-2 px-4 py-3 text-left transition active:scale-[0.99]"
        >
          <span className="shrink-0 text-[13px] font-extrabold text-ink">Post details</span>
          <span className="min-w-0 flex-1 truncate text-xs font-bold text-ink-soft">
            {POST_TYPE_LABEL[type]} · {CATEGORY_LABELS[category]}
            {type !== 'artwork' ? ` · ${STATUS_LABEL[status]}` : ''}
            {csvToList(tagNames).length > 0 ? ` · ${csvToList(tagNames).length} tag${csvToList(tagNames).length > 1 ? 's' : ''}` : ''}
          </span>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`shrink-0 text-ink-soft transition-transform ${detailsOpen ? 'rotate-180' : ''}`}
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        {detailsOpen ? (
          <div className="space-y-4 px-4 pb-4">
            {/* ── type picker ── */}
            <div>
              <p id="post-type-label" className="mb-1.5 px-1 text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
                Post type
              </p>
              <div>
                <div
                  ref={typeRowRef}
                  role="group"
                  aria-labelledby="post-type-label"
                  className="flex flex-wrap gap-1.5 pb-1"
                >
                {POST_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={type === t}
                    onClick={() => switchType(t)}
                    className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-extrabold whitespace-nowrap transition active:scale-95 ${
                      type === t
                        ? 'bg-butter text-ink shadow-[0_6px_16px_rgba(242,193,78,0.45)] ring-1 ring-butter-deep/60'
                        : 'pg-glass text-ink'
                    }`}
                  >
                    <span aria-hidden>{TYPE_ICON[t]}</span>
                    {POST_TYPE_LABEL[t]}
                  </button>
                ))}
                </div>
              </div>
              <p className="mt-1.5 px-1 text-xs font-bold text-ink-soft">{POST_TYPE_HINT[type]}</p>
            </div>

            {/* category + status */}
            <div className="flex gap-2">
              <label className="min-w-0 flex-1">
                <span className="mb-1 block px-1 text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
                  Category
                </span>
                <Select
                  aria-label="Category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as PostCategory)}
                  className="w-full py-2"
                >
                {(Object.keys(CATEGORY_LABELS) as PostCategory[]).map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
                </Select>
              </label>
              {/* Artworks are library items (Save / Download / Delete) — no
                  draft→approved→published flow, so no status field. */}
              {type !== 'artwork' ? (
                <label className="min-w-0 flex-1">
                  <span className="mb-1 flex items-center gap-1.5 px-1 text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
                    Status
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-full ring-1 ring-ink/20"
                      style={{ background: STATUS_DOT[status] ?? '#a09cc4' }}
                    />
                  </span>
                  <Select
                    aria-label="Status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as PostStatus)}
                    className="w-full py-2"
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </Select>
                </label>
              ) : null}
            </div>
            <label className="block">
              <span className="mb-1 block px-1 text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
                Tags
              </span>
              <Input
                aria-label="Tags, comma separated"
                value={tagNames}
                onChange={(e) => setTagNames(e.target.value)}
                autoComplete="off"
                placeholder="Comma separated (product, education…)"
                className="py-2"
              />
            </label>
          </div>
        ) : null}
      </div>

      {/* ── thread stepper ── */}
      {isThread ? (
        <div className="flex items-center gap-2">
          <div className="flex flex-1 gap-1.5">
            {tweets.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Tweet ${i + 1}`}
                onClick={() => setFocus(i)}
                aria-current={i === focus ? 'true' : undefined}
                className="min-h-11 min-w-0 flex-1 rounded-2xl px-1 py-1"
              >
                <span
                  className={`block truncate text-center text-[10px] font-extrabold ${
                    i === focus ? 'text-ink' : 'text-ink-soft'
                  }`}
                >
                  Tweet {i + 1}
                </span>
                <span
                  className={`mt-1 block h-2 rounded-full transition ${
                    i <= focus ? 'bg-butter shadow-[0_4px_12px_rgba(242,193,78,0.5)]' : 'bg-white/55'
                  }`}
                />
              </button>
            ))}
          </div>
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-[3px] border-butter text-xs font-extrabold text-ink">
            {focus + 1}/{tweets.length}
          </span>
        </div>
      ) : null}

      {/* ── per-type editor ── */}
      {type === 'article' ? (
        <div className="pg-glass rounded-[26px] p-4 min-[430px]:p-5">
          <CardHead project={project} status={status} badge="Article" />
          <p className="pg-title mt-4 text-xl leading-snug text-ink">
            {title || 'Untitled article'}
          </p>
          <textarea
            value={current}
            onChange={(e) => setAt(focus, e.target.value)}
            rows={10}
            aria-label="Article body"
            placeholder="Write the article — no character limit."
            className="mt-2 w-full resize-none bg-transparent text-[15px] leading-relaxed font-semibold text-ink placeholder:text-ink-soft focus:outline-none"
          />

          {/* attached media — the article editor used to hide it entirely, so an
              image saved on an article could not be seen or reused here */}
          <div className="mt-3 space-y-2">
            {mediaHere.map((m) => (
              <AttachedImage
                key={m.asset.id}
                asset={m.asset}
                onRemove={() => setAttachments((a) => a.filter((x) => x.asset.id !== m.asset.id))}
              />
            ))}
            <button
              type="button"
              onClick={() => setAttachFor(focus)}
              className="flex aspect-video w-full items-center justify-center rounded-[18px] min-h-11 border-2 border-dashed border-ink/25 text-sm font-bold text-ink transition hover:bg-white/40"
            >
              {mediaHere.length > 0 ? '+ Add another' : '🖼 Add image'}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-ink/10 pt-3">{counter}</div>
        </div>
      ) : type === 'quote' ? (
        <div className="pg-glass rounded-[26px] p-4 min-[430px]:p-5">
          <CardHead project={project} status={status} badge="Quote" />
          <textarea
            value={current}
            onChange={(e) => setAt(focus, e.target.value)}
            rows={4}
            aria-label="Quote text"
            placeholder="The quote…"
            className="mt-3 w-full resize-none rounded-[18px] border border-white/70 bg-white/60 px-3.5 py-3 text-[15px] leading-relaxed font-semibold text-ink placeholder:text-ink-soft focus:outline-none"
          />
          <Input
            value={source}
            onChange={(e) => setSource(e.target.value)}
            aria-label="Quote source"
            placeholder="Who said it? e.g. Vitalik Buterin"
            className="mt-2 py-2"
          />
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={3}
            aria-label="Your take on the quote"
            placeholder="Your take (optional)"
            className="mt-2 w-full resize-none bg-transparent text-[15px] leading-relaxed font-semibold text-ink placeholder:text-ink-soft focus:outline-none"
          />
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-ink/10 pt-3">{counter}</div>
        </div>
      ) : type === 'artwork' ? (
        <div className="pg-glass rounded-[26px] p-4 min-[430px]:p-5">
          <CardHead project={project} status={status} badge="Artwork" />
          {/* media first */}
          <div className="mt-3 space-y-2">
            {mediaHere.map((m) => (
              <AttachedImage
                key={m.asset.id}
                asset={m.asset}
                onRemove={() => setAttachments((a) => a.filter((x) => x.asset.id !== m.asset.id))}
              />
            ))}
            <button
              type="button"
              onClick={() => setAttachFor(focus)}
              className="flex aspect-video w-full items-center justify-center rounded-[18px] min-h-11 border-2 border-dashed border-ink/25 text-sm font-bold text-ink transition hover:bg-white/40"
            >
              {mediaHere.length > 0 ? '+ Add another' : '🎨 Add artwork'}
            </button>
          </div>
          <textarea
            value={current}
            onChange={(e) => setAt(focus, e.target.value)}
            rows={3}
            aria-label="Artwork caption"
            placeholder="Caption (optional)…"
            className="mt-3 w-full resize-none bg-transparent text-[15px] leading-relaxed font-semibold text-ink placeholder:text-ink-soft focus:outline-none"
          />
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-ink/10 pt-3">{counter}</div>
        </div>
      ) : (
        /* post + thread: the live X post card */
        <div className="relative">
          {isThread ? (
            <>
              <button
                type="button"
                aria-label="Previous tweet"
                onClick={() => setFocus((f) => Math.max(0, f - 1))}
                disabled={focus === 0}
                className="pg-glass absolute top-[38%] -left-2 z-10 flex h-11 w-11 items-center justify-center rounded-full text-ink shadow-[0_8px_20px_rgba(70,60,130,0.18)] disabled:opacity-40"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="Next tweet"
                onClick={() => setFocus((f) => Math.min(tweets.length - 1, f + 1))}
                disabled={focus >= tweets.length - 1}
                className="pg-glass absolute top-[38%] -right-2 z-10 flex h-11 w-11 items-center justify-center rounded-full text-ink shadow-[0_8px_20px_rgba(70,60,130,0.18)] disabled:opacity-40"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            </>
          ) : null}
          <div className="pg-glass rounded-[26px] p-4 min-[430px]:p-5">
            <CardHead project={project} status={status} />

            <textarea
              value={current}
              onChange={(e) => setAt(focus, e.target.value)}
              rows={Math.min(12, Math.max(3, Math.ceil(current.length / 32)))}
              aria-label={isThread ? `Tweet ${focus + 1} text` : 'Post text'}
              placeholder={isThread ? `Tweet ${focus + 1} — what's the message?` : "What's the message?"}
              className="mt-3 w-full resize-none bg-transparent text-[15px] leading-relaxed font-semibold text-ink placeholder:text-ink-soft focus:outline-none"
            />

            {mediaHere.length > 0 ? (
              <div className="mt-3 space-y-2">
                {mediaHere.map((m) => (
                  <AttachedImage
                    key={m.asset.id}
                    asset={m.asset}
                    onRemove={() => setAttachments((a) => a.filter((x) => x.asset.id !== m.asset.id))}
                  />
                ))}
              </div>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-ink/10 pt-3">
              <button
                type="button"
                onClick={() => setAttachFor(focus)}
                className="inline-flex min-h-11 items-center rounded-full bg-white/60 px-3.5 py-2 text-xs font-extrabold whitespace-nowrap text-ink ring-1 ring-ink/10 transition hover:bg-white/80 active:scale-95"
              >
                📎 Attach
              </button>
              {isThread ? (
                <>
                  <button
                    type="button"
                    onClick={() => move(-1)}
                    disabled={focus === 0}
                    className="inline-flex min-h-11 items-center rounded-full bg-white/60 px-3.5 py-2 text-xs font-extrabold whitespace-nowrap text-ink ring-1 ring-ink/10 transition hover:bg-white/80 active:scale-95 disabled:opacity-40"
                  >
                    ← Earlier
                  </button>
                  <button
                    type="button"
                    onClick={() => move(1)}
                    disabled={focus >= tweets.length - 1}
                    className="inline-flex min-h-11 items-center rounded-full bg-white/60 px-3.5 py-2 text-xs font-extrabold whitespace-nowrap text-ink ring-1 ring-ink/10 transition hover:bg-white/80 active:scale-95 disabled:opacity-40"
                  >
                    Later →
                  </button>
                </>
              ) : null}
              {counter}
            </div>
          </div>
        </div>
      )}

      {isThread ? (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={addTweet}
            className="inline-flex min-h-11 items-center rounded-full border-2 border-dashed border-ink/25 px-4 py-2 text-sm font-bold text-ink transition hover:bg-white/40 active:scale-95"
          >
            + Add tweet
          </button>
          {tweets.length > 1 ? (
            <button
              type="button"
              onClick={() => removeTweet(focus)}
              className="inline-flex min-h-11 items-center rounded-full bg-rose-soft/60 px-4 py-2 text-sm font-bold text-rose-700 transition hover:bg-rose-soft active:scale-95"
            >
              Delete tweet {focus + 1}
            </button>
          ) : null}
        </div>
      ) : null}

      <XPreview
        project={project}
        text={type === 'quote' ? comment || current : current}
        media={mediaHere}
        count={count}
        limit={limit}
      />

      {/* No Save/Cancel row here: the editor's sticky dock owns Save
          (always in thumb reach) and the header Back owns cancel.
          A second scrolling Save duplicated the action and could be
          tapped while a dock save was already in flight. */}

      {attachFor !== null ? (
        <AssetPickerDialog
          projectId={initial!.projectId}
          onSelect={(asset) => {
            setAttachments((a) => [...a, { tweetIndex: attachFor, asset }])
            setAttachFor(null)
          }}
          onClose={() => setAttachFor(null)}
        />
      ) : null}
    </form>
  )
}

/** Full-size attached media inside the preview/edit card — natural aspect, never cropped. */
function AttachedImage({ asset, onRemove }: { asset: Asset; onRemove: () => void }) {
  const url = useAssetUrl(asset.r2_key)
  const isVideo = asset.mime_type.startsWith('video/')
  return (
    <div className="relative w-full overflow-hidden rounded-[18px] bg-white/50 ring-1 ring-white/60">
      {url.data ? (
        isVideo ? (
          <video src={url.data} controls className="h-auto w-full bg-black/5" />
        ) : (
          <a
            href={url.data}
            target="_blank"
            rel="noreferrer"
            title="Open full size to attach on X"
            className="block"
          >
            <img src={url.data} alt={asset.alt_text ?? asset.filename} className="h-auto w-full" />
          </a>
        )
      ) : (
        <div className="flex aspect-video w-full items-center justify-center text-3xl">{isVideo ? '🎬' : '🎨'}</div>
      )}
      {asset.source_prompt_id ? (
        <span className="absolute bottom-2 left-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold text-white">
          Made with saved prompt
        </span>
      ) : null}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${asset.filename}`}
        className="pg-glass-strong absolute top-2 right-2 flex h-11 w-11 items-center justify-center rounded-full text-sm font-bold text-ink shadow transition active:scale-95"
      >
        ✕
      </button>
    </div>
  )
}

/** Phone-like X preview: exact caption blocks, 16:9 media crop, handle, premium counter. */
function XPreview({
  project,
  text,
  media,
  count,
  limit,
}: {
  project?: (Pick<Project, 'name' | 'x_username' | 'logo'> & { caption_preset?: CaptionPreset }) | null
  text: string
  media: Array<{ tweetIndex: number; asset: Asset }>
  count: number
  limit: number
}) {
  const preset = captionPresetOf(project?.caption_preset)
  const guide = CAPTION_PRESET_GUIDE[preset]
  const inRange = count === 0 || (count >= guide.min && count <= guide.max)
  return (
    <div className="pg-x-preview mx-auto w-full max-w-[420px] rounded-[28px] border border-black/10 bg-white p-4 shadow-[0_12px_32px_rgba(70,60,130,0.14)] dark:border-white/15 dark:bg-black">
      <p className="mb-3 text-[11px] font-extrabold tracking-[0.14em] text-neutral-500 uppercase dark:text-neutral-400">
        X preview
      </p>
      <div className="flex items-center gap-2.5">
        <PreviewAvatar project={project} />
        <div className="min-w-0">
          <p className="truncate text-[15px] font-extrabold text-black dark:text-white">{project?.name ?? 'Project'}</p>
          <p className="truncate text-[13px] text-neutral-500 dark:text-neutral-400">@{project?.x_username ?? 'project'}</p>
        </div>
      </div>
      <p className="mt-3 text-[15px] leading-snug break-words whitespace-pre-wrap text-black dark:text-white">
        {text || 'Your caption will show here, block by block.'}
      </p>
      {media.length > 0 ? (
        <div className="mt-3 space-y-2">
          {media.map((m) => (
            <PreviewMedia key={m.asset.id} asset={m.asset} />
          ))}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-neutral-200 pt-3 text-[11px] font-bold text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
        <span className={count > limit ? 'text-rose-600' : ''}>
          {count.toLocaleString()} / {limit.toLocaleString()} characters
        </span>
        <span aria-hidden>·</span>
        <span className={inRange ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
          {CAPTION_PRESET_LABEL[preset]} target {guide.min}-{guide.max}
        </span>
      </div>
    </div>
  )
}

function PreviewMedia({ asset }: { asset: Asset }) {
  const url = useAssetUrl(asset.r2_key)
  const isVideo = asset.mime_type.startsWith('video/')
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-neutral-100 ring-1 ring-neutral-200 dark:bg-neutral-900 dark:ring-neutral-800">
      {url.data ? (
        isVideo ? (
          <video src={url.data} controls className="h-full w-full object-cover" />
        ) : (
          <img src={url.data} alt={asset.alt_text ?? asset.filename} className="h-full w-full object-cover" />
        )
      ) : (
        <div className="flex h-full w-full items-center justify-center text-sm font-bold text-neutral-600">
          16:9 media
        </div>
      )}
      {asset.source_prompt_id ? (
        <span className="absolute bottom-2 left-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold text-white">
          Made with saved prompt
        </span>
      ) : null}
    </div>
  )
}
