import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { BrandVoice, CaptionPreset, OfficialLink, Project } from '../../lib/types'
import { CAPTION_PRESETS, CAPTION_PRESET_LABEL } from '../../lib/types'
import { Button, ErrorBox, Field, Input, Select, Textarea } from '../../components/ui'
import BrandVoiceEditor from './BrandVoiceEditor'
import type { ProjectInput } from './api'
import { EMPTY_PROJECT_INPUT, projectInputOf } from './api'

type QueuedFile = { file: File; url: string; kind: string }

const LOGO_SLOTS = [
  { kind: 'logo_full', label: 'Full logo', hint: 'Complete lockup' },
  { kind: 'logo_icon', label: 'Icon / mark', hint: 'Symbol only' },
  { kind: 'logo_transparent_name', label: 'Transparent + name', hint: 'Used in generated images' },
] as const

const STEPS = ['Identity', 'About', 'Content'] as const

function csvToList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function listToCsv(list: string[] | undefined): string {
  return (list ?? []).join(', ')
}

function StepLabel({ children }: { children: string }) {
  return (
    <p className="text-[11px] font-extrabold tracking-[0.14em] text-ink-soft uppercase">
      {children}
    </p>
  )
}

/**
 * Comma-separated list input that keeps the RAW text while typing
 * (commas and trailing spaces must survive keystrokes) and exposes the
 * parsed array to the form.
 */
function CsvInput({
  value,
  onChange,
  placeholder,
}: {
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
}) {
  const [text, setText] = useState(() => listToCsv(value))
  return (
    <Input
      className="min-h-11"
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        onChange(csvToList(e.target.value))
      }}
      placeholder={placeholder}
    />
  )
}

function LogoAssetsField({
  queued,
  logoIndex,
  onAdd,
  onRemove,
  onLogoIndex,
}: {
  queued: QueuedFile[]
  logoIndex: number | null
  onAdd: (files: QueuedFile[]) => void
  onRemove: (index: number) => void
  onLogoIndex: (index: number | null) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const pendingKind = useRef('other')
  const effectiveLogo =
    logoIndex ?? queued.findIndex((q) => q.file.type.startsWith('image/'))
  const pick = (kind: string) => {
    pendingKind.current = kind
    inputRef.current?.click()
  }

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          if (files.length) {
            onAdd(files.map((file) => ({ file, url: URL.createObjectURL(file), kind: pendingKind.current })))
          }
          if (inputRef.current) inputRef.current.value = ''
        }}
      />

      {/* three labelled logo slots — the agent's brand_logo variants */}
      <div className="grid grid-cols-3 gap-2">
        {LOGO_SLOTS.map((slot) => {
          const idx = queued.findIndex((q) => q.kind === slot.kind)
          const q = idx >= 0 ? queued[idx] : null
          return (
            <button
              key={slot.kind}
              type="button"
              onClick={() => pick(slot.kind)}
              aria-label={`Add ${slot.label}`}
              className="flex min-h-[88px] flex-col items-center justify-center gap-1 overflow-hidden rounded-[18px] border-2 border-dashed border-white/80 bg-white/40 px-1.5 py-2 text-center transition hover:bg-white/60 active:scale-95"
            >
              {q ? (
                <>
                  <img src={q.url} alt={q.file.name} className="h-9 w-full rounded-[10px] object-contain" />
                  <span className="text-[10px] leading-tight font-extrabold text-ink">{slot.label} ✓</span>
                </>
              ) : (
                <>
                  <span className="text-lg leading-none font-extrabold text-ink-soft">+</span>
                  <span className="text-[10px] leading-tight font-extrabold text-ink">{slot.label}</span>
                  <span className="text-[9px] leading-tight font-bold text-ink-soft">{slot.hint}</span>
                </>
              )}
            </button>
          )
        })}
      </div>
      <p className="mt-1.5 text-[11px] font-semibold text-ink-soft">
        Tip: add <strong className="text-ink">Transparent + name</strong> (PNG) — your agent uses it in
        generated images. No transparent logo? The agent will ask instead of inventing one.
      </p>

      <div className="mt-3 flex items-start gap-3">
        <button
          type="button"
          onClick={() => pick('other')}
          aria-label="Add logo & assets"
          className="flex h-[72px] w-[72px] shrink-0 flex-col items-center justify-center gap-1 rounded-full border-2 border-dashed border-white/80 bg-white/40 text-ink transition hover:bg-white/60 active:scale-95"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
          <span className="text-[9px] font-extrabold text-ink-soft">Assets</span>
        </button>

        {queued.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {queued.map((q, i) => (
              <div
                key={q.url}
                className={`group relative h-[72px] w-[72px] overflow-hidden rounded-[18px] border bg-white/70 ${
                  effectiveLogo === i
                    ? 'border-butter-deep ring-2 ring-butter-deep'
                    : 'border-white/80'
                }`}
              >
                <button
                  type="button"
                  className="block h-full w-full"
                  onClick={() => onLogoIndex(effectiveLogo === i ? null : i)}
                  title="Set as project logo"
                >
                  {q.file.type.startsWith('image/') ? (
                    <img src={q.url} alt={q.file.name} className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full items-center justify-center text-3xl">🎬</span>
                  )}
                </button>
                <span className="absolute bottom-1 left-1 max-w-[62px] truncate rounded-full bg-ink/70 px-1.5 py-0.5 text-[8px] font-bold text-white">
                  {q.kind === 'other' ? 'asset' : q.kind.replace('logo_', '').replaceAll('_', ' ')}
                </span>
                {effectiveLogo === i ? (
                  <span className="absolute top-1 left-1 rounded-full bg-butter px-1.5 py-0.5 text-[9px] font-bold text-ink">
                    Logo
                  </span>
                ) : null}
                <button
                  type="button"
                  aria-label="Remove"
                  className="absolute top-0 right-0 flex h-11 w-11 items-start justify-end rounded-full p-1"
                  onClick={() => onRemove(i)}
                >
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-ink/75 text-[10px] leading-4 text-white">✕</span>
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export default function ProjectForm({
  initial,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  initial?: Project
  busy: boolean
  error?: string | null
  onSubmit: (input: ProjectInput) => void
  onCancel: () => void
}) {
  const [step, setStep] = useState(0)
  const [draft, setDraft] = useState<ProjectInput>(initial ? projectInputOf(initial) : EMPTY_PROJECT_INPUT)
  const set = (patch: Partial<ProjectInput>) => setDraft((d) => ({ ...d, ...patch }))
  const setVoice = (brandVoice: BrandVoice) => set({ brandVoice })

  const [links, setLinks] = useState<OfficialLink[]>(draft.officialLinks)
  const [queued, setQueued] = useState<QueuedFile[]>([])
  const [logoIndex, setLogoIndex] = useState<number | null>(null)

  // release object URLs on unmount
  useEffect(() => {
    return () => queued.forEach((q) => URL.revokeObjectURL(q.url))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const addQueued = (files: QueuedFile[]) => setQueued((q) => [...q, ...files])
  const removeQueued = (index: number) => {
    setQueued((q) => {
      URL.revokeObjectURL(q[index].url)
      return q.filter((_, i) => i !== index)
    })
    setLogoIndex((li) => (li === null ? null : li === index ? null : li > index ? li - 1 : li))
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (step < STEPS.length - 1) {
      setStep(step + 1)
      return
    }
    if (!draft.name.trim()) {
      setStep(0)
      return
    }
    onSubmit({
      ...draft,
      officialLinks: links,
      newAssets: queued.map((q) => q.file),
      newAssetKinds: queued.map((q) => q.kind),
      newLogoIndex:
        logoIndex ?? (queued.findIndex((q) => q.kind === 'logo_full') >= 0
          ? queued.findIndex((q) => q.kind === 'logo_full')
          : null),
    })
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      {/* progress */}
      <div>
        <div className="flex gap-1.5">
          {STEPS.map((label, i) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              aria-current={i === step ? 'step' : undefined}
              onClick={() => setStep(i)}
              className="flex min-h-11 flex-1 items-center"
            >
              <span
                className={`h-2 w-full rounded-full transition ${
                  i <= step
                    ? 'bg-butter shadow-[0_4px_12px_rgba(242,193,78,0.5)]'
                    : 'bg-white/55'
                }`}
              />
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] font-extrabold tracking-[0.14em] text-ink-soft uppercase">
          Step {step + 1} · {STEPS[step]}
        </p>
      </div>

      {error ? <ErrorBox message={error} /> : null}

      {/* ── Step 1 · Identity ── */}
      {step === 0 ? (
        <div key="s0" className="space-y-5">
          <div>
            <StepLabel>Logo & assets</StepLabel>
            <div className="mt-2.5">
              <LogoAssetsField
                queued={queued}
                logoIndex={logoIndex}
                onAdd={addQueued}
                onRemove={removeQueued}
                onLogoIndex={setLogoIndex}
              />
            </div>
          </div>
          <Field label="Project name">
            <Input
              className="min-h-11"
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
              placeholder="My DeFi Protocol"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="X username">
              <Input
                className="min-h-11"
                value={draft.xUsername}
                onChange={(e) => set({ xUsername: e.target.value })}
                placeholder="myprotocol"
              />
            </Field>
            <Field label="Website">
              <Input
                className="min-h-11"
                type="url"
                value={draft.websiteUrl}
                onChange={(e) => set({ websiteUrl: e.target.value })}
                placeholder="https://…"
              />
            </Field>
          </div>
        </div>
      ) : null}

      {/* ── Step 2 · About ── */}
      {step === 1 ? (
        <div key="s1" className="space-y-5">
          <Field label="What the project does">
            <Textarea
              rows={5}
              value={draft.description}
              onChange={(e) => set({ description: e.target.value })}
              placeholder="One short summary — audience, phase, what makes it different."
            />
          </Field>
          <div>
            <StepLabel>Voice</StepLabel>
            <div className="mt-2.5">
              <BrandVoiceEditor value={draft.brandVoice} onChange={setVoice} />
            </div>
          </div>
        </div>
      ) : null}

      {/* ── Step 3 · Content ── */}
      {step === 2 ? (
        <div key="s2" className="space-y-5">
          <Field label="Content pillars">
            <CsvInput
              value={draft.contentPillars}
              onChange={(next) => set({ contentPillars: next })}
              placeholder="product updates, memes, AMAs"
            />
          </Field>

          <Field label="Sample posts">
            <div className="space-y-2">
              {draft.samplePosts.map((sample, i) => (
                <div key={i} className="flex items-start gap-2">
                  <Textarea
                    rows={2}
                    value={sample}
                    onChange={(e) => {
                      const next = [...draft.samplePosts]
                      next[i] = e.target.value
                      set({ samplePosts: next })
                    }}
                    placeholder="Paste a tweet you love…"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label="Remove sample post"
                    className="min-h-11 min-w-11 shrink-0"
                    onClick={() => set({ samplePosts: draft.samplePosts.filter((_, j) => j !== i) })}
                  >
                    ✕
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="ghost"
                className="min-h-11"
                onClick={() => set({ samplePosts: [...draft.samplePosts, ''] })}
              >
                + Add sample
              </Button>
            </div>
          </Field>

          <Field label="Custom instructions">
            <Textarea
              rows={3}
              value={draft.customInstructions}
              onChange={(e) => set({ customInstructions: e.target.value })}
              placeholder="e.g. Always mention audits. Never comment on price."
            />
            <p className="mt-1 text-[11px] font-semibold text-ink-soft">
              Only what's specific to this project — your global instructions (Settings) always apply too.
            </p>
          </Field>

          <Field label="Caption style">
            <Select
              className="min-h-11"
              value={draft.captionPreset}
              onChange={(e) => set({ captionPreset: e.target.value as CaptionPreset })}
            >
              {CAPTION_PRESETS.map((preset) => (
                <option key={preset} value={preset}>
                  {CAPTION_PRESET_LABEL[preset]}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-[11px] font-semibold text-ink-soft">
              Agents follow this length and block style for this project.
            </p>
          </Field>

          <Field label="Image theme">
            <Textarea
              rows={2}
              value={draft.imageTheme}
              onChange={(e) => set({ imageTheme: e.target.value })}
              placeholder="e.g. Yellow and black, huge bold type, horse silhouette watermark"
            />
            <p className="mt-1 text-[11px] font-semibold text-ink-soft">
              Current X visual theme. Agents check and match it before generating images.
            </p>
          </Field>

          <Field label="Image theme colors">
            <CsvInput
              value={draft.imageThemeColors}
              onChange={(next) => set({ imageThemeColors: next })}
              placeholder="#FFC400, #000000, #FFFFFF"
            />
          </Field>

          <Field label="Official links">
            <div className="space-y-2">
              {links.map((link, i) => (
                <div key={i} className="flex items-center gap-2">
                  <div className="w-[84px] shrink-0">
                    <Input
                      className="min-h-11"
                      value={link.label}
                      onChange={(e) => {
                        const next = [...links]
                        next[i] = { ...next[i], label: e.target.value }
                        setLinks(next)
                      }}
                      placeholder="Label"
                    />
                  </div>
                  <Input
                    className="min-h-11 min-w-0 flex-1"
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={link.url}
                    onChange={(e) => {
                      const next = [...links]
                      next[i] = { ...next[i], url: e.target.value }
                      setLinks(next)
                    }}
                    placeholder="https://…"
                  />
                  <button
                    type="button"
                    aria-label="Remove link"
                    onClick={() => setLinks(links.filter((_, j) => j !== i))}
                    className="pg-glass flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-ink-soft transition active:scale-95"
                  >
                    ✕
                  </button>
                </div>
              ))}
              <Button
                type="button"
                variant="ghost"
                className="min-h-11"
                onClick={() => setLinks([...links, { label: '', url: '' }])}
              >
                + Add link
              </Button>
            </div>
          </Field>
        </div>
      ) : null}

      {/* footer */}
      <div className="pg-sheet-footer sticky bottom-0 -mx-6 -mb-2 flex gap-3 px-6 pt-4 pb-[max(env(safe-area-inset-bottom),0.5rem)]">
        {step > 0 ? (
          <Button type="button" variant="ghost" className="min-h-11" onClick={() => setStep(step - 1)} disabled={busy}>
            Back
          </Button>
        ) : (
          <Button type="button" variant="ghost" className="min-h-11" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          disabled={busy || (step === STEPS.length - 1 && !draft.name.trim())}
          aria-busy={busy}
          title={
            step === STEPS.length - 1 && !draft.name.trim()
              ? 'Add a project name in step 1 first'
              : undefined
          }
          className="flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap"
        >
          {busy ? (
            <span aria-hidden="true" className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : null}
          {busy
            ? 'Saving…'
            : step < STEPS.length - 1
              ? 'Next →'
              : initial
                ? 'Save changes'
                : 'Create project'}
        </Button>
      </div>
    </form>
  )
}
