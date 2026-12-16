import { ArrowRight, ListChecks } from 'lucide-react';

export interface PrerequisiteBannerProps {
  title: string;
  description: string;
  actionLabel: string;
  onAction: () => void;
  stepLabel?: string;
  compact?: boolean;
}

export function PrerequisiteBanner({
  title,
  description,
  actionLabel,
  onAction,
  stepLabel,
  compact = false,
}: PrerequisiteBannerProps) {
  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border sm:flex-row sm:items-center sm:justify-between ${
        compact ? 'px-3 py-2.5' : 'px-4 py-3.5'
      }`}
      style={{
        borderColor: 'color-mix(in srgb, var(--corbel-primary) 28%, var(--corbel-border))',
        backgroundColor: 'color-mix(in srgb, var(--corbel-primary) 7%, var(--corbel-card))',
      }}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--corbel-primary) 15%, transparent)',
            color: 'var(--corbel-primary)',
          }}
        >
          <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          {stepLabel && (
            <p
              className="text-[11px] font-semibold uppercase tracking-wide"
              style={{ color: 'var(--corbel-primary)' }}
            >
              {stepLabel}
            </p>
          )}
          <p
            className={`${compact ? 'text-xs' : 'text-sm'} font-semibold`}
            style={{ color: 'var(--corbel-fg)' }}
          >
            {title}
          </p>
          <p
            className="mt-0.5 text-xs leading-relaxed"
            style={{ color: 'var(--corbel-muted-fg)' }}
          >
            {description}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onAction}
        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
        style={{
          backgroundColor: 'var(--corbel-primary)',
          color: 'var(--corbel-primary-fg)',
        }}
      >
        <span>{actionLabel}</span>
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
