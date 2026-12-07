/**
 * A new booking, steps 1 and 2: when, then which flat is free and for how much.
 * Steps 3 and 4 (the guest, the check) are the book sheet a free flat opens.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, DoorOpen, Minus, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { getAvailability, type AvailableProperty } from '../../api/miniapp'
import { tapFeedback } from '../../lib/telegram'
import { firstStart, nowStart, type Stay } from './calendar'
import { addDays, formatDay, formatMoney, formatTime, toISODate } from './format'
import { ActionButton, Chip, Section } from './miniapp-ui'
import MonthCalendar from './MonthCalendar'
import { hourlyRange, nightsBetween, type SellRange } from './sell'

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  const step = (delta: number) => {
    tapFeedback()
    onChange(Math.min(max, Math.max(min, value + delta)))
  }
  return (
    <div className="tg-surface flex items-center justify-between rounded-xl px-3 py-2">
      <span className="text-sm">{label}</span>
      <span className="flex items-center gap-3">
        <button type="button" aria-label="−" onClick={() => step(-1)} className="tg-root h-9 w-9 rounded-full">
          <Minus className="mx-auto h-4 w-4" />
        </button>
        <span className="w-6 text-center text-sm font-bold">{value}</span>
        <button type="button" aria-label="+" onClick={() => step(1)} className="tg-root h-9 w-9 rounded-full">
          <Plus className="mx-auto h-4 w-4" />
        </button>
      </span>
    </div>
  )
}

// The server names tariffs "3h" / "6h"; the texts are keyed h3 / h6.
const TARIFF_KEY = { '3h': 'h3', '6h': 'h6', night: 'night', day: 'day' } as const

export default function SellScreen({
  enabled,
  today,
  onPick,
}: {
  enabled: boolean
  today: Date
  onPick: (unit: AvailableProperty, range: SellRange) => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [step, setStep] = useState<1 | 2>(1)
  const [mode, setMode] = useState<'daily' | 'hourly'>('daily')
  // Tonight, one night: the call that comes most.
  const [stay, setStay] = useState<Stay>(() => ({ from: toISODate(today), to: toISODate(addDays(today, 1)) }))
  const [start, setStart] = useState(() => firstStart(toISODate(today), new Date()))
  const [hours, setHours] = useState(3)
  const [guests, setGuests] = useState(2)

  const day = (iso: string) => formatDay(`${iso}T12:00:00`, lang)
  let range: SellRange | null = null
  let caption: string
  if (mode === 'daily') {
    if (stay.to) range = { checkIn: stay.from, checkOut: stay.to, rentalMode: 'daily', guests }
    caption = stay.to
      ? `${day(stay.from)} → ${day(stay.to)} · ${t('miniapp.book.nights', {
          count: nightsBetween(new Date(`${stay.from}T12:00:00`), new Date(`${stay.to}T12:00:00`)),
        })}`
      : t('miniapp.calendar.pickOut')
  } else {
    const slot = hourlyRange(stay.from, start, hours)
    range = slot ? { ...slot, rentalMode: 'hourly', guests } : null
    caption = range
      ? `${formatDay(range.checkIn, lang)} ${formatTime(range.checkIn, lang)}–${formatTime(range.checkOut, lang)} · ${t(
          'miniapp.sell.hoursShort',
          { count: hours },
        )}`
      : ''
  }

  const availability = useQuery({
    queryKey: ['miniapp', 'availability', range?.rentalMode, range?.checkIn, range?.checkOut, guests],
    queryFn: () =>
      getAvailability(range!.checkIn, range!.checkOut, { adults: guests, withRuleBreaches: true, rentalMode: range!.rentalMode }),
    enabled: enabled && step === 2 && range !== null,
  })

  function switchMode(next: 'daily' | 'hourly') {
    setMode(next)
    // By the hour is one day; by the night it needs a check-out again.
    if (next === 'hourly') {
      setStay({ from: stay.from, to: null })
      setStart(firstStart(stay.from, new Date()))
    } else {
      setStay({ from: stay.from, to: toISODate(addDays(new Date(`${stay.from}T12:00:00`), 1)) })
    }
  }

  return (
    <>
      <div aria-hidden="true" className="flex gap-1">
        {[1, 2, 3, 4].map((segment) => (
          <span key={segment} className={`h-1 flex-1 rounded-full ${segment <= step ? 'tg-active' : 'tg-surface'}`} />
        ))}
      </div>
      <p className="tg-hint text-xs font-bold">
        {t('miniapp.newBooking.step', { step, name: t(step === 1 ? 'miniapp.newBooking.when' : 'miniapp.newBooking.unit') })}
      </p>

      {step === 1 ? (
        <>
          <div className="flex gap-1">
            <Chip label={t('miniapp.sell.daily')} active={mode === 'daily'} onClick={() => switchMode('daily')} />
            <Chip label={t('miniapp.sell.hourly')} active={mode === 'hourly'} onClick={() => switchMode('hourly')} />
          </div>
          <MonthCalendar
            stay={stay}
            today={today}
            single={mode === 'hourly'}
            onChange={(next) => {
              setStay(next)
              if (mode === 'hourly') setStart(firstStart(next.from, new Date()))
            }}
          />
          {mode === 'hourly' && (
            <>
              <HourGrid day={stay.from} value={start} onChange={setStart} />
              <Stepper label={t('miniapp.sell.hours')} value={hours} min={1} max={12} onChange={setHours} />
            </>
          )}
          <Stepper label={t('miniapp.sell.guests')} value={guests} min={1} max={10} onChange={setGuests} />
          <p className={`text-sm font-semibold ${stay.to || mode === 'hourly' ? '' : 'tg-accent-text'}`}>{caption}</p>
          <ActionButton tone="primary" disabled={range === null} onClick={() => setStep(2)}>
            {t('miniapp.newBooking.showFree')}
          </ActionButton>
        </>
      ) : (
        <>
          <button
            type="button"
            aria-label={t('miniapp.newBooking.changeDates')}
            onClick={() => {
              tapFeedback()
              setStep(1)
            }}
            className="tg-surface flex min-h-[48px] w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold"
          >
            <span className="flex-1">{caption}</span>
            <ChevronRight className="tg-accent-text h-5 w-5" />
          </button>

          {availability.isLoading && <p className="tg-hint text-sm">{t('miniapp.loading')}</p>}
          {availability.isError && <p className="text-sm">{t('miniapp.loadFailed')}</p>}

          {availability.data && range && (
            <Section
              icon={<DoorOpen className="h-4 w-4" />}
              title={t('miniapp.freeProperties')}
              count={availability.data.items.length}
              emptyLabel={t('miniapp.offer.nothingFree')}
            >
              {availability.data.items.map((item) => (
                <button
                  key={item.property_id}
                  type="button"
                  disabled={item.total_price === null}
                  onClick={() => {
                    tapFeedback()
                    onPick(item, range)
                  }}
                  className="flex min-h-[52px] w-full items-center gap-3 px-3 py-2.5 text-left disabled:opacity-60"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{item.name}</span>
                    <span className="tg-hint block truncate text-xs">{item.internal_name}</span>
                    {item.tariff && (
                      <span className="tg-hint block text-xs">
                        {t(`tariffs.${TARIFF_KEY[item.tariff]}`)}
                        {item.tariff_reason && ` · ${t(`tariffs.reason.${item.tariff_reason}`)}`}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs font-bold">
                    {item.total_price !== null ? `${formatMoney(item.total_price, lang)} ₸` : t('miniapp.noPrice')}
                  </span>
                </button>
              ))}
            </Section>
          )}
        </>
      )}
    </>
  )
}

/** The start by the hour: hours in a grid, minutes by five. Today's gone hours cannot be tapped. */
function HourGrid({ day, value, onChange }: { day: string; value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation()
  const now = new Date()
  const isToday = day === toISODate(now)
  const [hour, minute] = value.split(':').map(Number)
  const pad = (number: number) => String(number).padStart(2, '0')
  const cell = (on: boolean) => `h-11 rounded-lg text-sm font-bold disabled:opacity-30 ${on ? 'tg-active' : 'tg-root'}`
  const pick = (next: string) => {
    tapFeedback()
    onChange(next)
  }
  return (
    <div className="tg-surface space-y-2 rounded-xl p-3">
      <div className="flex items-center justify-between">
        <span className="text-2xl font-bold tabular-nums">{value}</span>
        {isToday && (
          <button type="button" onClick={() => pick(nowStart(now))} className="tg-root tg-accent-text h-11 rounded-lg px-4 text-sm font-bold">
            {t('miniapp.sell.now')}
          </button>
        )}
      </div>
      <p className="tg-hint text-xs font-bold">{t('miniapp.sell.hour')}</p>
      <div className="grid grid-cols-6 gap-1.5">
        {Array.from({ length: 24 }, (_, h) => (
          <button
            key={h}
            type="button"
            aria-pressed={h === hour}
            disabled={isToday && h < now.getHours()}
            onClick={() => pick(`${pad(h)}:${pad(minute)}`)}
            className={cell(h === hour)}
          >
            {pad(h)}
          </button>
        ))}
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
  )
}
