import { useId, type ReactNode } from 'react'

export type Arc = { value: number; label: string; color?: string; hatch?: boolean }

const R = 40
const ROUND = 2 * Math.PI * R
const GAP = 2

/** A thin ring split into parts of a whole, a gap between them, the track for what is left;
 *  what it says sits in its middle. Each part names itself on hover. */
export function Ring({ arcs, total, label, children }: { arcs: Arc[]; total: number; label: string; children: ReactNode }) {
  const hatch = `hatch-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const shown = arcs.filter((arc) => arc.value > 0)
  const whole = total > 0 && shown.length === 1 && shown[0].value >= total
  let at = 0
  return (
    <div className="relative h-24 w-24 shrink-0" role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <defs>
          <pattern id={hatch} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" style={{ fill: 'color-mix(in srgb, var(--color-ink-muted) 12%, transparent)' }} />
            <line x1="0" y1="0" x2="0" y2="5" strokeWidth="2" style={{ stroke: 'color-mix(in srgb, var(--color-ink-muted) 55%, transparent)' }} />
          </pattern>
        </defs>
        <circle cx="50" cy="50" r={R} fill="none" strokeWidth="10" style={{ stroke: 'var(--color-line)' }} />
        {total > 0 &&
          shown.map((arc) => {
            const length = (Math.min(arc.value, total) / total) * ROUND
            const drawn = whole ? length : Math.max(length - GAP, 0.5)
            const offset = at
            at += length
            return (
              <circle
                key={arc.label}
                cx="50"
                cy="50"
                r={R}
                fill="none"
                strokeWidth="10"
                strokeDasharray={`${drawn} ${ROUND - drawn}`}
                strokeDashoffset={-offset}
                style={{ stroke: arc.hatch ? `url(#${hatch})` : (arc.color ?? 'var(--color-accent)') }}
              >
                <title>{`${arc.label}: ${arc.value}`}</title>
              </circle>
            )
          })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  )
}

export type LegendRow = { label: string; value: string; swatch: { className?: string; color?: string }; hint?: string }

/** The ring's parts in words: a swatch, the name and its figure, the text in the ink. */
export function RingLegend({ rows }: { rows: LegendRow[] }) {
  return (
    <dl className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs">
      {rows.map((row) => (
        // A <dl> holds only its terms and values: the swatch goes in the term, the hint is a value.
        <div key={row.label} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <dt className="flex min-w-0 flex-1 items-baseline gap-1.5 text-ink-muted">
            <span
              className={`h-2.5 w-2.5 shrink-0 translate-y-px rounded-sm ${row.swatch.className ?? ''}`}
              style={row.swatch.color ? { background: row.swatch.color } : undefined}
              aria-hidden="true"
            />
            <span className="truncate">{row.label}</span>
          </dt>
          <dd className="font-semibold tabular-nums text-ink">{row.value}</dd>
          {row.hint && <dd className="ml-4 basis-full line-clamp-2 text-[11px] leading-tight text-ink-muted">{row.hint}</dd>}
        </div>
      ))}
    </dl>
  )
}
