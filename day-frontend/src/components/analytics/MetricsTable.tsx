import { useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AnalyticsSummary, PropertyMetrics } from '../../types/analytics'
import { useCurrency } from '../../hooks/useCurrency'
import { intlLocale } from '../../pages/miniapp/format'

type SortField = keyof Pick<
  PropertyMetrics,
  | 'room_revenue'
  | 'other_income'
  | 'adr'
  | 'revpar'
  | 'profit'
  | 'occupancy_rate'
  | 'booked_nights'
  | 'by_night_bookings'
  | 'hourly_bookings'
  | 'avg_stay_duration'
>

/** Each object's period; under the table, the general expenses (of no object) and the total
 *  profit, which is the objects' profits less them under any filter (owner, 14 Dec 2026). */
export default function MetricsTable({ properties, summary }: { properties: PropertyMetrics[]; summary?: AnalyticsSummary }) {
  const { t, i18n } = useTranslation()
  const { format: money } = useCurrency()
  const [sortField, setSortField] = useState<SortField>('room_revenue')
  const [sortAsc, setSortAsc] = useState(false)
  const number = (v: number, digits: number) =>
    Number(v).toLocaleString(intlLocale(i18n.language), { minimumFractionDigits: digits, maximumFractionDigits: digits })

  const whole = (v: number) => money(Math.round(v), 0)
  const columns: { key: SortField; label: string; format: (pm: PropertyMetrics) => string }[] = [
    { key: 'room_revenue', label: t('analytics.roomRevenue'), format: (pm) => whole(Number(pm.room_revenue)) },
    { key: 'other_income', label: t('analytics.otherIncome'), format: (pm) => whole(Number(pm.other_income)) },
    // No night sold: no price of a night, a dash rather than 0 ₸.
    { key: 'adr', label: t('analytics.adr'), format: (pm) => (Number(pm.booked_nights) > 0 ? whole(Number(pm.adr)) : '—') },
    { key: 'revpar', label: t('analytics.revpar'), format: (pm) => whole(Number(pm.revpar)) },
    { key: 'profit', label: t('analytics.profit'), format: (pm) => whole(Number(pm.profit)) },
    { key: 'occupancy_rate', label: t('analytics.occupancy'), format: (pm) => `${number(Number(pm.occupancy_rate), 1)}%` },
    {
      key: 'booked_nights',
      label: t('analytics.nights'),
      format: (pm) => t('analytics.nightsOf', { sold: number(Number(pm.booked_nights), 0), available: number(Number(pm.available_nights), 0) }),
    },
    { key: 'by_night_bookings', label: t('analytics.bookingsByNight'), format: (pm) => String(pm.by_night_bookings) },
    { key: 'hourly_bookings', label: t('analytics.bookingsHourly'), format: (pm) => String(pm.hourly_bookings) },
    { key: 'avg_stay_duration', label: t('analytics.avgStay'), format: (pm) => number(Number(pm.avg_stay_duration), 1) },
  ]
  const general = Number(summary?.general_expenses ?? 0)

  const sorted = [...properties].sort((a, b) => {
    const av = Number(a[sortField])
    const bv = Number(b[sortField])
    return sortAsc ? av - bv : bv - av
  })

  function handleSort(field: SortField) {
    if (sortField === field) {
      setSortAsc(!sortAsc)
    } else {
      setSortField(field)
      setSortAsc(false)
    }
  }

  if (properties.length === 0) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-ink-muted">
        {t('analytics.noPropertyData')}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {/* A card per object on a phone, the sortable table on a wide screen: no switch. */}
      <div className="space-y-3 lg:hidden">
          {sorted.map((pm, i) => (
            <motion.div
              key={pm.property_id}
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: i * 0.02 }}
              className="rounded-xl border border-line bg-surface-card p-4"
            >
              <div className="mb-3 min-w-0">
                <p className="truncate text-sm font-semibold text-ink">
                  {pm.property_internal_name}
                </p>
                <p className="truncate text-xs text-ink-muted">{pm.property_name}</p>
              </div>
              <div className="grid grid-cols-1 gap-2 text-xs text-ink-muted sm:grid-cols-2">
                {columns.map((col) => (
                  <div key={col.key} className="flex items-center justify-between gap-3 rounded-lg bg-surface-page px-3 py-2">
                    <span className="truncate text-ink-muted">{col.label}</span>
                    <span className="shrink-0 font-semibold text-ink">
                      {col.format(pm)}
                    </span>
                  </div>
                ))}
              </div>
            </motion.div>
          ))}
          {summary && (
            <dl className="rounded-xl border border-line bg-surface-card p-4 text-sm" data-testid="objects-total">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-muted">{t('analytics.generalExpenses')}</dt>
                <dd className="tabular-nums text-ink-muted">{general > 0 ? `−${whole(general)}` : whole(0)}</dd>
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-line pt-2">
                <dt className="font-semibold text-ink">{t('analytics.totalProfit')}</dt>
                <dd className="font-semibold tabular-nums text-ink">{whole(Number(summary.total_profit))}</dd>
              </div>
            </dl>
          )}
        </div>
      <div className="hidden lg:block">
        <div className="bg-surface-card border border-line rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1120px]">
              <thead>
                <tr className="border-b border-line bg-surface-page">
                  <th className="text-left px-4 py-3 text-xs font-semibold text-ink-muted">
                    {t('analytics.property')}
                  </th>
                  {columns.map((col) => (
                    <th
                      key={col.key}
                      scope="col"
                      aria-sort={sortField === col.key ? (sortAsc ? 'ascending' : 'descending') : undefined}
                      className="text-right px-4 py-3 text-xs font-semibold text-ink-muted"
                    >
                      {/* A button, so the keyboard sorts too: the header itself took only a click. */}
                      <button
                        type="button"
                        onClick={() => handleSort(col.key)}
                        className="inline-flex items-center gap-1 rounded hover:text-ink transition-colors select-none"
                      >
                        {col.label}
                        <ArrowUpDown className={`w-3 h-3 ${sortField === col.key ? 'text-ink' : ''}`} />
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((pm, i) => (
                  <motion.tr
                    key={pm.property_id}
                    initial={{ opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, delay: i * 0.02 }}
                    className="border-b border-line hover:bg-surface-page transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div>
                        <span className="text-sm font-medium text-ink">
                          {pm.property_internal_name}
                        </span>
                        <span className="block text-xs text-ink-muted">{pm.property_name}</span>
                      </div>
                    </td>
                    {columns.map((col) => (
                      <td key={col.key} className="whitespace-nowrap px-4 py-3 text-right">
                        <span className="text-sm text-ink tabular-nums">
                          {col.format(pm)}
                        </span>
                      </td>
                    ))}
                  </motion.tr>
                ))}
              </tbody>
              {summary && (
                <tfoot className="text-sm" data-testid="objects-total">
                  {/* The two lines carry the profit column alone: the other sums are on the cards above. */}
                  <tr className="border-b border-line">
                    <th scope="row" className="whitespace-nowrap px-4 py-3 text-left font-normal text-ink-muted">
                      {t('analytics.generalExpenses')}
                      <span className="block text-xs">{t('analytics.generalExpensesHint')}</span>
                    </th>
                    {columns.map((col) => (
                      <td key={col.key} className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-ink-muted">
                        {col.key === 'profit' ? (general > 0 ? `−${whole(general)}` : whole(0)) : ''}
                      </td>
                    ))}
                  </tr>
                  <tr className="bg-surface-page">
                    <th scope="row" className="whitespace-nowrap px-4 py-3 text-left font-semibold text-ink">{t('analytics.totalProfit')}</th>
                    {columns.map((col) => (
                      <td key={col.key} className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-ink">
                        {col.key === 'profit' ? whole(Number(summary.total_profit)) : ''}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
