/**
 * A new booking over the whole screen, in four steps: when (by the night in a
 * month, or by the hour: a day, the start and a tariff); which flat (every flat
 * sold that way, the taken ones greyed with when they free); the guest; the
 * booking to check. It ends on "Booking made", with the guest's link and the
 * payment next.
 */

import { useEffect, useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { calculatePrice, listGuests } from '../../api/bookings'
import { checkBlacklist, getAvailability, MINIAPP_ADULTS, type AvailableProperty } from '../../api/miniapp'
import { listRecentChats } from '../../api/recentChats'
import { formatPhone, phoneDigits, phoneE164 } from '../../lib/phone'
import { promoCodeAsked, promoQuote, promoRefusedText, promoTakenLabel } from '../../lib/promo-booking'
import { normaliseCode } from '../../lib/promo-codes'
import { openWhatsApp, tapFeedback } from '../../lib/telegram'
import type { Booking, BookingCreateInput } from '../../types/booking'
import { CheckStep, GuestStep, PendingBanner, PromoField, type GuestForm } from './BookGuest'
import { firstStart, nowStart, type Stay } from './calendar'
import { addDays, formatDayMonth, formatDayShort, formatMoney, toISODate } from './format'
import { DoneView, Page, LoadFailed } from './miniapp-ui'
import MonthCalendar from './MonthCalendar'
import { chipPrice, endTime, flatRows, HOUR_TARIFFS, perNight, type HourTariff } from './new-booking'
import { hourlyRange, nightsBetween, type SellRange } from './sell'
import { useBookAttempt } from './useBookAttempt'
import { useClosingConfirmation } from './useClosingConfirmation'

type Mode = 'daily' | 'hourly'

// The most a flat with no capacity set is booked for.
const MAX_GUESTS = 8

export default function NewBooking({
  enabled,
  today,
  onBack,
  onPay,
}: {
  enabled: boolean
  today: Date
  onBack: () => void
  /** "Record payment" after the booking: the payment screen for the prepayment. */
  onPay: (booking: Booking) => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const money = (value: number) => `${formatMoney(value, lang)} ₸`
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [unit, setUnit] = useState<AvailableProperty | null>(null)
  const [form, setForm] = useState<GuestForm>({ phone: '', name: '', guests: MINIAPP_ADULTS, source: 'direct' })
  const [created, setCreated] = useState<Booking | null>(null)
  const [linkSent, setLinkSent] = useState(false)
  const attempt = useBookAttempt(setCreated)
  useClosingConfirmation(!created && Boolean(form.name.trim() || form.phone.trim()))
  const [mode, setMode] = useState<Mode>('daily')
  // Tonight, one night: the call that comes most.
  const [stay, setStay] = useState<Stay>(() => ({ from: toISODate(today), to: toISODate(addDays(today, 1)) }))
  const [start, setStart] = useState(() => firstStart(toISODate(today), new Date()))
  const [tariff, setTariff] = useState<HourTariff>('3h')
  // The code the guest named; by the hour none is taken, so none is sent.
  const [promoText, setPromoText] = useState('')
  const promoCode = mode === 'daily' ? normaliseCode(promoText) : ''
  // The price is asked again once the typing stops, not at every letter.
  const [askedCode, setAskedCode] = useState(promoCode)
  useEffect(() => {
    const timer = setTimeout(() => setAskedCode(promoCode), 300)
    return () => clearTimeout(timer)
  }, [promoCode])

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

  // The guest's phone finds who stayed before and asks the colleagues' blacklist.
  const digits = phoneDigits(form.phone)
  const lookup = enabled && step >= 3 && digits.length >= 11
  const knownQuery = useQuery({
    // Per company: a chat relinked to another one must not see this one's guests.
    queryKey: ['miniapp', 'guest', attempt.company, digits],
    queryFn: attempt.inThisCompany(() => listGuests({ phone: digits })),
    enabled: lookup,
    staleTime: 60_000,
  })
  const warningQuery = useQuery({
    queryKey: ['miniapp', 'blacklist', attempt.company, digits],
    queryFn: attempt.inThisCompany(() => checkBlacklist(digits)),
    enabled: lookup,
    staleTime: 60_000,
  })
  // Asked from the first step, so the guest step opens on the list, not on a field that then gives way.
  // Without chats (none yet, or the list did not load) the guest step asks the phone.
  const chatsQuery = useQuery({
    queryKey: ['miniapp', 'recent-chats', attempt.company],
    queryFn: attempt.inThisCompany(() => listRecentChats()),
    enabled,
    staleTime: 30_000,
  })
  const guest = lookup ? knownQuery.data?.items[0] : undefined
  // The server books an existing guest under the name already on file.
  const guestName = guest?.name || form.name.trim()

  const body = (): BookingCreateInput => ({
    property_id: unit!.property_id,
    guest_name: guestName,
    guest_phone: phoneE164(form.phone),
    check_in: range!.checkIn,
    check_out: range!.checkOut,
    rental_mode: range!.rentalMode,
    source: form.source,
    adults_count: form.guests,
    children_count: 0,
    promo_code: promoCode || undefined,
  })

  // The price never judges the phone, so it would go on naming a discount the save refused: it asks without the code meanwhile.
  const standing = unit && range ? attempt.promoRefusedFor(body()) : null
  const pricedCode = promoCodeAsked(askedCode, standing)
  // A code once per guest is judged by the guest's phone, so the phone goes with the code.
  const promoPhone = pricedCode ? phoneE164(form.phone) : ''
  const quote = useQuery({
    queryKey: ['miniapp', 'quote', unit?.property_id, range?.checkIn, range?.checkOut, range?.rentalMode, form.guests, pricedCode, promoPhone],
    queryFn: () =>
      calculatePrice({
        property_id: unit!.property_id,
        check_in: range!.checkIn,
        check_out: range!.checkOut,
        adults_count: form.guests,
        children_count: 0,
        rental_mode: range!.rentalMode,
        ...(pricedCode ? { promo_code: pricedCode, ...(promoPhone ? { guest_phone: promoPhone } : {}) } : {}),
      }),
    enabled: enabled && step === 4 && unit !== null && range !== null,
  })
  // A price asked for a code since typed over says nothing of the one on screen.
  const quoted = askedCode === promoCode ? quote.data : undefined

  // A booking whose answer was lost stands above every step: no other one starts until it is settled.
  const banner = (
    <>
      {attempt.pending && <PendingBanner attempt={attempt} pending={attempt.pending} />}
      {attempt.error && !attempt.pending && (
        <p role="alert" className="text-sm font-semibold">
          {attempt.error}
        </p>
      )}
    </>
  )
  const deposit = unit?.deposit ?? 0
  const home = { label: t('miniapp.flow.toHome'), onClick: onBack }

  if (created && linkSent) {
    return (
      <DoneView
        title={t('miniapp.newBooking.linkOpened')}
        text={t('miniapp.newBooking.linkOpenedText')}
        actions={[{ label: t('miniapp.home.pay'), onClick: () => onPay(created), primary: true }, home]}
        onBack={onBack}
      />
    )
  }

  if (created) {
    const total = Number(created.total_price)
    const lines = [
      `${created.guest_name || guestName} · ${unit?.internal_name ?? ''}`,
      when,
      deposit > 0 ? t('miniapp.newBooking.totalWithDeposit', { total: money(total), deposit: money(deposit) }) : money(total),
    ]
    const link = created.guest_url
    return (
      <DoneView
        title={t('miniapp.newBooking.made')}
        text={lines.join('\n')}
        actions={[
          ...(link
            ? [
                {
                  label: t('miniapp.newBooking.sendLink'),
                  primary: true,
                  onClick: () => {
                    openWhatsApp(
                      created.guest_phone ?? form.phone,
                      t('miniapp.booking.guestLinkText', { name: created.guest_name ?? guestName, url: link }),
                    )
                    setLinkSent(true)
                  },
                },
              ]
            : []),
          { label: t('miniapp.home.pay'), onClick: () => onPay(created), primary: !link },
          home,
        ]}
        onBack={onBack}
      />
    )
  }

  if (step === 3 && unit && range) {
    const known = guest ? { name: guest.name, bookings: guest.bookings_count ?? 0 } : null
    return (
      <Page
        title={t('miniapp.newBooking.title')}
        step={{ at: 3, of: 4, name: t('miniapp.newBooking.guest') }}
        onBack={() => setStep(2)}
        main={{
          label: t('miniapp.newBooking.next'),
          onClick: () => setStep(4),
          disabled: digits.length < 11 || !guestName,
        }}
      >
        {banner}
        <GuestStep
          form={form}
          onChange={(next) => setForm({ ...form, ...next })}
          known={known}
          warning={warningQuery.data?.warned ? warningQuery.data.message : null}
          maxGuests={unit.max_guests ?? MAX_GUESTS}
          locked={attempt.locked}
          chats={chatsQuery.data ?? []}
        />
      </Page>
    )
  }

  if (step === 4 && unit && range) {
    const total = quoted ? Number(quoted.total) : null
    const breaches = attempt.breachesFor(body())
    const promo = promoCode ? promoQuote(quoted) : null
    const promoError = standing
      ? promoRefusedText(standing, t)
      : promo?.kind === 'refused'
        ? promoRefusedText(promo.refused, t)
        : undefined
    const book = (overrideRules = false) => attempt.askBook(body(), unit.name, digits, overrideRules)
    return (
      <Page
        title={t('miniapp.newBooking.title')}
        step={{ at: 4, of: 4, name: t('miniapp.newBooking.check') }}
        onBack={() => setStep(3)}
        main={
          attempt.pending
            ? undefined
            : {
                label: attempt.locked
                  ? t('miniapp.book.saving')
                  : total !== null
                    ? t('miniapp.newBooking.book', { total: money(total) })
                    : t('miniapp.book.confirm'),
                onClick: () => book(),
                // A refused code would be refused by the server too: it is said at the field.
                disabled: attempt.locked || total === null || promoError !== undefined,
              }
        }
      >
        {banner}
        <CheckStep
          rows={[
            {
              label: t('miniapp.newBooking.rowUnit'),
              value: `${unit.internal_name} · ${unit.name}`,
              go: () => setStep(2),
              aria: t('miniapp.newBooking.changeUnit'),
            },
            { label: t('miniapp.newBooking.rowWhen'), value: when, go: () => setStep(1), aria: t('miniapp.newBooking.changeWhen') },
            {
              label: t('miniapp.newBooking.rowGuest'),
              value: `${guestName}, ${formatPhone(form.phone.trim())}`,
              go: () => setStep(3),
              aria: t('miniapp.newBooking.changeGuest'),
            },
            { label: t('miniapp.newBooking.guests'), value: String(form.guests) },
            { label: t('miniapp.newBooking.rowSource'), value: t(`bookings.sources.${form.source}`) },
            // Above the price, as a discount reads: already taken off it.
            ...(promo?.kind === 'taken'
              ? [{ label: promoTakenLabel(promo, promoCode, t), value: `−${money(promo.amount)}` }]
              : []),
            {
              label: t('miniapp.newBooking.rowPrice'),
              value: total !== null ? money(total) : quote.isError ? t('miniapp.noPrice') : '…',
            },
            { label: t('miniapp.newBooking.rowDeposit'), value: money(deposit) },
          ]}
          locked={attempt.locked}
          breaches={breaches}
          onBookAnyway={() => book(true)}
        >
          {mode === 'daily' && (
            <PromoField
              value={promoText}
              onChange={setPromoText}
              locked={attempt.locked}
              error={promoError}
              note={promo?.kind === 'longStay' ? t('bookings.promo.longStay') : undefined}
            />
          )}
        </CheckStep>
      </Page>
    )
  }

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
        {listed.isError && <LoadFailed />}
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
                setUnit(row.flat)
                setForm({ ...form, guests: Math.min(form.guests, row.flat.max_guests ?? MAX_GUESTS) })
                setStep(3)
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
