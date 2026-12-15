import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { Banknote, BedDouble, ChartPie, LogIn, Tag, TrendingUp, Wallet, type LucideIcon } from 'lucide-react'
import { useAnalyticsMetrics } from '../../hooks/useAnalytics'
import { TODAY_REFRESH, useGanttData } from '../../hooks/useBookings'
import { useCurrency } from '../../hooks/useCurrency'
import { GROUP_COLOR, dayProgress, hourlyStays, nightsAhead, sourcesAhead, type Progress } from '../../lib/today-attention'
import { formatMoney, toISODate } from '../../pages/miniapp/format'
import type { TodayChecks } from '../../types/booking'
import { HATCH } from './BookingsDashboard'
import TodayCharts from './TodayCharts'
import { Ring, RingLegend, type Arc, type LegendRow } from './TodayRings'

type Target = '/properties/gantt' | '/bookings/overview' | '/analytics' | '#attention'

/** The day in numbers, as a hotel's front desk reads it first: how full tonight is and
 *  what is left to sell, how far arrivals and departures got, where the guests come from,
 *  the money, and the two weeks ahead. */
export default function TodayCards({ checks, debt, today }: { checks: TodayChecks; debt: number; today: string }) {
  const figures = useDayFigures(checks, debt, today)
  return (
    <>
      <DayCards figures={figures} />
      <TodayCharts nights={figures.nights ?? figures.noNights} loading={!figures.nights} today={today} money={figures.money} />
    </>
  )
}

type Figures = ReturnType<typeof useDayFigures>

/** The nights the screen looks ahead: tonight and the next thirteen. */
const NIGHTS = 14

function useDayFigures(checks: TodayChecks, debt: number, today: string) {
  const days = Array.from({ length: NIGHTS }, (_, i) => shiftDay(today, i))
  // The chessboard's two weeks: the flats, their bookings and closures, one rule for every night.
  const { data: board, isPending } = useGanttData(today, shiftDay(today, NIGHTS), TODAY_REFRESH)
  // The server leaves the day's money out for whoever may not read analytics.
  const money = checks.received_today != null
  const { data: metrics } = useAnalyticsMetrics({ date_from: today, date_to: shiftDay(today, 1) }, money)
  const nights = board ? nightsAhead(board.properties, days) : null
  const tonight = nights?.[0]
  const total = tonight ? tonight.taken.length + tonight.closed.length + tonight.free.length : 0
  const busy = tonight?.taken.length ?? 0
  return {
    total,
    busy,
    share: total > 0 ? busy / total : 0,
    hourly: hourlyStays(checks),
    free: tonight ? tonight.free.map((flat) => flat.name || flat.internal_name) : null,
    closed: tonight?.closed.length ?? 0,
    nights,
    // Empty nights while the board loads: the charts take their room with them.
    noNights: isPending ? days.map((day) => ({ day, taken: [], closed: [], free: [] })) : null,
    sources: board ? sourcesAhead(board.properties, days) : null,
    ...dayProgress(checks, today),
    money,
    received: Number(checks.received_today ?? 0),
    revenue: metrics ? Number(metrics.summary.total_revenue) : null,
    // No night sold today: no price of a night, a dash.
    adr: metrics && Number(metrics.summary.total_booked_nights) > 0 ? Number(metrics.summary.overall_adr) : null,
    debt,
  }
}

function shiftDay(date: string, by: number): string {
  const next = new Date(`${date}T00:00:00`)
  next.setDate(next.getDate() + by)
  return toISODate(next)
}

function useFormat() {
  const { t, i18n } = useTranslation()
  const { symbol } = useCurrency()
  return {
    t,
    sum: (value: number | null) => (value == null ? '—' : `${formatMoney(value, i18n.language)} ${symbol}`),
    percent: (share: number) => `${Math.round(share * 100)}%`,
  }
}

function occupancyHint(figures: Figures, t: ReturnType<typeof useTranslation>['t']): string {
  const tonight = t('today.cards.tonight', { busy: figures.busy, total: figures.total })
  return figures.hourly > 0 ? `${tonight}, ${t('today.summaryHourly', { stays: figures.hourly })}` : tonight
}

/** Rings, as the platforms' dashboards draw them: tonight split into taken, closed and free,
 *  and where the next two weeks' guests came from; arrivals and departures between them as
 *  done of all. The money under them in figures. */
function DayCards({ figures }: { figures: Figures }) {
  const { t, sum, percent } = useFormat()
  const free = figures.free?.length ?? 0
  const sources = figures.sources ?? []
  const nights = sources.reduce((all, part) => all + part.nights, 0)
  const freeNames = figures.free && figures.free.length > 0 ? figures.free.join(', ') : figures.free ? t('today.cards.allTaken') : ''
  const hourly = figures.hourly > 0 ? t('today.summaryHourly', { stays: figures.hourly }) : ''
  const tonight: Arc[] = [
    { value: figures.busy, label: t('today.charts.taken') },
    { value: figures.closed, label: t('today.charts.closed'), hatch: true },
  ]
  return (
    <>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        <RingCard
          icon={BedDouble}
          title={t('today.cards.occupancy')}
          to="/properties/gantt"
          ring={
            <Ring arcs={tonight} total={figures.total} label={`${t('today.cards.occupancy')}: ${occupancyHint(figures, t)}`}>
              <span className="text-lg font-bold tabular-nums text-ink">{percent(figures.share)}</span>
            </Ring>
          }
          rows={[
            { label: t('today.charts.taken'), value: String(figures.busy), swatch: { className: 'bg-accent' } },
            { label: t('today.charts.closed'), value: String(figures.closed), swatch: { className: HATCH } },
            { label: t('today.rings.free'), value: String(free), swatch: { className: 'bg-line' }, hint: freeNames },
          ]}
          foot={hourly}
        />
        {/* On a tablet the two rings sit side by side, the bars under them across. */}
        <Card icon={LogIn} label={t('today.cards.arrivalsDepartures')} className="md:order-last md:col-span-2 xl:order-none xl:col-span-1">
          <ProgressRow label={t('today.cards.arrivals')} progress={figures.arrivals} />
          <ProgressRow label={t('today.cards.departures')} progress={figures.departures} />
        </Card>
        <RingCard
          icon={ChartPie}
          title={t('today.rings.sources')}
          to="/bookings/overview"
          ring={
            <Ring
              arcs={sources.map((part) => ({ value: part.nights, label: groupName(part.group, t), color: GROUP_COLOR[part.group] }))}
              total={nights}
              label={`${t('today.rings.sources')}: ${sources.map((part) => `${groupName(part.group, t)} ${part.nights}`).join(', ')}`}
            >
              <span className="text-lg font-bold tabular-nums text-ink">{nights}</span>
            </Ring>
          }
          rows={sources.map((part) => ({
            label: groupName(part.group, t),
            value: percent(part.nights / nights),
            swatch: { color: GROUP_COLOR[part.group] },
            hint: part.group === 'direct' ? t('today.rings.directHint') : undefined,
          }))}
          foot={figures.sources && nights === 0 ? t('today.rings.noNights') : t('today.rings.sourcesHint', { count: nights })}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {figures.money && (
          <>
            <Stat icon={TrendingUp} label={t('today.cards.revenue')} value={sum(figures.revenue)} to="/analytics" />
            <Stat icon={Tag} label={t('today.cards.adr')} value={sum(figures.adr)} to="/analytics" />
            <Stat icon={Banknote} label={t('today.cards.received')} value={sum(figures.received)} to="/analytics" />
          </>
        )}
        <Stat icon={Wallet} label={t('today.cards.debt')} value={sum(figures.debt)} tone={figures.debt > 0 ? 'text-danger' : undefined} to="#attention" />
      </div>
    </>
  )
}

function groupName(group: NonNullable<Figures['sources']>[number]['group'], t: ReturnType<typeof useTranslation>['t']): string {
  return t(`bookings.sources.${group}`)
}

function RingCard({ icon, title, to, ring, rows, foot }: { icon: LucideIcon; title: string; to?: Target; ring: ReactNode; rows: LegendRow[]; foot?: string }) {
  return (
    <Linked to={to} className={CARD}>
      <Label icon={icon}>{title}</Label>
      <div className="mt-2 flex items-center gap-4">
        {ring}
        <RingLegend rows={rows} />
      </div>
      {foot && <p className="mt-2 line-clamp-2 text-xs text-ink-muted">{foot}</p>}
    </Linked>
  )
}

const CARD = 'block rounded-xl border border-line bg-surface-card px-4 py-3'
const LINKED = 'transition-colors hover:border-accent'

function Linked({ to, className, children }: { to?: Target; className: string; children: ReactNode }) {
  if (!to) return <div className={className}>{children}</div>
  if (to === '#attention') {
    return (
      <a href={to} className={`${className} ${LINKED}`}>
        {children}
      </a>
    )
  }
  return (
    <Link to={to} className={`${className} ${LINKED}`}>
      {children}
    </Link>
  )
}

function Label({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {children}
    </p>
  )
}

function Stat({ icon, label, value, tone = 'text-ink', to }: { icon: LucideIcon; label: string; value: ReactNode; tone?: string; to?: Target }) {
  return (
    <Linked to={to} className={CARD}>
      <Label icon={icon}>{label}</Label>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${tone}`}>{value}</p>
    </Linked>
  )
}

function Card({ icon, label, className = '', children }: { icon: LucideIcon; label: string; className?: string; children: ReactNode }) {
  return (
    <Linked className={`${CARD} ${className}`}>
      <Label icon={icon}>{label}</Label>
      <div className="mt-1">{children}</div>
    </Linked>
  )
}

function Bar({ share }: { share: number }) {
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-page">
      <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(share, 1) * 100}%` }} />
    </div>
  )
}

function ProgressRow({ label, progress }: { label: string; progress: Progress }) {
  const { t } = useTranslation()
  return (
    <div className="mt-1.5 first:mt-0">
      <div className="flex justify-between gap-3 text-sm">
        <span className="font-semibold text-ink">{label}</span>
        <span className="tabular-nums text-ink-muted">
          {progress.total > 0 ? t('today.cards.doneOf', progress) : t('today.cards.none')}
        </span>
      </div>
      <Bar share={progress.total > 0 ? progress.done / progress.total : 0} />
    </div>
  )
}
