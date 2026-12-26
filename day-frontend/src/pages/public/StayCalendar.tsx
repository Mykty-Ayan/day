import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { addDays, format, parseISO } from 'date-fns'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { isDayBlocked } from '../../lib/booking-dates'
import { SITE_MAX_NIGHTS, money, stayQuote, takenDays, type PublicNight } from '../../lib/public-stay'
import { lastOf } from '../../lib/utils'

export type Range = { checkIn: string | null; checkOut: string | null }

const iso = (d: Date) => format(d, 'yyyy-MM-dd')
const next = (day: string, n = 1) => iso(addDays(parseISO(day), n))

/** The flat's free dates as the approved mockup (28.10): a week strip with the price under
 *  each day, or the months one under another; quick picks above, the picked stay below. */
export function StayCalendar({
  nights,
  today,
  locale,
  range,
  onRange,
  minNights,
  deposit,
  checkInHour,
  checkOutHour,
  byNight,
  total: exact,
  guests,
  inSheet = false,
}: {
  nights: PublicNight[]
  today: string
  locale: string
  range: Range
  onRange: (next: Range) => void
  minNights: number | null
  deposit: number | null
  checkInHour: number | null
  checkOutHour: number | null
  /** Quick picks of nights only where the flat sells nights. */
  byNight: boolean
  /** The booking's own price for the picked nights, once known; until then their sum. */
  total?: number
  /** How many guests that price is for. */
  guests?: number
  /** In the dates' window (DatesSheet): the months at once, no card of its own, and no sums below:
   *  the window's foot says them. */
  inSheet?: boolean
}) {
  const heading = useId()
  const { t } = useTranslation()
  const { checkIn, checkOut } = range
  const [view, setView] = useState<'week' | 'month'>(inSheet ? 'month' : 'week')
  const [shownMonth, setShownMonth] = useState(today.slice(0, 7))
  const [away, setAway] = useState(false)
  const strip = useRef<HTMLDivElement>(null)
  const months = useRef<HTMLDivElement>(null)

  const free = useMemo(() => new Set(nights.filter((n) => n.free).map((n) => n.date)), [nights])
  const prices = useMemo(() => new Map(nights.map((n) => [n.date, n.price])), [nights])
  // From this week's Monday to the day after the last night loaded: whole weeks for the strip.
  const days = useMemo(() => {
    const first = parseISO(today)
    const monday = addDays(first, -((first.getDay() + 6) % 7))
    const last = lastOf(nights)?.date ?? today
    const out: string[] = []
    for (let d = monday; iso(d) <= next(last) || out.length % 7 !== 0; d = addDays(d, 1)) out.push(iso(d))
    return out
  }, [today, nights])
  // A night the page has not loaded counts as taken, to the calendar's last cell.
  const taken = useMemo(() => takenDays(nights, lastOf(days) ?? today), [nights, days, today])
  const byMonth = useMemo(() => {
    const groups = new Map<string, string[]>()
    for (const day of days) if (day >= today) groups.set(day.slice(0, 7), [...(groups.get(day.slice(0, 7)) ?? []), day])
    return [...groups.entries()]
  }, [days, today])

  const weekdays = t('guest.weekdays').split(' ')
  const monthName = new Intl.DateTimeFormat(locale, { month: 'long' })
  const weekdayLong = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' })
  const dayLong = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' })
  const dayShort = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' })
  const number = new Intl.NumberFormat(locale)

  const count = checkIn && checkOut ? Math.round((parseISO(checkOut).getTime() - parseISO(checkIn).getTime()) / 864e5) : 0
  const total = exact ?? (checkIn && checkOut ? stayQuote(nights, checkIn, checkOut).total : 0)
  const short = count > 0 && minNights != null && count < minNights ? minNights : null

  // The month in the header: the strip's Thursday, or the top month of the list.
  function onStripScroll() {
    const el = strip.current
    if (!el) return
    const week = Math.round(Math.abs(el.scrollLeft) / el.clientWidth)
    const thursday = days[week * 7 + 3]
    if (thursday) setShownMonth(thursday.slice(0, 7))
    setAway(week !== Math.floor(Math.max(0, days.indexOf(today)) / 7))
  }
  function onMonthsScroll() {
    const el = months.current
    if (!el) return
    const top = lastOf([...el.querySelectorAll<HTMLElement>('[data-month]')].filter((m) => m.offsetTop - el.offsetTop <= el.scrollTop + 40))
    if (top?.dataset.month) setShownMonth(top.dataset.month)
    setAway(Boolean(top?.dataset.month && top.dataset.month !== today.slice(0, 7)))
  }

  // Show a day: the strip turns to its week, the list scrolls to its month.
  function reveal(day: string) {
    if (view === 'week' && strip.current) {
      const week = Math.floor(days.indexOf(day) / 7)
      const dir = document.documentElement.dir === 'rtl' ? -1 : 1
      strip.current.scrollTo({ left: dir * week * strip.current.clientWidth, behavior: 'smooth' })
    } else if (months.current) {
      const cell = months.current.querySelector<HTMLElement>(`[data-night="${day}"]`)
      if (cell) months.current.scrollTo({ top: cell.offsetTop - months.current.offsetTop - 40, behavior: 'smooth' })
    }
  }
  // A new view opens on the stay picked, or on today.
  const anchor = checkIn ?? today
  useEffect(() => {
    if (view === 'week' && strip.current) {
      const week = Math.floor(Math.max(0, days.indexOf(anchor)) / 7)
      strip.current.scrollLeft = (document.documentElement.dir === 'rtl' ? -1 : 1) * week * strip.current.clientWidth
    }
    if (view === 'month' && months.current) {
      const cell = months.current.querySelector<HTMLElement>(`[data-night="${anchor}"]`)
      months.current.scrollTop = cell ? cell.offsetTop - months.current.offsetTop - 40 : 0
    }
    setShownMonth(anchor.slice(0, 7))
    // Only when the view changes: the guest's own scrolling stays theirs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])

  // From the state as it is now: a day past the next taken night starts a new stay.
  function pick(day: string) {
    onRange(
      checkIn && !checkOut && day > checkIn && !isDayBlocked(day, taken, checkIn)
        ? { checkIn, checkOut: day }
        : { checkIn: day, checkOut: null },
    )
  }

  // A quick pick: n nights from today, or from the nearest day with n free nights in a row.
  // A check-in already picked is where they count from.
  const from = checkIn && !checkOut ? checkIn : today
  function quick(n: number, fromTodayOnly: boolean): Range | null {
    for (let start = fromTodayOnly ? today : from; prices.has(start); start = next(start)) {
      let ok = true
      for (let k = 0; k < n && ok; k++) ok = free.has(next(start, k))
      if (ok) return { checkIn: start, checkOut: next(start, n) }
      if (fromTodayOnly) return null
    }
    return null
  }
  const picks = [
    { n: 1, label: t('guest.quickToday'), range: quick(1, true) },
    { n: 2, label: t('guest.quickNights', { count: 2 }), range: quick(2, false) },
    { n: 3, label: t('guest.quickNights', { count: 3 }), range: quick(3, false) },
    { n: 7, label: t('guest.quickWeek'), range: quick(7, false) },
  ]

  function cell(day: string) {
    const past = day < today
    // Past the next taken night a free day is not a check-out, but it can start a new stay.
    const off = !past && isDayBlocked(day, taken, checkIn && !checkOut ? checkIn : null) && taken.has(day)
    const edge = day === checkIn || day === checkOut
    const inside = Boolean(checkIn && checkOut && day > checkIn && day < checkOut)
    const band = inside || Boolean(checkIn && checkOut && edge)
    const price = prices.get(day)
    const label = past
      ? ''
      : day === checkIn
        ? t('guest.dayIn')
        : day === checkOut
          ? t('guest.dayOut')
          : taken.has(day)
            ? t('guest.taken')
            : price != null && free.has(day)
              ? number.format(price)
              : ''
    // What the eye reads under the day, said with the day: the price with its currency.
    const spoken = label && label === (price != null ? number.format(price) : null) ? money(price!, locale) : label
    return (
      <button
        key={day}
        type="button"
        data-night={day}
        disabled={past || off}
        onClick={() => pick(day)}
        aria-pressed={edge || inside}
        aria-label={`${dayLong.format(parseISO(day))}${spoken ? `, ${spoken}` : ''}`}
        // The whole cell: a button is only as wide as its number otherwise, and the band breaks.
        className="relative flex w-full flex-col items-center pb-1 pt-1"
      >
        {band && (
          <span
            aria-hidden
            data-band
            className={`absolute top-1 h-10 bg-[color-mix(in_srgb,var(--accent)_16%,white)] ${
              day === checkIn ? 'start-1/2 end-0' : day === checkOut ? 'start-0 end-1/2' : 'start-0 end-0'
            }`}
          />
        )}
        <span
          className={`guest-day relative z-[1] flex h-10 w-10 items-center justify-center rounded-full text-lg font-medium ${
            edge
              ? 'bg-[var(--accent)] font-bold text-[var(--on-accent)]'
              : inside || day === today
                ? 'font-bold text-[var(--accent)]'
                : past
                  ? 'text-[#C7C7CC]'
                  : off
                    ? 'text-[#C7C7CC] line-through'
                    : ''
          }`}
        >
          {Number(day.slice(8))}
        </span>
        <span className={`mt-1 h-4 whitespace-nowrap text-xs ${edge || inside ? 'font-semibold text-[var(--accent)]' : 'text-[#6B6B74]'}`}>{label}</span>
      </button>
    )
  }

  const [year, month] = shownMonth.split('-').map(Number)
  const lead = (day: string) => (parseISO(day).getDay() + 6) % 7

  return (
    <section aria-labelledby={heading} className={inSheet ? '' : 'm-2 rounded-[28px] bg-white p-4'}>
      {/* The heading for a screen reader: the month says it to the eye. */}
      <h2 id={heading} className="sr-only">{t('guest.freeDates')}</h2>
      {/* Wraps on a 320px phone: a long month, the view switch and «Сегодня» do not fit one line. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-hidden className="flex items-baseline gap-2 whitespace-nowrap">
          <span className="font-guest-display text-2xl font-bold capitalize tracking-[-0.03em]">{monthName.format(new Date(year, month - 1, 1))}</span>
          <span className="text-sm font-semibold text-[#6B6B74]">{year}</span>
        </p>
        <div className={`flex flex-wrap items-center gap-1 ${inSheet ? '' : 'grow justify-between'}`}>
          <div role="radiogroup" aria-label={t('guest.calendarView')} className="flex rounded-xl bg-[#F3F3F6] p-1">
            {(['week', 'month'] as const).map((v) => {
              return (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={view === v}
                  onClick={() => setView(v)}
                  className={`flex h-10 min-w-11 items-center justify-center rounded-xl px-3 text-sm font-semibold ${view === v ? 'bg-white text-[var(--accent)] shadow-[0_1px_3px_rgba(17,17,20,0.12)]' : 'text-[#6B6B74]'}`}
                >
                  {t(v === 'week' ? 'guest.viewWeek' : 'guest.viewMonth')}
                </button>
              )
            })}
          </div>
          <div className="flex items-center">
            {/* The strip shows one week: the arrows say there are more, and turn them without a swipe or a wheel. */}
            {view === 'week' &&
              (['weekPrev', 'weekNext'] as const).map((key) => {
                const Icon = key === 'weekPrev' ? ChevronLeft : ChevronRight
                return (
                  <button
                    key={key}
                    type="button"
                    aria-label={t(`guest.${key}`)}
                    onClick={() => {
                      const el = strip.current
                      if (el) el.scrollBy({ left: (key === 'weekPrev' ? -1 : 1) * (document.documentElement.dir === 'rtl' ? -1 : 1) * el.clientWidth, behavior: 'smooth' })
                    }}
                    className="flex h-11 w-11 items-center justify-center text-[var(--accent)]"
                  >
                    <Icon className="h-5 w-5 rtl:rotate-180" aria-hidden />
                  </button>
                )
              })}
            {/* Only once the guest has turned the dates away from today. */}
            {away && (
              <button type="button" onClick={() => reveal(today)} className="ms-1 h-11 px-1 text-base font-semibold text-[var(--accent)]">
                {t('guest.today')}
              </button>
            )}
          </div>
        </div>
      </div>

      {byNight && (
        // Four a row do not fit a phone in most languages: two rows of two there.
        <div className="mt-3 grid grid-cols-2 gap-2 @md/guest:grid-cols-4">
          {picks.map(({ n, label, range: r }) => {
            const on = r && checkIn === r.checkIn && checkOut === r.checkOut
            return (
              <button
                key={n}
                type="button"
                disabled={!r || (minNights != null && n < minNights)}
                aria-pressed={Boolean(on)}
                onClick={() => {
                  if (!r) return
                  onRange(r)
                  // A stay the week strip cannot show whole, a week always, opens the months.
                  const week = (day: string) => Math.floor(days.indexOf(day) / 7)
                  if (view === 'week' && week(r.checkOut!) !== week(r.checkIn!)) setView('month')
                  else reveal(r.checkIn!)
                }}
                className={`min-h-11 rounded-full px-3 text-sm leading-tight font-semibold disabled:text-[#B4B4BD] ${on ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'bg-[#F3F3F6] text-[#111114]'}`}
              >
                {label}
              </button>
            )
          })}
        </div>
      )}

      <div aria-hidden className="mt-4 grid grid-cols-7 text-center text-xs font-semibold text-[#6B6B74]">
        {weekdays.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>

      {view === 'week' ? (
        <div ref={strip} onScroll={onStripScroll} className="mt-2 flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]">
          {days.map((day, n) => (
            <div key={day} className={`flex-[0_0_calc(100%/7)] ${n % 7 === 0 ? 'snap-start [scroll-snap-stop:always]' : ''}`}>
              {cell(day)}
            </div>
          ))}
        </div>
      ) : (
        <div
          ref={months}
          onScroll={onMonthsScroll}
          className={`mt-1 overflow-y-auto [mask-image:linear-gradient(#000_88%,transparent)] [scrollbar-width:none] ${inSheet ? 'h-[min(380px,42vh)]' : 'h-[380px]'}`}
        >
          {byMonth.map(([key, list]) => (
            <div key={key} data-month={key} className="pb-2">
              <h3 className="px-2 pb-1 pt-2 text-base font-bold capitalize text-[var(--accent)]">
                {monthName.format(parseISO(`${key}-01`))}
              </h3>
              <div className="grid grid-cols-7">
                {Array.from({ length: lead(list[0]) }, (_, n) => <span key={n} />)}
                {list.map(cell)}
              </div>
            </div>
          ))}
        </div>
      )}

      <div aria-live="polite" className="mt-2 border-t border-[#EEEEF2] px-1 pt-3 text-center text-base font-semibold">
        {!checkIn ? (
          t('guest.pickCheckIn')
        ) : !checkOut ? (
          <>
            <span className="first-letter:uppercase">{t('guest.checkInOn', { day: weekdayLong.format(parseISO(checkIn)) })}</span>{' '}
            <span className="font-medium text-[#6B6B74]">{t('guest.pickCheckOut')}</span>
          </>
        ) : (
          <>
            {dayLong.format(parseISO(checkIn))} → {dayLong.format(parseISO(checkOut))}{' '}
            <span className="font-medium text-[#6B6B74]">
              · <span>{t('guest.nights', { count })}</span>
            </span>
            {short != null && <span className="mt-1 block text-sm text-[#8A5A00]">{t('guest.minNights', { count: short })}</span>}
            {count > SITE_MAX_NIGHTS && <span className="mt-1 block text-sm text-[#8A5A00]">{t('guest.maxSiteNights', { n: SITE_MAX_NIGHTS })}</span>}
          </>
        )}
        {checkIn && (
          <button type="button" onClick={() => onRange({ checkIn: null, checkOut: null })} className="mx-auto mt-2 block h-11 px-4 text-sm font-semibold text-[var(--accent)]">
            {t('guest.resetDates')}
          </button>
        )}
      </div>

      {!inSheet && checkIn && checkOut && (
        <div className="mt-3 flex justify-between gap-3 border-t border-[#EEEEF2] pt-3 text-sm">
          <div className="flex flex-col">
            <span className="text-[#6B6B74]">{t('guest.checkIn')}</span>
            <b className="text-base">
              {dayShort.format(parseISO(checkIn))}
              {checkInHour != null && `, ${t('guest.from', { hour: checkInHour })}`}
            </b>
          </div>
          <div className="flex flex-col text-end">
            <span className="text-[#6B6B74]">{t('guest.checkOut')}</span>
            <b className="text-base">
              {dayShort.format(parseISO(checkOut))}
              {checkOutHour != null && `, ${t('guest.until', { hour: checkOutHour })}`}
            </b>
          </div>
        </div>
      )}


      {!inSheet && checkIn && checkOut && short == null && (
        <div className="mt-4 rounded-[20px] bg-[#F3F3F6] p-4">
          <div className="flex justify-between py-1 text-base">
            <span>
              {t('guest.nights', { count })}
              {guests != null && ` · ${t('guestOffer.guests', { count: guests })}`}
            </span>
            <span data-testid="stay-total">{money(total, locale)}</span>
          </div>
          {deposit != null && (
            <div className="flex justify-between gap-3 py-1 text-base text-[#6B6B74]">
              <span>{t('guest.depositLine')}</span>
              <span className="whitespace-nowrap">{money(deposit, locale)}</span>
            </div>
          )}
          {exact == null && <p className="mt-2 text-sm text-[#6B6B74]">{t('guest.totalHint')}</p>}
        </div>
      )}
    </section>
  )
}
