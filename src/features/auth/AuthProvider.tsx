import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../../lib/supabase'
import { forgetAccount, rememberAccount } from '../../lib/accounts'
import { AuthContext } from './context'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(() => !!supabase)
  const queryClient = useQueryClient()
  const lastUserId = useRef<string | null>(null)
  // Query keys are not user-scoped: never let one account's cached
  // projects/posts/settings show under another account in the same tab.
  const applySession = (next: Session | null) => {
    const nextId = next?.user?.id ?? null
    if (lastUserId.current !== null && lastUserId.current !== nextId) queryClient.clear()
    if (nextId) lastUserId.current = nextId
    setSession(next)
    rememberAccount(next)
    setLoading(false)
  }

  useEffect(() => {
    if (!supabase) return
    void supabase.auth
      .getSession()
      .then(({ data }) => applySession(data.session))
      .catch(() => setLoading(false))
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      applySession(next)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const signOut = async () => {
    // A signed-out account's refresh token is revoked — keeping it in
    // the switcher would offer a switch that can only fail.
    if (session?.user) forgetAccount(session.user.id)
    await supabase?.auth.signOut()
    queryClient.clear()
    lastUserId.current = null
    setSession(null)
  }

  return (
    <AuthContext.Provider value={{ session, user: session?.user ?? null, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}
