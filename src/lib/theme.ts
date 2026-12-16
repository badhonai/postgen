export const ACCENTS = [
  { id: 'emerald', label: 'Emerald' },
  { id: 'violet', label: 'Violet' },
  { id: 'amber', label: 'Amber' },
  { id: 'rose', label: 'Rose' },
] as const

export type AccentId = (typeof ACCENTS)[number]['id']

const STORAGE_KEY = 'postgen.accent'

export function getAccent(): AccentId {
  let saved: string | null = null
  try { saved = localStorage.getItem(STORAGE_KEY) } catch { /* blocked storage */ }
  return (ACCENTS.some((a) => a.id === saved) ? saved : 'emerald') as AccentId
}

/** Dark splash/chrome color. Must match manifest background_color and
 *  theme_color plus html[data-theme='dark'] in index.css, so the
 *  installed-app splash, status bar and first screen are one color. */
export const DARK_SHELL = '#141126'

function setMeta(name: string, content: string): void {
  let meta = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = name
    document.head.appendChild(meta)
  }
  // The in-app theme is authoritative: a media attribute would let the
  // OS scheme override it (dark phone + light app, or the reverse).
  meta.removeAttribute('media')
  meta.content = content
}

/** Keep the mobile browser chrome tint matched to the shell. */
function syncThemeColor(): void {
  const dark = document.documentElement.dataset.theme === 'dark'
  const top = getComputedStyle(document.documentElement).getPropertyValue('--shell-1').trim()
  const bg = dark ? DARK_SHELL : top || '#cfe0f7'
  setMeta('theme-color', bg)
  setMeta('color-scheme', dark ? 'dark' : 'light')
  document.documentElement.style.backgroundColor = bg
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
}

export function applyAccent(id: AccentId): void {
  document.documentElement.dataset.accent = id
  // Accent changes the light shell tint, so the chrome follows it too.
  syncThemeColor()
  try { localStorage.setItem(STORAGE_KEY, id) } catch { /* blocked storage */ }
}

/** Called once at boot so the saved accent applies before first paint. */
export function initAccent(): void {
  applyAccent(getAccent())
}

export type ThemeMode = 'light' | 'dark'

const THEME_KEY = 'postgen.theme'

export function getTheme(): ThemeMode {
  try {
    return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function applyTheme(mode: ThemeMode): void {
  document.documentElement.dataset.theme = mode
  syncThemeColor()
  try {
    localStorage.setItem(THEME_KEY, mode)
  } catch {
    /* private mode — theme just won't persist */
  }
}

/** Called once at boot so the saved theme applies before first paint. */
export function initTheme(): void {
  applyTheme(getTheme())
}
