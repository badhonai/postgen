import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { signInWithIdentifier } from '../lib/signIn'
import { isSupabaseConfigured } from '../lib/env'
import { useAuth } from '../features/auth/context'
import { Button, ButtonSpinner, ConfigNotice, ErrorBox, SparkleLogo } from '../components/ui'

function BgStars() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="white" className="absolute top-[9%] left-[22%] opacity-70">
        <path d="M12 2c.6 3.2 1.6 5.3 3 6.7 1.4 1.4 3.5 2.4 6.7 3-3.2.6-5.3 1.6-6.7 3-1.4 1.4-2.4 3.5-3 6.7-.6-3.2-1.6-5.3-3-6.7-1.4-1.4-3.5-2.4-6.7-3 3.2-.6 5.3-1.6 6.7-3 1.4-1.4 2.4-3.5 3-6.7z" />
      </svg>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="white" className="absolute top-[22%] right-[14%] opacity-60">
        <path d="M12 2c.6 3.2 1.6 5.3 3 6.7 1.4 1.4 3.5 2.4 6.7 3-3.2.6-5.3 1.6-6.7 3-1.4 1.4-2.4 3.5-3 6.7-.6-3.2-1.6-5.3-3-6.7-1.4-1.4-3.5-2.4-6.7-3 3.2-.6 5.3-1.6 6.7-3 1.4-1.4 2.4-3.5 3-6.7z" />
      </svg>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="white" className="absolute bottom-[16%] left-[12%] opacity-55">
        <path d="M12 2c.6 3.2 1.6 5.3 3 6.7 1.4 1.4 3.5 2.4 6.7 3-3.2.6-5.3 1.6-6.7 3-1.4 1.4-2.4 3.5-3 6.7-.6-3.2-1.6-5.3-3-6.7-1.4-1.4-3.5-2.4-6.7-3 3.2-.6 5.3-1.6 6.7-3 1.4-1.4 2.4-3.5 3-6.7z" />
      </svg>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="white" className="absolute right-[10%] bottom-[28%] opacity-60">
        <path d="M12 2c.6 3.2 1.6 5.3 3 6.7 1.4 1.4 3.5 2.4 6.7 3-3.2.6-5.3 1.6-6.7 3-1.4 1.4-2.4 3.5-3 6.7-.6-3.2-1.6-5.3-3-6.7-1.4-1.4-3.5-2.4-6.7-3 3.2-.6 5.3-1.6 6.7-3 1.4-1.4 2.4-3.5 3-6.7z" />
      </svg>
    </div>
  )
}

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { session } = useAuth()
  const from = (location.state as { from?: string } | null)?.from ?? '/dashboard'

  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (!isSupabaseConfigured) return <ConfigNotice />
  if (session) {
    navigate(from, { replace: true })
    return null
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setError(null)
    setBusy(true)
    try {
      await signInWithIdentifier(identifier, password)
      navigate(from, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="pg-shell relative">
      <BgStars />
      <div className="relative mx-auto flex min-h-[100dvh] max-w-[440px] flex-col items-center justify-center px-6 py-[max(env(safe-area-inset-top),3rem)] pb-[max(env(safe-area-inset-bottom),3rem)] sm:max-w-[480px]">
        <Link to="/" aria-label="PostGen home" className="flex min-h-11 flex-col items-center gap-3 rounded-[28px] focus-visible:ring-2 focus-visible:ring-ink/40 focus-visible:outline-none">
          <SparkleLogo size={132} gradient />
          <span className="pg-title mt-1 text-5xl text-ink">PostGen</span>
        </Link>
        <p className="mt-1 text-base font-bold text-ink-soft">Your private X post studio</p>

        <div className="pg-glass mt-8 w-full rounded-[28px] p-5">
          <form onSubmit={submit} className="space-y-3">
            {error ? <ErrorBox message={error} /> : null}

            <div>
              <label htmlFor="login-identifier" className="mb-1.5 block px-1 text-sm font-extrabold text-ink">
                Email or username
              </label>
              <div className="flex min-h-11 items-center gap-2.5 rounded-2xl border border-ink/15 bg-white/55 px-3.5 py-3 shadow-[0_6px_18px_rgba(70,60,130,0.08)] focus-within:border-ink/30 focus-within:ring-2 focus-within:ring-ink/35">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-soft">
                <rect x="2" y="4" width="20" height="16" rx="3" />
                <path d="M2.5 6.5L12 13l9.5-6.5" />
              </svg>
                <input
                  id="login-identifier"
                  type="text"
                  required
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="you@example.com or your username"
                  className="min-h-11 w-full bg-transparent text-base font-semibold text-ink placeholder:text-ink-soft focus:outline-none sm:text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="mb-1.5 block px-1 text-sm font-extrabold text-ink">
                Password
              </label>
              <div className="flex min-h-11 items-center gap-2.5 rounded-2xl border border-ink/15 bg-white/55 px-3.5 py-3 shadow-[0_6px_18px_rgba(70,60,130,0.08)] focus-within:border-ink/30 focus-within:ring-2 focus-within:ring-ink/35">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-soft">
                <rect x="4" y="11" width="16" height="10" rx="2.5" />
                <path d="M8 11V7a4 4 0 0 1 8 0v4" />
              </svg>
                <input
                  id="login-password"
                  type={showPw ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your password"
                  className="min-h-11 w-full bg-transparent text-base font-semibold text-ink placeholder:text-ink-soft focus:outline-none sm:text-sm"
                />
              <button
                type="button"
                aria-label={showPw ? 'Hide password' : 'Show password'}
                aria-pressed={showPw}
                onClick={() => setShowPw((s) => !s)}
                className="-my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft transition hover:text-ink"
              >
                {showPw ? (
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                    <path d="M9.9 9.9a3 3 0 1 0 4.2 4.2" />
                    <path d="M2 2l20 20" />
                  </svg>
                ) : (
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
                </button>
              </div>
            </div>

            <Button type="submit" disabled={busy} aria-busy={busy} className="w-full py-3">
              {busy ? <ButtonSpinner /> : null}
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </div>

        <p className="mt-5 flex items-start justify-center gap-1.5 text-center text-xs font-semibold text-ink-soft">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="mt-0.5 shrink-0">
            <rect x="4" y="11" width="16" height="10" rx="2.5" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
          <span>
            Invite only — ask the admin for access.
            <span className="mt-0.5 block">No public sign-up.</span>
          </span>
        </p>
      </div>
    </main>
  )
}
