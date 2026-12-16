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
  const [editingText, setEditingText] = useState(false)
  const typeRowRef = useRef<HTMLDivElement>(null)
  const captionRef = useRef<HTMLTextAreaElement>(null)

  const openTextEditor = () => {
    setEditingText(true)
    requestAnimationFrame(() => {
      const el = captionRef.current
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.focus({ preventScroll: true })
      const end = el.value.length
      el.setSelectionRange(end, end)
    })
  }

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
        type={type}
        title={title}
        text={type === 'quote' ? comment || current : current}
        media={mediaHere}
        count={count}
        limit={limit}
        editing={editingText}
        onEdit={openTextEditor}
        onDone={() => setEditingText(false)}
        captionRef={captionRef}
        current={current}
        onTextChange={(v) => setAt(focus, v)}
        source={source}
        onSourceChange={setSource}
        comment={comment}
        onCommentChange={setComment}
        focus={focus}
        tweetCount={tweets.length}
        onAttach={() => setAttachFor(focus)}
        onRemoveMedia={(id) => setAttachments((a) => a.filter((x) => x.asset.id !== id))}
        onMove={move}
        counter={counter}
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

/** Phone-like X preview: the only preview/editor card. Edit opens inline text editing. */
function XPreview({
  project,
  type,
  title,
  text,
  media,
  count,
  limit,
  editing,
  onEdit,
  onDone,
  captionRef,
  current,
  onTextChange,
  source,
  onSourceChange,
  comment,
  onCommentChange,
  focus,
  tweetCount,
  onAttach,
  onRemoveMedia,
  onMove,
  counter,
}: {
  project?: (Pick<Project, 'name' | 'x_username' | 'logo'> & { caption_preset?: CaptionPreset }) | null
  type: PostType
  title: string
  text: string
  media: Array<{ tweetIndex: number; asset: Asset }>
  count: number
  limit: number
  editing: boolean
  onEdit: () => void
  onDone: () => void
  captionRef: React.RefObject<HTMLTextAreaElement | null>
  current: string
  onTextChange: (v: string) => void
  source: string
  onSourceChange: (v: string) => void
  comment: string
  onCommentChange: (v: string) => void
  focus: number
  tweetCount: number
  onAttach: () => void
  onRemoveMedia: (id: string) => void
  onMove: (dir: -1 | 1) => void
  counter: React.ReactNode
}) {
  const preset = captionPresetOf(project?.caption_preset)
  const guide = CAPTION_PRESET_GUIDE[preset]
  const inRange = count === 0 || (count >= guide.min && count <= guide.max)
  const isThread = type === 'thread'
  const rows = Math.min(16, Math.max(4, current.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 34)), 0) + 1))
  return (
    <div className="pg-x-preview mx-auto w-full max-w-[420px] rounded-[28px] border border-black/10 bg-white p-4 shadow-[0_12px_32px_rgba(70,60,130,0.14)] dark:border-white/15 dark:bg-black">
      <div className="mb-3 flex items-center gap-2">
        <p className="text-[11px] font-extrabold tracking-[0.14em] text-neutral-500 uppercase dark:text-neutral-400">
          X preview
        </p>
        <button
          type="button"
          onClick={editing ? onDone : onEdit}
          aria-label={editing ? 'Done editing text' : 'Edit text'}
          aria-pressed={editing}
          className="ml-auto inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-neutral-100 px-3.5 text-[13px] font-extrabold text-black ring-1 ring-neutral-200 transition active:scale-95 dark:bg-neutral-900 dark:text-white dark:ring-neutral-700"
        >
          {editing ? (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5" /></svg>
          ) : (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /><path d="m15 5 4 4" /></svg>
          )}
          {editing ? 'Done' : 'Edit'}
        </button>
      </div>
      <div className="flex items-center gap-2.5">
        <PreviewAvatar project={project} />
        <div className="min-w-0">
          <p className="truncate text-[15px] font-extrabold text-black dark:text-white">{project?.name ?? 'Project'}</p>
          <p className="truncate text-[13px] text-neutral-500 dark:text-neutral-400">@{project?.x_username ?? 'project'}</p>
        </div>
      </div>
      {type === 'article' ? (
        <p className="mt-3 text-xl leading-snug font-extrabold text-black dark:text-white">{title || 'Untitled article'}</p>
      ) : null}
      {editing ? (
        <div className="mt-3">
          {type === 'quote' ? (
            <div className="space-y-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-extrabold tracking-[0.12em] text-neutral-500 uppercase dark:text-neutral-400">Quote</span>
                <textarea ref={captionRef} value={current} onChange={(e) => onTextChange(e.target.value)} rows={4} aria-label="Quote text" placeholder="The quote…" className="w-full resize-none rounded-2xl border border-neutral-200 bg-neutral-50 px-3.5 py-3 text-[15px] leading-relaxed font-semibold text-black placeholder:text-neutral-400 focus:ring-2 focus:ring-neutral-400 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900 dark:text-white" />
              </label>
              <Input value={source} onChange={(e) => onSourceChange(e.target.value)} aria-label="Quote source" placeholder="Who said it? e.g. Vitalik Buterin" className="py-2" />
              <label className="block">
                <span className="mb-1 block text-[11px] font-extrabold tracking-[0.12em] text-neutral-500 uppercase dark:text-neutral-400">Your take</span>
                <textarea value={comment} onChange={(e) => onCommentChange(e.target.value)} rows={3} aria-label="Your take on the quote" placeholder="Your take (optional)" className="w-full resize-none rounded-2xl border border-neutral-200 bg-neutral-50 px-3.5 py-3 text-[15px] leading-relaxed font-semibold text-black placeholder:text-neutral-400 focus:ring-2 focus:ring-neutral-400 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900 dark:text-white" />
              </label>
            </div>
          ) : (
            <textarea
              ref={captionRef}
              value={current}
              onChange={(e) => onTextChange(e.target.value)}
              rows={type === 'article' ? 10 : rows}
              aria-label={type === 'article' ? 'Article body' : type === 'artwork' ? 'Artwork caption' : isThread ? `Tweet ${focus + 1} text` : 'Post text'}
              placeholder={type === 'article' ? 'Write the article — no character limit.' : type === 'artwork' ? 'Caption (optional)…' : isThread ? `Tweet ${focus + 1} — what's the message?` : "What's the message?"}
              className="w-full resize-none rounded-2xl border border-neutral-200 bg-neutral-50 px-3.5 py-3 text-[15px] leading-relaxed font-semibold text-black placeholder:text-neutral-400 focus:ring-2 focus:ring-neutral-400 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
            />
          )}
        </div>
      ) : (
        <button type="button" onClick={onEdit} aria-label="Edit text" className="mt-3 block min-h-11 w-full text-left">
          <span className={`block text-[15px] leading-snug break-words whitespace-pre-wrap ${text ? 'text-black dark:text-white' : 'text-neutral-400 dark:text-neutral-500'}`}>
            {text || 'Your caption will show here, block by block. Tap Edit to write.'}
          </span>
          {type === 'quote' && source ? <span className="mt-1 block text-[13px] font-bold text-neutral-500 dark:text-neutral-400">— {source}</span> : null}
        </button>
      )}
      {media.length > 0 ? (
        <div className="mt-3 space-y-2">
          {media.map((m) => (
            <PreviewMedia key={m.asset.id} asset={m.asset} onRemove={editing ? () => onRemoveMedia(m.asset.id) : undefined} />
          ))}
        </div>
      ) : null}
      {editing && type !== 'quote' ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={onAttach} className="inline-flex min-h-11 items-center rounded-full bg-neutral-100 px-3.5 py-2 text-xs font-extrabold whitespace-nowrap text-black ring-1 ring-neutral-200 transition active:scale-95 dark:bg-neutral-900 dark:text-white dark:ring-neutral-700">
            📎 Attach
          </button>
          {isThread ? (
            <>
              <button type="button" onClick={() => onMove(-1)} disabled={focus === 0} className="inline-flex min-h-11 items-center rounded-full bg-neutral-100 px-3.5 py-2 text-xs font-extrabold whitespace-nowrap text-black ring-1 ring-neutral-200 transition active:scale-95 disabled:opacity-40 dark:bg-neutral-900 dark:text-white dark:ring-neutral-700">← Earlier</button>
              <button type="button" onClick={() => onMove(1)} disabled={focus >= tweetCount - 1} className="inline-flex min-h-11 items-center rounded-full bg-neutral-100 px-3.5 py-2 text-xs font-extrabold whitespace-nowrap text-black ring-1 ring-neutral-200 transition active:scale-95 disabled:opacity-40 dark:bg-neutral-900 dark:text-white dark:ring-neutral-700">Later →</button>
            </>
          ) : null}
          {counter}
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

function PreviewMedia({ asset, onRemove }: { asset: Asset; onRemove?: () => void }) {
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
      {onRemove ? (
        <button type="button" onClick={onRemove} aria-label={`Remove ${asset.filename}`} className="absolute top-2 right-2 flex h-11 w-11 items-center justify-center rounded-full bg-black/70 text-sm font-bold text-white transition active:scale-95">✕</button>
      ) : null}
    </div>
  )
}
