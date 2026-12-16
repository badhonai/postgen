import { useState } from 'react'
import { useSendShare } from './api'
import { SHARE_ITEM_LABEL, type ShareItemType } from '../../lib/types'
import { Button, ErrorBox, Input } from '../../components/ui'
import RecentRecipients from './RecentRecipients'

export type ShareTarget = { itemType: ShareItemType; itemId: string; title: string }

/**
 * Send a project / post / prompt to another PostGen user by their account
 * email. They get it in their Shares inbox and choose to accept or decline —
 * nothing lands in their account until they accept.
 */
export default function ShareDialog({ targets, onClose }: { targets: ShareTarget[]; onClose: () => void }) {
  const send = useSendShare()
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [sent, setSent] = useState(false)

  const submit = async () => {
    if (!email.trim() || targets.length === 0) return
    await send.mutateAsync({ items: targets, recipientEmail: email, message })
    setSent(true)
  }
  const kindLabel =
    targets.length > 0 && targets.every((t) => t.itemType === targets[0].itemType)
      ? `${SHARE_ITEM_LABEL[targets[0].itemType].toLowerCase()}${targets.length > 1 ? 's' : ''}`
      : 'items'

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 cursor-default bg-ink/35 backdrop-blur-[2px]" />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`Send ${kindLabel}`}
        className="pg-glass-strong relative mx-auto max-h-[calc(100dvh-1rem)] w-full max-w-[440px] overflow-y-auto rounded-t-[28px] px-5 pt-2.5 pb-[max(1.75rem,env(safe-area-inset-bottom))]"
        style={{ animation: 'pg-sheet-up 0.26s cubic-bezier(0.22, 1, 0.36, 1)' }}
      >
        <div className="mx-auto h-1.5 w-10 rounded-full bg-ink/15" />
        {sent ? (
          <div className="pt-4 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-mint text-2xl">✉️</div>
            <h2 className="pg-title mt-3 text-xl text-ink">Sent!</h2>
            <p className="mx-auto mt-1.5 max-w-[300px] text-sm leading-relaxed font-semibold text-ink-soft">
              <strong className="text-ink">
                {targets.length === 1 ? targets[0].title : `${targets.length} ${kindLabel}`}
              </strong>{' '}
              {targets.length === 1 ? 'is' : 'are'} on the way to {email.trim()}. They will appear in their
              account only if they accept them from their Shares page.
            </p>
            <Button className="mt-5 w-full" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : (
          <>
            <h2 className="pg-title mt-3 text-xl text-ink">
              Send {kindLabel}
            </h2>
            {targets.length === 0 ? (
              <p className="mt-2 rounded-2xl bg-black/[0.04] px-4 py-3 text-sm font-semibold text-ink-soft dark:bg-white/5">
                Nothing selected to send. Close this and pick an item first.
              </p>
            ) : targets.length === 1 ? (
              <p className="mt-1 text-sm font-semibold break-words text-ink-soft">{targets[0].title || 'Untitled item'}</p>
            ) : (
              <ul className="pg-scroll mt-2 max-h-32 space-y-1 overflow-y-auto pr-1">
                {targets.map((t) => (
                  <li key={`${t.itemType}:${t.itemId}`} className="rounded-[12px] bg-white/55 px-3 py-2 text-sm font-semibold break-words text-ink dark:bg-white/5">
                    {SHARE_ITEM_LABEL[t.itemType]} · {t.title}
                  </li>
                ))}
              </ul>
            )}

            <label className="mt-4 block">
              <span className="text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
                Recipient's PostGen email
              </span>
              <Input
                type="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teammate@example.com"
                className="mt-1.5 w-full"
                autoFocus
              />
              <RecentRecipients value={email} onPick={setEmail} />
              {email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? (
                <span className="mt-1.5 block text-[11px] font-bold text-rose-700 dark:text-rose-300">Enter a full email like name@example.com.</span>
              ) : !email.trim() ? (
                <span className="mt-1.5 block text-[11px] font-semibold text-ink-soft">Enter their PostGen email to enable Send.</span>
              ) : null}
            </label>

            <label className="mt-3 block">
              <span className="text-[11px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">
                Message (optional)
              </span>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={2}
                placeholder="Thought you'd like this…"
                className="mt-1.5 w-full resize-none rounded-[18px] border border-black/10 bg-white/60 px-3.5 py-3 text-[15px] font-semibold text-ink placeholder:text-ink-soft/70 focus:outline-none dark:border-white/15 dark:bg-white/5"
              />
            </label>

            {send.error ? (
              <div className="mt-3">
                <ErrorBox message={send.error instanceof Error ? send.error.message : 'Could not send'} />
              </div>
            ) : null}

            <div className="mt-5 flex gap-2">
              <Button
                className="min-h-11 flex-1 py-3"
                title={!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? 'Enter a valid recipient email first' : targets.length === 0 ? 'Nothing selected to send' : undefined}
                disabled={send.isPending || targets.length === 0 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}
                onClick={() => void submit()}
              >
                {send.isPending ? 'Sending…' : targets.length > 1 ? `Send ${targets.length} items` : 'Send'}
              </Button>
              <Button variant="ghost" className="min-h-11 py-3" onClick={onClose} disabled={send.isPending}>
                Cancel
              </Button>
            </div>
            <p className="mt-3 text-center text-[11px] leading-relaxed font-semibold text-ink-soft">
              They'll find it under Shares → Received and can accept or decline it.
              Nothing is added to their account until they accept, and accepting an
              update overwrites their existing copy.
            </p>
          </>
        )}
      </section>
    </div>
  )
}
