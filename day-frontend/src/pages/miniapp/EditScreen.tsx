/**
 * "Edit booking" over the whole screen, as the mockup draws it: who it is, the
 * dates on a month, how many guests, what the price becomes, and the stay in the
 * way if there is one. Then "Booking changed".
 *
 * Below the mockup's part, what the phone could change before and still can:
 * the children among the guests, a price of one's own and a note. A booking by
 * the hour picks its day on the month and its times under it; the mockup has
 * none. Money is asked first: a price typed in is confirmed, and new dates on a
 * system price offer to reprice or keep the old sum, as the web edit does.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { calculatePrice, getBooking, listBookings, updateBooking } from '../../api/bookings'
import { changesStay, handPriceAfter } from '../../lib/booking-dates'
import { stayRuleBreaches, stayRuleText, type StayRuleBreach } from '../../lib/booking-errors'
import { MASK } from '../../lib/clarity'
import { confirmAction, resultFeedback, tapFeedback } from '../../lib/telegram'
import type { Booking, BookingUpdateInput } from '../../types/booking'
import { editClash, editPatch, formFromBooking } from './booking-edit'
import type { Stay } from './calendar'
import { cardRead, readyToAct } from './card-state'
import { errorText } from './errors'
import { formatDayShort, formatMoney, stayWhen } from './format'
import { ActionButton, DoneView, Field, Page, LoadFailed } from './miniapp-ui'
import MonthCalendar from './MonthCalendar'
import { nightsBetween } from './sell'
import { useClosingConfirmation } from './useClosingConfirmation'

// The most guests a stepper goes to: a flat for more is booked on the web.
const MAX_GUESTS = 20

type Props = { today: Date; onBack: () => void; onHome: () => void }

/** The form starts from the booking as the server has it now: a row from a list
 *  is a snapshot, and its old figures would go out as changes. */
export default function EditScreen({ booking: opened, ...props }: Props & { booking: Booking }) {
  const { t } = useTranslation()
  const [openedAt] = useState(() => Date.now())
  const fresh = useQuery({
    ...cardRead(['miniapp', 'booking', opened.id], (signal) => getBooking(opened.id, signal)),
  })
  // The form keeps the read it opened on: the save's own re-read must not send it
  // back to "Loading" and lose "Booking changed".
  const [pinned, setPinned] = useState<Booking | null>(null)
  if (!pinned && fresh.data && readyToAct(fresh, openedAt)) setPinned(fresh.data.booking)
  if (pinned) return <EditForm booking={pinned} {...props} />
  return (
    <Page title={t('miniapp.edit.title')} onBack={props.onBack}>
      {fresh.isError ? (
        <div role="alert" className="tg-surface space-y-2 rounded-[14px] px-3.5 py-3">
          <p className="text-sm">{t('miniapp.booking.stale')}</p>
          <ActionButton onClick={() => fresh.refetch()}>{t('miniapp.retry')}</ActionButton>
        </div>
      ) : (
        <p className="tg-hint text-sm">{t('miniapp.loading')}</p>
      )}
    </Page>
  )
}

function EditForm({ booking, today, onBack, onHome }: Props & { booking: Booking }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => formFromBooking(booking))
  const [error, setError] = useState('')
  const [quoting, setQuoting] = useState(false)
  // What was sent and refused by the flat's rules; "save anyway" resends it.
  const [refused, setRefused] = useState<{ patch: BookingUpdateInput; breaches: StayRuleBreach[] } | null>(null)
  const [choice, setChoice] = useState<{ patch: BookingUpdateInput; was: number; now: number; byHand: boolean } | null>(null)
  const [saved, setSaved] = useState<Booking | null>(null)

  const hourly = booking.rental_mode === 'hourly'
  // A guest already in keeps the day they came: a tap picks the new check-out.
  const fixedIn = booking.status === 'checked_in'

  const result = editPatch(booking, form)
  const patch = 'patch' in result ? result.patch : null
  const changed = patch !== null && Object.keys(patch).length > 0
  useClosingConfirmation(changed && !saved)
  const newIn = patch?.check_in ?? booking.check_in
  const newOut = patch?.check_out ?? booking.check_out

  const neighbours = useQuery({
    queryKey: ['miniapp', 'edit-neighbours', booking.property_id, newIn.slice(0, 10), newOut.slice(0, 10)],
    queryFn: () =>
      listBookings({ property_id: booking.property_id, date_from: newIn.slice(0, 10), date_to: newOut.slice(0, 10), per_page: 50 }),
    enabled: Boolean(patch?.check_in),
  })
  const clash = patch?.check_in ? editClash(booking.id, newIn, newOut, hourly, neighbours.data?.items ?? []) : null

  // The price after the save: a typed one, a system price reworked for new dates or guests,
  // a price set by hand with the tariff's difference on top, or the old one.
  const was = Number(booking.total_price)
  const byHand = was !== Number(booking.calculated_price)
  const reprices = patch !== null && patch.total_price === undefined && changesStay(booking, patch)
  const newPrice = async (sent: BookingUpdateInput) => {
    const quote = async (edit: BookingUpdateInput) => {
      const answer = await calculatePrice({
        property_id: booking.property_id,
        check_in: edit.check_in ?? booking.check_in,
        check_out: edit.check_out ?? booking.check_out,
        adults_count: edit.adults_count ?? booking.adults_count,
        children_count: edit.children_count ?? booking.children_count,
        rental_mode: booking.rental_mode,
        booking_id: booking.id,
      })
      return Number(answer.total)
    }
    const [quoted, before] = await Promise.all([quote(sent), byHand ? quote({}) : null])
    return before === null ? quoted : handPriceAfter(was, before, quoted)
  }
  const quote = useQuery({
    queryKey: ['miniapp', 'edit-quote', booking.id, was, newIn, newOut, patch?.adults_count, patch?.children_count],
    queryFn: () => newPrice(patch ?? {}),
    enabled: reprices,
    retry: false,
  })
  const now = patch?.total_price ?? (reprices ? (quote.data ?? was) : was)

  const money = (value: number) => `${formatMoney(value, lang)} ₸`
  const day = (iso: string) => formatDayShort(`${iso.slice(0, 10)}T12:00:00`, lang)
  const unit = booking.property_internal_name || booking.property_name || '—'

  const save = useMutation({
    mutationFn: (sent: BookingUpdateInput) => updateBooking(booking.id, sent),
    onSuccess: (answer) => {
      resultFeedback('success')
      queryClient.invalidateQueries({ queryKey: ['miniapp'] })
      setSaved(answer)
    },
    onError: (failure, sent) => {
      resultFeedback('error')
      const breaches = stayRuleBreaches(failure)
      setRefused(breaches ? { patch: sent, breaches } : null)
      if (!breaches) setError(errorText(failure, t('miniapp.saveFailed'), t))
    },
  })

  function change(next: Partial<typeof form>) {
    // An answer about the old form says nothing about the new one.
    setRefused(null)
    setChoice(null)
    setError('')
    setForm((current) => ({ ...current, ...next }))
  }

  async function submit() {
    if ('error' in result) return setError(t(`miniapp.edit.errors.${result.error}`))
    if (!changed) return onBack()
    if (result.patch.total_price !== undefined) {
      if (await confirmAction(t('miniapp.edit.priceAsk', { was: money(was), now: money(result.patch.total_price) })))
        save.mutate(result.patch)
      return
    }
    if (reprices) {
      setQuoting(true)
      try {
        const priced = quote.data ?? (await newPrice(result.patch))
        if (priced !== was) return setChoice({ patch: result.patch, was, now: priced, byHand })
      } catch {
        // No quote is no reason to stop the save; the server prices it as before.
      } finally {
        setQuoting(false)
      }
    }
    save.mutate(result.patch)
  }

  if (saved) {
    return (
      <DoneView
        title={t('miniapp.edit.done')}
        // The save's answer carries the stay, not the guest's name: the name is not edited here.
        text={[`${booking.guest_name || '—'} · ${unit}`, stayWhen(saved, lang), money(Number(saved.total_price))].join('\n')}
        actions={[{ label: t('miniapp.flow.toHome'), onClick: onHome, primary: true }]}
        onBack={onHome}
      />
    )
  }

  // The month shows the stay as the form has it; a tap moves the check-in, then the check-out.
  const stay: Stay = hourly
    ? { from: form.day, to: null }
    : { from: form.checkIn, to: form.checkOut && form.checkOut > form.checkIn ? form.checkOut : null }
  const pickStay = (next: Stay) => {
    if (hourly) return change({ day: next.from })
    if (fixedIn) return next.from > form.checkIn ? change({ checkOut: next.from }) : undefined
    change({ checkIn: next.from, checkOut: next.to ?? '' })
  }
  const nights = stay.to ? nightsBetween(new Date(`${stay.from}T12:00:00`), new Date(`${stay.to}T12:00:00`)) : 0
  const calendarHint = hourly
    ? { text: day(form.day) }
    : stay.to
      ? { text: t('miniapp.newBooking.whenNights', { from: day(stay.from), to: day(stay.to), nights: t('miniapp.newBooking.nights', { count: nights }) }) }
      : { text: t('miniapp.calendar.pickOut'), accent: true }

  const adults = Number(form.adults) || 0
  const children = Number(form.children) || 0
  const busy = save.isPending || quoting
  type Side = { aria: string; off: boolean; run: () => void }
  const side = ({ aria, off, run }: Side, sign: string) => (
    <button
      type="button"
      aria-label={aria}
      disabled={off || busy}
      onClick={() => {
        tapFeedback()
        run()
      }}
      className="tg-root tg-accent-text h-11 w-11 rounded-xl text-[22px] disabled:opacity-40"
    >
      {sign}
    </button>
  )
  const stepper = (label: string, value: number, fewer: Side, more: Side) => (
    <div className="tg-surface flex shrink-0 items-center justify-between rounded-[14px] py-2 pl-3.5 pr-2">
      <span className="text-[15px] font-semibold">{label}</span>
      <span className="flex items-center gap-2.5">
        {side(fewer, '−')}
        <span className="min-w-[84px] text-center text-base font-bold">{value}</span>
        {side(more, '+')}
      </span>
    </div>
  )

  return (
    <Page
      title={t('miniapp.edit.title')}
      onBack={onBack}
      main={
        choice || refused
          ? undefined
          : { label: t('miniapp.edit.save'), onClick: () => void submit(), disabled: busy || Boolean(clash) || neighbours.isLoading }
      }
    >
      <div className="tg-surface shrink-0 rounded-[14px] px-3.5 py-3">
        <p className="text-[15px] font-bold">{booking.guest_name || '—'}</p>
        <p className="tg-hint text-[13px]">
          {[...new Set([booking.property_internal_name, booking.property_name]), stayWhen(booking, lang)].filter(Boolean).join(' · ')}
        </p>
      </div>

      <MonthCalendar stay={stay} today={today} single={hourly} hint={calendarHint} onChange={pickStay} />
      {hourly && (
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('miniapp.edit.start')} type="time" value={form.start} onChange={(value) => change({ start: value })} />
          <Field label={t('miniapp.edit.end')} type="time" value={form.end} onChange={(value) => change({ end: value })} />
        </div>
      )}

      {stepper(
        t('miniapp.newBooking.guests'),
        adults + children,
        { aria: t('miniapp.newBooking.fewer'), off: adults <= 1, run: () => change({ adults: String(adults - 1) }) },
        { aria: t('miniapp.newBooking.more'), off: adults + children >= MAX_GUESTS, run: () => change({ adults: String(adults + 1) }) },
      )}

      <p className="tg-surface shrink-0 rounded-[14px] px-3.5 py-3 text-[15px]">
        {now === was ? t('miniapp.edit.priceSame', { price: money(was) }) : t('miniapp.edit.priceChange', { was: money(was), now: money(now) })}
      </p>
      {clash && (
        <p role="alert" className="tg-bad rounded-[14px] px-3.5 py-3 text-sm">
          {t('miniapp.edit.busy', { unit, guest: clash.guest_name || '—' })}
        </p>
      )}
      {neighbours.isError && (
        <LoadFailed />
      )}
      {error && (
        <p role="alert" className="tg-bad rounded-xl px-3.5 py-3 text-sm">
          {error}
        </p>
      )}

      {refused && (
        <div role="alert" className="tg-surface space-y-2 rounded-[14px] px-3.5 py-3">
          <p className="text-sm font-semibold">{t('bookings.stayRules.title')}</p>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {refused.breaches.map((breach) => (
              <li key={breach.rule}>{stayRuleText(breach, t)}</li>
            ))}
          </ul>
          <ActionButton tone="primary" disabled={busy} onClick={() => save.mutate({ ...refused.patch, override_rules: true })}>
            {t('miniapp.edit.saveAnyway')}
          </ActionButton>
        </div>
      )}
      {choice && (
        <div role="alert" className="tg-surface space-y-2 rounded-[14px] px-3.5 py-3">
          <p className="text-sm">
            {t(choice.byHand ? 'bookings.priceChoice.askByHand' : 'bookings.priceChoice.ask', { now: money(choice.now), was: money(choice.was) })}
          </p>
          {/* The server keeps a price set by hand: its new sum is sent. */}
          <ActionButton
            tone="primary"
            disabled={busy}
            onClick={() => save.mutate(choice.byHand ? { ...choice.patch, total_price: choice.now } : choice.patch)}
          >
            {t('bookings.priceChoice.reprice', { now: money(choice.now) })}
          </ActionButton>
          <ActionButton disabled={busy} onClick={() => save.mutate({ ...choice.patch, total_price: choice.was })}>
            {t('bookings.priceChoice.keep', { was: money(choice.was) })}
          </ActionButton>
        </div>
      )}

      {/* Below the mockup's part: what the phone could change before. */}
      {stepper(
        t('miniapp.edit.childrenOf'),
        children,
        { aria: t('miniapp.edit.fewerChildren'), off: children <= 0, run: () => change({ adults: String(adults + 1), children: String(children - 1) }) },
        { aria: t('miniapp.edit.moreChildren'), off: adults <= 1, run: () => change({ adults: String(adults - 1), children: String(children + 1) }) },
      )}
      <Field
        label={t('miniapp.edit.ownPrice')}
        inputMode="numeric"
        value={form.price === String(booking.total_price) ? '' : form.price}
        placeholder={String(booking.total_price)}
        onChange={(value) => change({ price: value.trim() === '' ? String(booking.total_price) : value })}
      />
      <div {...MASK}>
        <Field
          label={t('miniapp.edit.doorCode')}
          value={form.doorCode}
          placeholder={t('bookings.doorPlaceholder')}
          onChange={(value) => change({ doorCode: value })}
        />
      </div>
      <label className="block shrink-0">
        <span className="tg-hint mb-1.5 block text-[13px] font-bold">{t('miniapp.edit.notes')}</span>
        <textarea
          value={form.notes}
          rows={3}
          onChange={(event) => change({ notes: event.target.value })}
          className="tg-surface tg-line w-full rounded-xl border px-3.5 py-2.5 text-[15px]"
        />
      </label>
    </Page>
  )
}
