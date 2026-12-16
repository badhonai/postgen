import { useState } from 'react'
import type { ImagePrompt } from './api'
import { Button } from '../../components/ui'
import { RefThumbRow } from './PromptCard'

type Props = {
  prompt: ImagePrompt
  projectNames?: string[]
  deletePending: boolean
  deleteError?: string | null
  onClose: () => void
  onEdit: () => void
  onDelete: () => void
  onSend?: () => void
}

/**
 * What a card opens: the whole prompt, its notes and its references, with edit
 * and delete one tap away. The list never has to grow to fit any of this.
 */
export default function PromptDetailSheet({
  prompt,
  projectNames = [],
  deletePending,
  deleteError,
  onClose,
  onEdit,
  onDelete,
  onSend,
}: Props) {
  const refs = prompt.reference_asset_ids ?? []
  const [confirming, setConfirming] = useState(false)

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-ink/35 backdrop-blur-[2px]"
      />

      <section
        role="dialog"
        aria-modal="true"
        aria-label={prompt.name}
        className="pg-glass-strong pg-scroll relative mx-auto max-h-[90dvh] w-full max-w-[440px] overflow-y-auto rounded-t-[28px] px-5 pt-2.5 pb-7"
        style={{ animation: 'pg-sheet-up 0.26s cubic-bezier(0.22, 1, 0.36, 1)' }}
      >
        <div className="mx-auto h-1.5 w-10 rounded-full bg-ink/15" />

        <div className="mt-3 flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 title={prompt.name} className="pg-title line-clamp-2 text-lg leading-tight break-words text-ink">{prompt.name}</h2>
            <p className="mt-0.5 text-[11px] font-bold text-ink-soft">
              {refs.length === 0
                ? 'No cover image'
                : `${refs.length} cover${refs.length === 1 ? '' : 's'}`}
              {' · '}
              {projectNames.length ? `For: ${projectNames.join(', ')}` : 'Global · all projects'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="pg-glass flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink transition active:scale-95"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {refs.length > 0 ? (
          <div className="mt-4">
            <span className="text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
              Cover — how the output looks
            </span>
            <div className="mt-2">
              <RefThumbRow ids={refs} />
            </div>
            <p className="mt-2 text-[11px] leading-relaxed font-semibold text-ink-soft">
              {prompt.use_reference_images
                ? 'Generation reference is ON — agents may feed these images to the image model as references.'
                : 'Cover only — agents never feed these images to the image model. Turn on “Use as generation reference” in Edit if you want that.'}
            </p>
          </div>
        ) : null}

        {(prompt.color_codes ?? []).length > 0 ? (
          <div className="mt-4">
            <span className="text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
              Color codes
            </span>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(prompt.color_codes ?? []).map((c) => (
                <span
                  key={c}
                  className="flex items-center gap-1.5 rounded-full bg-white/55 py-1 pr-2.5 pl-1.5 text-[11px] font-extrabold text-ink"
                >
                  <span className="h-3.5 w-3.5 rounded-full ring-1 ring-white/80" style={{ background: c }} />
                  {c}
                </span>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] font-semibold text-ink-soft">
              Generated images must use this palette.
            </p>
          </div>
        ) : null}

        <div className="mt-4">
          <span className="text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
            The prompt
          </span>
          {prompt.prompt?.trim() ? (
            <p className="pg-glass mt-2 rounded-[18px] p-3.5 text-sm leading-relaxed font-semibold break-words whitespace-pre-wrap text-ink">
              {prompt.prompt}
            </p>
          ) : (
            <div className="pg-glass mt-2 rounded-[18px] p-3.5 text-center">
              <p className="text-sm font-semibold text-ink-soft">
                This prompt has no text yet, so the agent has nothing to use.
              </p>
              <Button className="mt-3 min-h-11" onClick={onEdit}>
                Add prompt text
              </Button>
            </div>
          )}
        </div>

        {prompt.notes?.trim() ? (
          <div className="mt-4">
            <span className="text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
              Notes
            </span>
            <p className="mt-2 text-xs leading-relaxed font-semibold text-ink-soft">
              {prompt.notes}
            </p>
          </div>
        ) : null}

        {confirming ? (
          <div className="mt-5 flex flex-wrap items-center gap-2 rounded-[16px] bg-rose-soft/60 p-2.5">
            <p className="min-w-0 flex-1 text-xs font-bold text-rose-700">Delete this prompt?</p>
            <Button
              variant="ghost"
              className="flex min-h-11 items-center px-4 py-1 text-xs"
              disabled={deletePending}
              onClick={() => setConfirming(false)}
            >
              Keep
            </Button>
            <Button
              variant="danger"
              className="flex min-h-11 items-center gap-2 px-4 py-1 text-xs whitespace-nowrap"
              disabled={deletePending}
              aria-busy={deletePending}
              onClick={onDelete}
            >
              {deletePending ? (
                <span aria-hidden="true" className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : null}
              {deletePending ? 'Deleting…' : 'Delete'}
            </Button>
          </div>
        ) : (
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button variant="danger" className="min-h-11" onClick={() => setConfirming(true)}>
              Delete
            </Button>
            {onSend ? (
              <Button variant="ghost" className="min-h-11" onClick={onSend}>
                Send ✉️
              </Button>
            ) : null}
            <Button className="ml-auto min-h-11" onClick={onEdit}>
              Edit
            </Button>
          </div>
        )}
        {deleteError ? (
          <p className="mt-3 rounded-2xl border border-rose-300/70 bg-rose-soft/60 p-3 text-xs font-bold text-rose-700">
            {deleteError}
          </p>
        ) : null}
      </section>
    </div>
  )
}
