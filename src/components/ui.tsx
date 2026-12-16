import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react'
import { cn } from '../lib/cn'

const inputClass =
  'min-h-11 w-full rounded-2xl border border-ink/15 bg-white/85 px-3.5 py-2.5 text-base text-ink sm:text-sm ' +
  'placeholder:text-ink-soft shadow-[0_6px_18px_rgba(70,60,130,0.08)] ' +
  'focus:border-ink/30 focus:outline-none focus:ring-2 focus:ring-ink/35'

export function Button({
  variant = 'primary',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger' | 'accent'
}) {
  const styles = {
    primary:
      'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-bold text-white shadow-[0_10px_24px_rgba(47,43,94,0.32)] ' +
      'hover:brightness-110 active:scale-[0.97] transition disabled:opacity-50 disabled:pointer-events-none',
    accent:
      'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-butter px-5 py-2.5 text-sm font-bold text-ink shadow-[0_10px_24px_rgba(242,193,78,0.42)] ' +
      'hover:brightness-105 active:scale-[0.97] transition disabled:opacity-50 disabled:pointer-events-none',
    ghost:
      'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-ink/15 bg-white/55 px-5 py-2.5 text-sm font-bold text-ink ' +
      'hover:bg-white/75 active:scale-[0.97] transition disabled:opacity-50 disabled:pointer-events-none',
    danger:
      'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-rose-300/70 bg-rose-soft/60 px-5 py-2.5 text-sm font-bold text-rose-700 ' +
      'hover:bg-rose-soft active:scale-[0.97] transition disabled:opacity-50 disabled:pointer-events-none',
  }
  return <button type="button" className={cn(styles[variant], className)} {...props} />
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn('pg-glass rounded-[28px] p-6', className)}>{children}</div>
  )
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-bold text-ink">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs font-semibold text-ink-soft">{hint}</span> : null}
    </label>
  )
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(inputClass, className)} {...props} />
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(inputClass, 'min-h-24', className)} {...props} />
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  // appearance-none hides the native arrow, so draw our own chevron:
  // without it the control reads as a plain text field. The wrapper
  // carries layout classes (flex-1 / w-full / margins) so the chevron
  // stays pinned to the select's right edge at any width.
  const tokens = (className ?? '').split(/\s+/).filter(Boolean)
  const isLayout = (c: string) =>
    /^(flex-1|flex-none|basis-|min-w-|m[trblxy]?-|self-)/.test(c)
  const layout = tokens.filter(isLayout).join(' ')
  const own = tokens.filter((c) => !isLayout(c)).join(' ')
  return (
    <span className={cn('relative block min-w-0', layout)}>
      <select
        className={cn(inputClass, 'appearance-none pr-10', own)}
        {...props}
      />
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-ink-soft"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
    </span>
  )
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex justify-center py-12" role="status" aria-label={label}>
      <div
        aria-hidden="true"
        className="h-7 w-7 animate-spin rounded-full border-[3px] border-ink/20 border-t-ink"
      />
      <span className="sr-only">{label}…</span>
    </div>
  )
}

/** Small inline spinner for buttons (save / sign-in loading states). */
export function ButtonSpinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  )
}

export function Skeleton({
  className,
  label,
}: {
  className?: string
  /** Announced once for the block; omit on repeated rows so screen
   * readers hear a single "Loading" instead of one per tile. */
  label?: string
}) {
  return (
    <div
      className={cn('pg-skeleton rounded-2xl', className)}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  )
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="rounded-2xl border border-rose-300/70 bg-rose-soft/50 px-4 py-3 text-sm font-semibold text-rose-700"
    >
      {message}
    </div>
  )
}

export function ConfigNotice() {
  return (
    <main className="pg-shell mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-4 px-6">
      <h1 className="pg-title text-2xl text-ink">Supabase not configured</h1>
      <p className="font-semibold text-ink-soft">
        Copy <code className="font-bold text-ink">.env.example</code> to{' '}
        <code className="font-bold text-ink">.env</code> and fill in your Supabase URL +
        publishable key (see README.md), then restart the dev server.
      </p>
    </main>
  )
}

/** PostGen's pink-dome mascot logo. */
export function SparkleLogo({ size = 48 }: { size?: number; gradient?: boolean }) {
  // Fixed box + lilac placeholder paint: the logo slot looks intentional
  // before /logo.png arrives instead of flashing empty space, and the
  // header never shifts when it lands.
  return (
    <span
      className="relative inline-block shrink-0 overflow-hidden rounded-[24%] bg-lilac shadow-[0_14px_36px_rgba(70,60,130,0.18)] ring-1 ring-white/70"
      style={{ width: size, height: size }}
    >
      <img
        src="/logo.png"
        alt="PostGen logo"
        width={size}
        height={size}
        decoding="async"
        fetchPriority="high"
        className="block h-full w-full object-cover"
      />
    </span>
  )
}
