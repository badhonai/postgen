import { useState } from 'react'
import { forgetRecipient, getRecentRecipients } from '../../lib/recipients'
import { cn } from '../../lib/cn'

/**
 * Quick-select chips for emails used in past sends. Tap one to fill the
 * recipient field; tap its ✕ to forget it. Parents remount via `key`
 * re-read the list right after a send (when a new email gets saved).
 */
export default function RecentRecipients({
  value,
  onPick,
}: {
  value?: string
  onPick: (email: string) => void
}) {
  const [list, setList] = useState<string[]>(getRecentRecipients)

  if (list.length === 0) return null

  return (
    <div className="mt-2">
      <p className="text-[10px] font-extrabold tracking-[0.12em] text-ink-soft uppercase">Recent — tap to reuse</p>
      <div className="pg-scroll mt-1.5 flex gap-1.5 overflow-x-auto pb-1">
        {list.map((email) => {
          const active = value?.trim().toLowerCase() === email.toLowerCase()
          return (
            <span
              key={email}
              className={cn(
                'flex min-h-11 shrink-0 items-center gap-1 rounded-full pr-1 pl-3 text-xs font-bold transition',
                active ? 'bg-ink text-white' : 'bg-white/55 text-ink hover:bg-white/80 dark:bg-white/10 dark:hover:bg-white/15',
              )}
            >
              <button type="button" onClick={() => onPick(email)} className="flex min-h-11 max-w-52 items-center truncate">
                ✉️ {email}
              </button>
              <button
                type="button"
                aria-label={`Forget ${email}`}
                title="Forget this email"
                onClick={() => setList(forgetRecipient(email))}
                className={cn(
                  'flex h-11 w-11 items-center justify-center rounded-full text-[11px]',
                  active ? 'bg-white/20 text-white' : 'bg-ink/8 text-ink-soft hover:text-ink',
                )}
              >
                ✕
              </button>
            </span>
          )
        })}
      </div>
    </div>
  )
}
