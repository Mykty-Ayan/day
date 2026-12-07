/**
 * A new booking over the whole screen, steps 1 and 2: when (by the night in a
 * month, or by the hour: a day, the start and a tariff), then every flat sold
 * that way: the free ones with a price, the taken ones greyed with when they
 * free. A free flat opens the guest's sheet (steps 3 and 4).
 */

import { useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { getAvailability, MINIAPP_ADULTS, type AvailableProperty } from '../../api/miniapp'
import { tapFeedback } from '../../lib/telegram'
import type { BookingAttempt } from './book-attempt'
import { firstStart, nowStart, type Stay } from './calendar'
import { addDays, formatDayMonth, formatDayShort, formatMoney, toISODate } from './format'
import { Page } from './miniapp-ui'
import MonthCalendar from './MonthCalendar'
import { chipPrice, endTime, flatRows, HOUR_TARIFFS, perNight, type HourTariff } from './new-booking'
import { hourlyRange, nightsBetween, type SellRange } from './sell'

type Mode = 'daily' | 'hourly'

export default function NewBooking({
  enabled,
  today,
  stuck,
  onBack,
  onPick,
  onSettle,
}: {
  enabled: boolean
  today: Date
  /** A booking whose answer was lost: no other one starts until it is settled. */
  stuck: BookingAttempt | null
  onBack: () => void
  onPick: (unit: AvailableProperty, range: SellRange) => void
  onSettle: (attempt: BookingAttempt) => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [step, setStep] = useState<1 | 2>(1)
  const [mode, setMode] = useState<Mode>('daily')
  // Tonight, one night: the call that comes most.
  const [stay, setStay] = useState<Stay>(() => ({ from: toISODate(today), to: toISODate(addDays(today, 1)) }))
  const [start, setStart] = useState(() => firstStart(toISODate(today), new Date()))
  const [tariff, setTariff] = useState<HourTariff>('3h')

  const day = (iso: string) => formatDayShort(`${iso}T12:00:00`, lang)
  const hours = HOUR_TARIFFS.find((item) => item.tariff === tariff)!
  const nights = stay.to ? nightsBetween(new Date(`${stay.from}T12:00:00`), new Date(`${stay.to}T12:00:00`)) : 0
  const ask = (rentalMode: Mode, checkIn: string, checkOut: string) => ({
    queryKey: ['miniapp', 'availability', rentalMode, checkIn, checkOut, 'busy'],
    queryFn: () => getAvailability(checkIn, checkOut, { rentalMode, withRuleBreaches: true, withBusy: true }),
  })

  let range: SellRange | null = null
  let when: string
  let calendarHint: { text: string; accent?: boolean }
  if (mode === 'daily') {
    if (stay.to) range = { checkIn: stay.from, checkOut: stay.to, rentalMode: 'daily', guests: MINIAPP_ADULTS }
    when = stay.to
      ? t('miniapp.newBooking.whenNights', { from: day(stay.from), to: day(stay.to), nights: t('miniapp.newBooking.nights', { count: nights }) })
      : ''
    calendarHint = stay.to ? { text: when } : { text: t('miniapp.calendar.pickOut'), accent: true }
  } else {
    const slot = hourlyRange(stay.from, start, hours.hours)
    if (slot) range = { ...slot, rentalMode: 'hourly', guests: MINIAPP_ADULTS }
    when = t('miniapp.newBooking.whenHours', { day: day(stay.from), from: start, to: endTime(start, hours.hours), tariff: t(hours.label) })
    calendarHint = { text: day(stay.from) }
  }

  // By the hour, each tariff's chip carries its price once the flats agree on one;
  // the tariff picked is the list step 2 shows.
  const slots = HOUR_TARIFFS.map((item) => hourlyRange(stay.from, start, item.hours))
  const [listed, ...tariffs] = useQueries({
    queries: [
      { ...ask(mode, range?.checkIn ?? '', range?.checkOut ?? ''), enabled: enabled && step === 2 && range !== null },
      ...slots.map((slot) => ({
        ...ask('hourly', slot?.checkIn ?? '', slot?.checkOut ?? ''),
        enabled: enabled && mode === 'hourly' && slot !== null,
      })),
    ],
  })

  function switchMode(next: Mode) {
    tapFeedback()
    setMode(next)
    // By the hour is one day; by the night it needs a check-out again.
    if (next === 'hourly') {
      setStay({ from: stay.from, to: null })
      setStart(firstStart(stay.from, new Date()))
    } else {
      setStay({ from: stay.from, to: toISODate(addDays(new Date(`${stay.from}T12:00:00`), 1)) })
    }
  }

  const banner = stuck && (
    // Here, not only in a flat's sheet: the lost answer may be the booking that
    // took the last free flat, and then no flat is left to open.
    <div role="alert" className="tg-surface flex flex-col gap-2 rounded-[14px] px-3.5 py-3">
      <p className="text-sm">{t('miniapp.book.pending', { unit: stuck.unit, guest: stuck.body.guest_name })}</p>
      <button type="button" onClick={() => onSettle(stuck)} className="tg-active h-11 rounded-xl text-[15px] font-bold">
        {t('miniapp.book.settle')}
      </button>
    </div>
  )

  if (step === 2 && range) {
    const rows = listed.data ? flatRows(listed.data.items, listed.data.busy ?? []) : []
    const free = rows.filter((row) => row.free).length
    return (
      <Page
        title={t('miniapp.newBooking.title')}
        step={{ at: 2, of: 4, name: t('miniapp.newBooking.unit') }}
        onBack={() => setStep(1)}
      >
        {banner}
        {listed.isLoading && <p className="tg-hint text-sm">{t('miniapp.loading')}</p>}
        {listed.isError && <p className="text-sm">{t('miniapp.loadFailed')}</p>}
        {listed.data && (
          <p className="tg-hint text-sm">
            {when} · {t('miniapp.newBooking.freeOf', { free, all: rows.length })}
          </p>
        )}
        {listed.data && rows.length === 0 && <p className="text-sm">{t('miniapp.offer.nothingFree')}</p>}
        {rows.map((row) =>
          row.free ? (
            <button
              key={row.id}
              type="button"
              disabled={row.flat.total_price === null}
              onClick={() => {
                tapFeedback()
                onPick(row.flat, range!)
              }}
              className="tg-surface flex items-center gap-3 rounded-[14px] px-3.5 py-2.5 text-left disabled:opacity-60"
            >
              <span className="tg-soft tg-accent-text flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] font-bold">
                {row.flat.internal_name}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[15px] font-bold leading-tight">{row.flat.name}</span>
                <span className="tg-hint text-[13px]">
                  {mode === 'daily'
                    ? row.flat.total_price !== null &&
                      t('miniapp.newBooking.perNight', { price: formatMoney(perNight(row.flat.total_price, nights), lang) })
                    : t('miniapp.newBooking.depositNote', { price: formatMoney(row.flat.deposit ?? 0, lang) })}
                </span>
              </span>
              <span className="whitespace-nowrap text-[15px] font-bold">
                {row.flat.total_price !== null ? `${formatMoney(row.flat.total_price, lang)} ₸` : t('miniapp.noPrice')}
              </span>
            </button>
          ) : (
            <div key={row.id} className="tg-track tg-hint flex items-center gap-3 rounded-[14px] px-3.5 py-2.5">
              <span className="tg-hint-fill flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] font-bold">
                {row.flat.internal_name}
              </span>
              <span className="min-w-0 flex-1 text-sm">{row.flat.name}</span>
              <span className="text-[13px] font-semibold">
                {t('miniapp.newBooking.busyUntil', { day: formatDayMonth(row.flat.busy_until, lang) })}
              </span>
            </div>
          ),
        )}
      </Page>
    )
  }

  const isToday = stay.from === toISODate(new Date())
  return (
    <Page
      title={t('miniapp.newBooking.title')}
      step={{ at: 1, of: 4, name: t('miniapp.newBooking.when') }}
      onBack={onBack}
      main={{ label: t('miniapp.newBooking.showFree'), onClick: () => setStep(2), disabled: range === null }}
    >
      {banner}
      <div className="tg-track grid grid-cols-2 gap-1 rounded-xl p-1">
        {(['daily', 'hourly'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => switchMode(value)}
            className={`h-11 rounded-[9px] text-[15px] font-bold ${mode === value ? 'tg-surface' : 'tg-hint'}`}
          >
            {t(`miniapp.sell.${value}`)}
          </button>
        ))}
      </div>
      <MonthCalendar
        stay={stay}
        today={today}
        single={mode === 'hourly'}
        hint={calendarHint}
        onChange={(next) => {
          setStay(next)
          if (mode === 'hourly') setStart(firstStart(next.from, new Date()))
        }}
      />
      {mode === 'hourly' && (
        <>
          <HourGrid day={stay.from} value={start} end={endTime(start, hours.hours)} canNow={isToday} onChange={setStart} />
          <div>
            <p className="tg-hint mb-1.5 text-[13px] font-bold">{t('miniapp.newBooking.howLong')}</p>
            <div className="flex flex-wrap gap-1.5">
              {HOUR_TARIFFS.map((item, index) => {
                const price = tariffs[index].data ? chipPrice(tariffs[index].data.items, item.tariff) : null
                const on = item.tariff === tariff
                return (
                  <button
                    key={item.tariff}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      tapFeedback()
                      setTariff(item.tariff)
                    }}
                    className={`h-11 rounded-full border px-3.5 text-sm font-semibold ${on ? 'tg-active border-transparent' : 'tg-surface tg-line'}`}
                  >
                    {price === null
                      ? t(item.label)
                      : t('miniapp.newBooking.chip', { name: t(item.label), price: formatMoney(price, lang) })}
                  </button>
                )
              })}
            </div>
          </div>
        </>
      )}
      {range && <p className="tg-surface rounded-[14px] px-3.5 py-3 text-[15px] font-semibold">{when}</p>}
    </Page>
  )
}

/** The start by the hour: hours in a grid, minutes by five. Today's gone hours cannot be tapped. */
function HourGrid({
  day,
  value,
  end,
  canNow,
  onChange,
}: {
  day: string
  value: string
  end: string
  canNow: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  const now = new Date()
  const isToday = day === toISODate(now)
  const [hour, minute] = value.split(':').map(Number)
  const pad = (number: number) => String(number).padStart(2, '0')
  const cell = (on: boolean, gone = false) =>
    `h-11 rounded-[10px] border text-[15px] font-bold ${
      gone ? 'tg-root tg-hint border-transparent opacity-50' : on ? 'tg-active border-transparent' : 'tg-surface tg-line'
    }`
  const pick = (next: string) => {
    tapFeedback()
    onChange(next)
  }
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="tg-hint text-[13px] font-bold">{t('miniapp.newBooking.start')}</span>
        {canNow && (
          <button
            type="button"
            onClick={() => pick(nowStart(now))}
            className="tg-soft tg-accent-text h-9 rounded-[10px] px-3.5 text-sm font-bold"
          >
            {t('miniapp.sell.now')}
          </button>
        )}
      </div>
      <div className="tg-surface flex flex-col gap-2.5 rounded-[14px] p-3">
        <p className="text-center text-[30px] font-bold tracking-wide">
          {value} <span className="tg-hint text-lg">→ {end}</span>
        </p>
        <p className="tg-hint text-xs font-bold">{t('miniapp.sell.hour')}</p>
        <div className="grid grid-cols-6 gap-1.5">
          {Array.from({ length: 24 }, (_, h) => {
            const gone = isToday && h < now.getHours()
            return (
              <button
                key={h}
                type="button"
                aria-pressed={h === hour}
                disabled={gone}
                onClick={() => pick(`${pad(h)}:${pad(minute)}`)}
                className={cell(h === hour, gone)}
              >
                {pad(h)}
              </button>
            )
          })}
        </div>
        <p className="tg-hint text-xs font-bold">{t('miniapp.sell.minutes')}</p>
        <div className="grid grid-cols-6 gap-1.5">
          {Array.from({ length: 12 }, (_, index) => index * 5).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={m === minute}
              onClick={() => pick(`${pad(hour)}:${pad(m)}`)}
              className={cell(m === minute)}
            >
              :{pad(m)}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
