/**
 * The properties tab, as the mockup draws it: each property's number, name and
 * nightly price, and whether it is free tonight or busy until when. A tap opens
 * the property, "Close dates" first.
 */

import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { getAvailability } from '../../api/miniapp'
import { getPropertySetup, listAllProperties } from '../../api/properties'
import { tapFeedback } from '../../lib/telegram'
import { addDays, formatDayMonth, formatMoney, toISODate } from './format'
import { unitRows } from './units'
import { LoadFailed } from './miniapp-ui'

export default function UnitsScreen({
  enabled,
  today,
  onOpen,
}: {
  enabled: boolean
  today: Date
  onOpen: (unitId: string) => void
}) {
  const { t, i18n } = useTranslation()
  const units = useQuery({ queryKey: ['miniapp', 'units'], queryFn: () => listAllProperties(), enabled })
  const from = toISODate(today)
  // Free or busy tonight: the night a property can still be sold.
  const tonight = useQuery({
    queryKey: ['miniapp', 'availability', 'tonight', from],
    queryFn: () => getAvailability(from, toISODate(addDays(today, 1)), { rentalMode: 'daily', withBusy: true }),
    enabled,
  })
  const rows = unitRows(units.data?.items ?? [], tonight.data)
  // The list carries no prices: every property's, in one read, as the web's list takes them.
  const setup = useQuery({ queryKey: ['miniapp', 'units', 'setup'], queryFn: getPropertySetup, enabled })
  const pricing = new Map((setup.data ?? []).map((item) => [item.property_id, item.pricing]))
  const money = (value: number) => formatMoney(value, i18n.language)

  if (units.isLoading) return <p className="tg-hint text-sm">{t('miniapp.loading')}</p>
  if (units.isError) return <LoadFailed />

  return (
    <div className="flex flex-col gap-2">
      {rows.length === 0 && <p className="tg-surface tg-hint rounded-[14px] px-3.5 py-3 text-sm">{t('miniapp.empty')}</p>}
      {rows.map(({ unit, state }) => {
        const prices = pricing.get(unit.id)
        const price = !prices
          ? ''
          : unit.rental_mode === 'hourly'
            ? t('miniapp.units.perHour', { price: money(prices.hourly_price) })
            : t('miniapp.newBooking.perNight', { price: money(prices.base_price) })
        const status =
          unit.status !== 'active'
            ? { text: t(`miniapp.unit.status.${unit.status}`), tone: 'tg-hint' }
            : state?.free
              ? { text: t('miniapp.units.free'), tone: 'tg-good-text' }
              : state
                ? { text: t('miniapp.newBooking.busyUntil', { day: formatDayMonth(state.until, i18n.language) }), tone: 'tg-hint' }
                : null
        return (
          <button
            key={unit.id}
            type="button"
            onClick={() => {
              tapFeedback()
              onOpen(unit.id)
            }}
            className="tg-surface flex items-center gap-3 rounded-[14px] px-3.5 py-2.5 text-left"
          >
            {/* The number as the company writes it; a long one is cut, never wider than a third of the row. */}
            <span className="tg-soft tg-accent-text h-11 min-w-11 max-w-[35%] shrink-0 truncate rounded-[10px] px-1.5 text-center font-bold leading-[44px]">
              {unit.internal_name}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[15px] font-bold leading-tight">{unit.name || unit.internal_name}</span>
              {price && <span className="tg-hint text-[13px]">{price}</span>}
            </span>
            {status && <span className={`shrink-0 text-[13px] font-semibold ${status.tone}`}>{status.text}</span>}
          </button>
        )
      })}
      {rows.length > 0 && <p className="tg-hint text-[13px]">{t('miniapp.units.hint')}</p>}
    </div>
  )
}
