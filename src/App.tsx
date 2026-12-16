import { Suspense, lazy } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import RequireAuth from './features/auth/RequireAuth'
import { useAuth } from './features/auth/context'
import { isSupabaseConfigured } from './lib/env'
import HomePage from './pages/HomePage'
import LoginPage from './pages/LoginPage'
import { Skeleton, SparkleLogo } from './components/ui'
import TabBar, { type TabBarActive } from './components/TabBar'

// Authed pages are split into their own chunks: the landing/login load
// stays tiny and each heavy screen (editor, settings, shares…) downloads
// only when first visited, then stays cached.
const DashboardPage = lazy(() => import('./pages/DashboardPage'))
const ProjectDetailPage = lazy(() => import('./pages/ProjectDetailPage'))
const PostEditorPage = lazy(() => import('./pages/PostEditorPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))
const PromptLibraryPage = lazy(() => import('./pages/PromptLibraryPage'))
const ArtworksPage = lazy(() => import('./pages/ArtworksPage'))
const SharesPage = lazy(() => import('./pages/SharesPage'))
const HistoryPage = lazy(() => import('./pages/HistoryPage'))
const StudioPage = lazy(() => import('./pages/StudioPage'))
const CommandPalette = lazy(() => import('./components/CommandPalette'))

/** Root: logged-in users open straight on the Dashboard (this is also the
 * installed app's start_url); logged-out visitors see the landing page. */
function RootRoute() {
  const { session, loading } = useAuth()
  if (isSupabaseConfigured && loading) return <PageFallback />
  if (session) return <Navigate to="/dashboard" replace />
  return <HomePage />
}

/** Login is pointless with a live session: go straight to the Dashboard. */
function LoginRoute() {
  const { session, loading } = useAuth()
  if (isSupabaseConfigured && loading) return <PageFallback />
  if (session) return <Navigate to="/dashboard" replace />
  return <LoginPage />
}

function PageFallback() {
  // Skeleton shell in the app's own shape (logo + title + tiles) so a
  // slow chunk/auth check reads as "PostGen loading", not a blank flash.
  return (
    <div className="pg-shell" role="status" aria-label="Loading PostGen">
      <div className="mx-auto max-w-[440px] px-5 pt-8 sm:max-w-[560px]">
        <div className="flex items-center gap-2.5">
          <SparkleLogo size={46} />
          <div>
            <p className="pg-title text-lg leading-none text-ink">PostGen</p>
            <p className="mt-1 text-[11px] font-bold text-ink-soft">X Post Studio</p>
          </div>
        </div>
        <Skeleton className="mt-6 h-9 w-52 rounded-full" />
        <div className="mt-5 grid grid-cols-2 gap-3">
          <Skeleton className="h-[136px] rounded-[28px]" />
          <Skeleton className="h-[136px] rounded-[28px]" />
          <Skeleton className="h-[136px] rounded-[28px]" />
          <Skeleton className="h-[136px] rounded-[28px]" />
        </div>
        <span className="sr-only">Loading…</span>
      </div>
    </div>
  )
}

/**
 * Bottom nav persistence: Dashboard / Plan / Inbox / Settings render
 * their own TabBar (Dashboard's "+" opens its create sheet). The other
 * main screens used to lose the nav entirely, stranding the user on
 * Back-only navigation, so App supplies it there. Deliberately NOT on
 * the post editor or project detail: both have their own sticky action
 * dock, and stacking the tab bar over it would cover Save/Post on X.
 */
const APP_TABBAR: Record<string, TabBarActive> = {
  '/prompts': 'none',
  '/Artworks': 'none',
  '/artworks': 'none',
  '/studio': 'none',
  '/profile': 'settings',
}

function AppTabBar() {
  const { session } = useAuth()
  const { pathname } = useLocation()
  const active = APP_TABBAR[pathname]
  if (!session || !active) return null
  return <TabBar active={active} />
}

export default function App() {
  return (
    <>
      <Suspense fallback={null}>
        <CommandPalette />
      </Suspense>
      <AppTabBar />
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<RootRoute />} />
          <Route path="/login" element={<LoginRoute />} />
          <Route
            path="/dashboard"
            element={
              <RequireAuth>
                <DashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/projects/:id"
            element={
              <RequireAuth>
                <ProjectDetailPage />
              </RequireAuth>
            }
          />
          <Route
            path="/projects/:id/posts/new"
            element={
              <RequireAuth>
                <PostEditorPage />
              </RequireAuth>
            }
          />
          <Route
            path="/posts/:id"
            element={
              <RequireAuth>
                <PostEditorPage />
              </RequireAuth>
            }
          />
          <Route
            path="/prompts"
            element={
              <RequireAuth>
                <PromptLibraryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/Artworks"
            element={
              <RequireAuth>
                <ArtworksPage />
              </RequireAuth>
            }
          />
          <Route
            path="/history"
            element={
              <RequireAuth>
                <HistoryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/planner"
            element={
              <RequireAuth>
                <HistoryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/shares"
            element={
              <RequireAuth>
                <SharesPage />
              </RequireAuth>
            }
          />
          <Route
            path="/studio"
            element={
              <RequireAuth>
                <StudioPage />
              </RequireAuth>
            }
          />
          <Route
            path="/settings"
            element={
              <RequireAuth>
                <SettingsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/profile"
            element={
              <RequireAuth>
                <ProfilePage />
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  )
}
