import type { Asset } from '../../lib/types'
import { ASSET_KIND_LABEL, ASSET_KINDS } from '../../lib/types'
import { aspectLabel, formatBytes, useAssetUrl } from '../../lib/media'
import { cn } from '../../lib/cn'
import { Button, Select } from '../../components/ui'

export default function AssetThumb({
  asset,
  selected,
  selectable,
  isLogo,
  onSelect,
  onDelete,
  onSetLogo,
  onSetKind,
}: {
  asset: Asset
  selected?: boolean
  selectable?: boolean
  isLogo?: boolean
  onSelect?: (asset: Asset) => void
  onDelete?: (asset: Asset) => void
  onSetLogo?: (asset: Asset) => void
  onSetKind?: (asset: Asset, kind: string) => void
}) {
  const url = useAssetUrl(asset.r2_key)
  const isImage = asset.mime_type.startsWith('image/')
  const aspect = aspectLabel(asset)

  return (
    <div
      className={cn(
        'pg-glass pg-cv group relative overflow-hidden rounded-[22px]',
        selected ? 'ring-2 ring-ink' : '',
        selectable ? 'cursor-pointer hover:bg-white/70' : '',
      )}
      onClick={selectable ? () => onSelect?.(asset) : undefined}
      onKeyDown={
        selectable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') onSelect?.(asset)
            }
          : undefined
      }
      role={selectable ? 'button' : undefined}
      tabIndex={selectable ? 0 : undefined}
    >
      <div className="flex h-28 items-center justify-center bg-white/35">
        {isImage && url.data ? (
          <img
            src={url.data}
            alt={asset.alt_text ?? asset.filename}
            width={asset.width ?? undefined}
            height={asset.height ?? undefined}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="text-3xl">{asset.mime_type.startsWith('video/') ? '🎬' : '📄'}</span>
        )}
      </div>
      {isLogo ? (
        <span className="absolute top-1.5 left-1.5 rounded-full bg-butter px-2 py-0.5 text-xs font-bold text-ink shadow-[0_6px_14px_rgba(242,193,78,0.4)]">
          Logo
        </span>
      ) : null}
      <div className="space-y-0.5 p-2.5">
        <p className="truncate text-xs font-bold text-ink" title={asset.filename}>
          {asset.filename}
        </p>
        <p className="text-xs font-semibold text-ink-soft">
          {formatBytes(asset.size_bytes)}
          {aspect ? ` · ${aspect}` : ''}
        </p>
        {onSetKind ? (
          <Select
            className="mt-1 w-full py-1.5 text-xs"
            value={ASSET_KINDS.includes(asset.kind as (typeof ASSET_KINDS)[number]) ? asset.kind : 'other'}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onSetKind(asset, e.target.value)}
          >
            {ASSET_KINDS.map((k) => (
              <option key={k} value={k}>
                {ASSET_KIND_LABEL[k] ?? k}
              </option>
            ))}
            {!ASSET_KINDS.includes(asset.kind as (typeof ASSET_KINDS)[number]) ? (
              <option value={asset.kind}>{asset.kind}</option>
            ) : null}
          </Select>
        ) : (
          <p className="text-xs font-semibold text-ink-soft">{asset.kind}</p>
        )}
        {onSetLogo && isImage && !isLogo ? (
          <button
            type="button"
            className="mt-1 text-xs font-bold text-ink underline underline-offset-2"
            onClick={(e) => {
              e.stopPropagation()
              onSetLogo(asset)
            }}
          >
            Set as logo
          </button>
        ) : null}
      </div>
      {onDelete ? (
        <Button
          variant="ghost"
          aria-label={`Delete ${asset.filename}`}
          className="absolute top-0 right-0 flex h-11 w-11 items-center justify-center rounded-full bg-white/70 p-0 text-xs opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
          onClick={(e) => {
            e.stopPropagation()
            onDelete(asset)
          }}
        >
          ✕
        </Button>
      ) : null}
    </div>
  )
}
