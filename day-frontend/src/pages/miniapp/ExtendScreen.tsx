/**
 * "Extend" over the whole screen, as the mockup draws it: who it is, one to three
 * more nights, the new check-out, what it adds and the new total, or the stay in
 * the way. Then "Extended until …" and the extra to take.
 *
 * A booking by the hour grows by hours the same way; the mockup has no such
 * booking. The price changes, so a confirmation names it first, as every money
 * step in Day does.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { calculatePrice, getBooking, listBookings, updateBooking } from '../../api/bookings'
import { confirmAction, resultFeedback, tapFeedback } from '../../lib/telegram'
import type { Booking } from '../../types/booking'
import { extendedCheckOut } from './booking-card'
import { cardRead, readyToAct } from './card-state'
import { errorText } from './errors'
import { EXTEND_STEPS, extendClash, extendPrice } from './extend'
import { formatDayShort, formatMoney, formatTime, stayWhen } from './format'
import { DoneView, Page } from './miniapp-ui'

export default function ExtendScreen({
  booking: opened,
  onBack,
  onPay,
  onHome,
}: {
  booking: Booking
  onBack: () => void
  /** "Record the extra": the payment screen for the extended booking. */
  onPay: (booking: Booking) => void
  onHome: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const queryClient = useQueryClient()
  const [openedAt] = useState(() => Date.now())
  const [steps, setSteps] = useState<(typeof EXTEND_STEPS)[number]>(1)
  const [error, setError] = useState('')
  const [extended, setExtended] = useState<{ booking: Booking; extra: number; manual: boolean } | null>(null)

  // The booking as the server has it now: the CRM may have moved it since the list was read.
  const fresh = useQuery({
    ...cardRead(['miniapp', 'booking', opened.id], (signal) => getBooking(opened.id, signal)),
  })
  const booking = fresh.data?.booking ?? opened
  const hourly = booking.rental_mode === 'hourly'
  const target = extendedCheckOut(booking, steps)

  // The flat's stays from the current check-out to the furthest one offered.
  const furthest = extendedCheckOut(booking, EXTEND_STEPS[EXTEND_STEPS.length - 1])
  const neighbours = useQuery({
    queryKey: ['miniapp', 'extend-neighbours', booking.property_id, booking.check_out],
    queryFn: () =>
      listBookings({
        property_id: booking.property_id,
        date_from: booking.check_out.slice(0, 10),
        date_to: (furthest ?? booking.check_out).slice(0, 10),
        per_page: 50,
      }),
    enabled: Boolean(furthest),
  })
  const quote = useQuery({
    queryKey: ['miniapp', 'extend-quote', booking.id, target, booking.adults_count, booking.children_count],
    queryFn: () =>
      calculatePrice({
        property_id: booking.property_id,
        check_in: booking.check_in,
        check_out: target!,
        adults_count: booking.adults_count,
        children_count: booking.children_count,
        rental_mode: booking.rental_mode,
      }),
    enabled: Boolean(target) && Number(booking.total_price) === Number(booking.calculated_price),
    retry: false,
  })

  const clash = target ? extendClash(booking, target, neighbours.data?.items ?? []) : null
  // No quote is no reason to refuse: the price rows then say nothing.
  const price = extendPrice(booking, quote.data ? Number(quote.data.total) : null)

  const money = (value: number) => `${formatMoney(value, lang)} ₸`
  const until = (value: string) =>
    hourly ? `${formatDayShort(value, lang)}, ${formatTime(value, lang)}` : formatDayShort(value, lang)
  const unit = booking.property_internal_name || booking.property_name || '—'

  const extend = useMutation({
    mutationFn: (checkOut: string) => updateBooking(booking.id, { check_out: checkOut }),
    onSuccess: (saved) => {
      resultFeedback('success')
      queryClient.invalidateQueries({ queryKey: ['miniapp'] })
      setExtended({ booking: saved, extra: Math.max(0, Number(saved.total_price) - Number(booking.total_price)), manual: price?.manual ?? false })
    },
    onError: (failure) => {
      resultFeedback('error')
      setError(errorText(failure, t('miniapp.loadFailed'), t))
    },
  })

  async function ask() {
    if (!target) return
    const question = price?.manual
      ? t('miniapp.booking.extendManual', { until: until(target) })
      : price
        ? t('miniapp.booking.extendPrice', { until: until(target), total: money(price.total) })
        : t('miniapp.booking.extendAsk', { until: until(target) })
    setError('')
    if (await confirmAction(question)) extend.mutate(target)
  }

  if (extended) {
    const total = money(Number(extended.booking.total_price))
    return (
      <DoneView
        title={t('miniapp.extend.done', { until: until(extended.booking.check_out) })}
        text={[
          `${booking.guest_name || '—'} · ${unit}`,
          extended.manual ? t('miniapp.extend.doneManual', { total }) : t('miniapp.extend.doneText', { extra: money(extended.extra), total }),
        ].join('\n')}
        actions={[
          ...(extended.extra > 0
            ? [{ label: t('miniapp.extend.payExtra', { amount: money(extended.extra) }), onClick: () => onPay(extended.booking), primary: true }]
            : []),
          { label: t('miniapp.flow.toHome'), onClick: onHome, primary: extended.extra <= 0 },
        ]}
        onBack={onHome}
      />
    )
  }

  const settling = !readyToAct(fresh, openedAt) || neighbours.isLoading || quote.isLoading
  const rows = [
    { label: t('miniapp.extend.newCheckOut'), value: target ? until(target) : '—' },
    { label: t('miniapp.extend.extra'), value: price ? money(price.extra) : '—' },
    { label: t('miniapp.extend.total'), value: price ? money(price.total) : '—' },
  ]

  return (
    <Page
      title={t('miniapp.home.extend')}
      onBack={onBack}
      main={{
        label: target ? t('miniapp.extend.main', { until: until(target) }) : t('miniapp.home.extend'),
        onClick: () => void ask(),
        disabled: !target || Boolean(clash) || settling || extend.isPending || neighbours.isError,
      }}
    >
      <div className="tg-surface shrink-0 rounded-[14px] px-3.5 py-3">
        <p className="text-[15px] font-bold">{booking.guest_name || '—'}</p>
        <p className="tg-hint text-[13px]">
          {[...new Set([booking.property_internal_name, booking.property_name]), stayWhen(booking, lang)].filter(Boolean).join(' · ')}
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {EXTEND_STEPS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={steps === value}
            disabled={extend.isPending}
            onClick={() => {
              tapFeedback()
              setSteps(value)
            }}
            className={`h-11 whitespace-nowrap rounded-full border px-4 text-[15px] font-bold ${
              steps === value ? 'tg-active border-transparent' : 'tg-surface tg-line'
            }`}
          >
            +{t(hourly ? 'bookings.hours' : 'miniapp.newBooking.nights', { count: value })}
          </button>
        ))}
      </div>

      {clash ? (
        <p role="alert" className="tg-bad rounded-[14px] px-3.5 py-3 text-sm">
          {t('miniapp.extend.busy', { day: until(clash.check_in), unit, guest: clash.guest_name || '—' })}
        </p>
      ) : (
        <div className="tg-surface flex shrink-0 flex-col overflow-hidden rounded-[14px]">
          {rows.map((row) => (
            <div key={row.label} className="tg-line flex justify-between gap-3 border-b px-3.5 py-3 text-[15px] last:border-b-0">
              <span className="tg-hint">{row.label}</span>
              <b>{row.value}</b>
            </div>
          ))}
        </div>
      )}
      {price?.manual && !clash && <p className="tg-hint text-[13px]">{t('miniapp.extend.manual')}</p>}
      {neighbours.isError && (
        <p role="alert" className="tg-surface rounded-xl px-3.5 py-3 text-sm">
          {t('miniapp.loadFailed')}
        </p>
      )}
      {error && (
        <p role="alert" className="tg-bad rounded-xl px-3.5 py-3 text-sm">
          {error}
        </p>
      )}
    </Page>
  )
}
