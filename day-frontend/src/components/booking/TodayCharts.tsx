import { addDays, format, parseISO } from 'date-fns'
import { useTranslation } from 'react-i18next'
import { useAnalyticsTimeSeries } from '../../hooks/useAnalytics'
import { useCurrency } from '../../hooks/useCurrency'
import { dateLocale } from '../../lib/date-locale'
import type { Night } from '../../lib/today-attention'
import { formatMoney } from '../../pages/miniapp/format'
import { DayBars, HATCH } from './BookingsDashboard'

const CARD = 'rounded-xl border border-line bg-surface-card p-4 sm:p-5'

/** The two weeks ahead, night by night: how full the flats are, and the money already booked
 *  for each day, as a hotel's forecast. Money only for whoever may read analytics.
 *  While the nights load the charts are there unseen: arriving later, they pushed the lists
 *  below by half a screen, away from under a finger already on its way to a button. */
export default function TodayCharts({ nights, loading, today, money }: { nights: Night<unknown>[] | null; loading: boolean; today: string; money: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = dateLocale(i18n.language)
  const { symbol } = useCurrency()
  const sum = (value: number) => `${formatMoney(value, i18n.language)} ${symbol}`
  const dayName = (day: string) => format(parseISO(day), 'EEEEEE, d MMM', { locale })
  const after = nights?.length ? format(addDays(parseISO(nights[nights.length - 1].day), 1), 'yyyy-MM-dd') : today
  // A booking's price falls on its nights, as on the Money page: what each day earns.
  const { data: series } = useAnalyticsTimeSeries({ date_from: today, date_to: after, granularity: 'day' }, money && !!nights)
  if (!nights?.length) return null

  const total = nights[0].taken.length + nights[0].closed.length + nights[0].free.length
  const taken = nights.map((night) => ({ day: night.day, value: night.taken.length, rest: night.closed.length }))
  const average = total > 0 ? taken.reduce((all, point) => all + point.value, 0) / (total * taken.length) : 0
  const earned = new Map((series?.data ?? []).map((point) => [point.period_start, Number(point.revenue) || 0]))
  const revenue = nights.map((night) => ({ day: night.day, value: earned.get(night.day) ?? 0 }))

  return (
    <div className={`grid grid-cols-1 gap-3 lg:grid-cols-2 ${loading ? 'invisible' : ''}`}>
      <DayBars
        card={CARD}
        title={t('today.charts.nights')}
        summary={t('today.charts.average', { share: `${Math.round(average * 100)}%` })}
        points={taken}
        max={total}
        today={today}
        legend={
          taken.some((point) => point.rest) && (
            <div className="mt-2 flex gap-3 text-xs text-ink-muted">
              <Swatch className="bg-accent" label={t('today.charts.taken')} />
              <Swatch className={HATCH} label={t('today.charts.closed')} />
            </div>
          )
        }
        describe={(point) =>
          point.rest
            ? t('today.charts.takenClosed', { day: dayName(point.day), taken: point.value, total, closed: point.rest })
            : t('bookings.overview.taken', { day: dayName(point.day), taken: point.value, total })
        }
      />
      {money && (
        <DayBars
          card={CARD}
          title={t('today.charts.money')}
          summary={t('today.charts.inAll', { amount: sum(revenue.reduce((all, point) => all + point.value, 0)) })}
          legend={<p className="mt-2 text-xs text-ink-muted">{t('today.charts.byNights')}</p>}
          points={revenue}
          max={Math.max(...revenue.map((point) => point.value), 0)}
          today={today}
          describe={(point) => t('today.charts.dayMoney', { day: dayName(point.day), amount: sum(point.value) })}
        />
      )}
    </div>
  )
}

function Swatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-sm ${className}`} aria-hidden="true" />
      {label}
    </span>
  )
}
