/**
 * One month to tap the dates in: the first tap is the check-in, the next later
 * day the check-out. Past days cannot be tapped. With `single`, one tap picks
 * one day (a stay by the hour).
 */

import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { tapFeedback } from '../../lib/telegram'
import { dayRole, monthCells, pickDay, type Stay } from './calendar'
import { intlLocale, toISODate } from './format'

// A year ahead: bookings further out are rare and go through the web.
const MONTHS_AHEAD = 11

export default function MonthCalendar({
  stay,
  today,
  single = false,
  onChange,
}: {
  stay: Stay
  today: Date
  single?: boolean
  onChange: (stay: Stay) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = intlLocale(i18n.language)
  const [offset, setOffset] = useState(() => {
    const from = new Date(`${stay.from}T12:00:00`)
    return Math.max(0, (from.getFullYear() - today.getFullYear()) * 12 + from.getMonth() - today.getMonth())
  })
  const month = new Date(today.getFullYear(), today.getMonth() + offset, 1)
  const todayIso = toISODate(today)
  // 5 January 2026 is a Monday: the week's short names in the app's language.
  const weekdays = Array.from({ length: 7 }, (_, day) =>
    new Date(2026, 0, 5 + day).toLocaleDateString(locale, { weekday: 'short' }),
  )

  const turn = (delta: number) => {
    tapFeedback()
    setOffset(offset + delta)
  }
  const arrow = 'tg-root flex h-11 w-11 items-center justify-center rounded-xl disabled:opacity-30'

  return (
    <div className="tg-surface rounded-xl px-2 pb-2 pt-1">
      <div className="flex items-center justify-between">
        <button type="button" aria-label={t('miniapp.calendar.prev')} disabled={offset === 0} onClick={() => turn(-1)} className={arrow}>
          <ChevronLeft className="h-5 w-5" />
        </button>
        <span className="text-sm font-bold first-letter:uppercase">
          {month.toLocaleDateString(locale, { month: 'long' })} {month.getFullYear()}
        </span>
        <button
          type="button"
          aria-label={t('miniapp.calendar.next')}
          disabled={offset >= MONTHS_AHEAD}
          onClick={() => turn(1)}
          className={arrow}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {weekdays.map((name) => (
          <span key={name} aria-hidden="true" className="tg-hint py-1 text-center text-xs font-bold">
            {name}
          </span>
        ))}
        {monthCells(month).map((date, index) => {
          if (!date) return <span key={`blank-${index}`} />
          const day = toISODate(date)
          const role = dayRole(stay, day)
          const ends = role === 'checkIn' || role === 'checkOut'
          const look = ends
            ? 'tg-active'
            : role === 'inside'
              ? 'tg-soft tg-accent-text'
              : day === todayIso
                ? 'border-2 border-[var(--tg-theme-button-color,#111827)]'
                : ''
          const label = [
            date.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long' }),
            role === 'checkIn' && !single ? t('miniapp.calendar.checkIn') : null,
            role === 'checkOut' ? t('miniapp.calendar.checkOut') : null,
            day === todayIso ? t('miniapp.calendar.today') : null,
          ]
            .filter(Boolean)
            .join(', ')
          return (
            <button
              key={day}
              type="button"
              aria-label={label}
              aria-pressed={role !== null}
              disabled={day < todayIso}
              onClick={() => {
                tapFeedback()
                onChange(single ? { from: day, to: null } : pickDay(stay, day))
              }}
              className={`h-11 rounded-lg text-sm font-semibold disabled:opacity-30 ${look}`}
            >
              {date.getDate()}
            </button>
          )
        })}
      </div>
    </div>
  )
}
