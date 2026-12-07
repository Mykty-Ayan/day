/**
 * A booking over the whole screen, as the mockup draws it: the guest with a call
 * and a WhatsApp button, the stay and its money in rows, the next steps as big
 * buttons, "Cancel booking" under them. Below that, what the mockup leaves out:
 * payments, the deposit, the check-in text. Money and anything that cannot be
 * undone go through a confirmation first.
 */

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Send, User, Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  addPayment,
  calculatePrice,
  changeBookingStatus,
  confirmPayment,
  getBooking,
  updateBooking,
  voidPaymentKey,
} from '../../api/bookings'
import { getProperty } from '../../api/properties'
import type { Booking, BookingPayment, BookingStatus, PaymentMethod } from '../../types/booking'
import { confirmAction, copyText, openWhatsApp, resultFeedback, tapFeedback } from '../../lib/telegram'
import { parseApiDateTime } from '../../utils/date-time'
import {
  canCancel,
  cardActions,
  depositState,
  extendedCheckOut,
  latestCall,
  loadAttempt,
  afterFailure,
  nextCall,
  phoneDigits,
  receiveOutcome,
  sameAttempt,
  saveAttempt,
  settlement,
  storedAttempt,
  suggestedDeposit,
  withMoneyLock,
  type MoneyAttempt,
} from './booking-card'
import { cardRead, readyToAct, secretsFresh } from './card-state'
import CheckDone from './CheckDone'
import { formatDay, formatDayShort, formatMoney, formatMoneyExact, formatTime } from './format'
import DepositRow from './DepositRow'
import EditBookingSheet from './EditBookingSheet'
import GuestSheet from './GuestSheet'
import { errorText } from './errors'
import { buildCheckInMessage } from './messages'
import { ActionButton, Chip, DoneView, Field, Page } from './miniapp-ui'
import { stepAskKeys } from '../../lib/booking-status'
import { paymentSuggestions } from '../../lib/booking-money'
import { useFirstNight } from '../../hooks/useFirstNight'
import { useClosingConfirmation } from './useClosingConfirmation'

/** The single legal step forward from each status.
 *
 *  The backend refuses to skip a link — pending goes to confirmed, never
 *  straight to checked_in — so offering a fixed "Заселить" button turned into
 *  an error the moment a booking was taken by phone. */
const NEXT_STEP: Partial<Record<BookingStatus, { status: BookingStatus; labelKey: string }>> = {
  pending: { status: 'confirmed', labelKey: 'miniapp.booking.confirm' },
  confirmed: { status: 'checked_in', labelKey: 'miniapp.booking.checkIn' },
  checked_in: { status: 'checked_out', labelKey: 'miniapp.booking.checkOut' },
  checked_out: { status: 'completed', labelKey: 'miniapp.booking.complete' },
}

/** What stands over the card: the card itself, or one of the screens its buttons lead to. */
type View =
  | { kind: 'card' }
  | { kind: 'checked'; as: 'in' | 'out'; booking: Booking }
  | { kind: 'cancelAsk' }
  | { kind: 'cancelled' }
  | { kind: 'linkOpened' }

const METHODS: PaymentMethod[] = ['transfer', 'cash', 'card']

type PaymentAttempt = Extract<MoneyAttempt, { kind: 'payment' }>
type ReceiveAttempt = Extract<MoneyAttempt, { kind: 'receive' }>

/** localStorage when the browser allows it; the attempt then outlives the card. */
function attemptStorage(): Storage | undefined {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

function newKey(): string {
  return crypto.randomUUID()
}

export default function BookingCard({
  booking: opened,
  today,
  onClose,
  onHome,
}: {
  booking: Booking | null
  today: Date
  onClose: () => void
  /** "To home" on the screens after a step: the card closes and the home tab shows. */
  onHome: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const queryClient = useQueryClient()
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('transfer')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editingGuest, setEditingGuest] = useState(false)
  const [view, setView] = useState<View>({ kind: 'card' })
  // "Record payment" scrolls here until the payment screen of the mockup lands.
  const moneyRef = useRef<HTMLDivElement>(null)
  const [openedAt] = useState(() => Date.now())
  // A check still out when the card closes must not act on what it reads.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  // A payment whose answer never came: it may be recorded already. Until it is
  // settled by a retry with the same key, no other payment is started.
  // Restored when the card opens: it may have been closed while the call was out.
  const [unsettled, setUnsettledState] = useState<MoneyAttempt | null>(() =>
    opened ? loadAttempt(attemptStorage(), opened.id) : null,
  )
  function setUnsettled(attempt: MoneyAttempt | null): boolean {
    const kept = opened ? saveAttempt(attemptStorage(), opened.id, attempt) : false
    setUnsettledState(attempt)
    return kept
  }
  useClosingConfirmation(Boolean(opened) && amount.trim() !== '')

  // A row from a list is a snapshot: a payment confirms a pending booking, a
  // status change moves it. The card works on the booking as the server has it.
  const fresh = useQuery({
    // Someone else (the CRM, the web) may have moved it since the last look.
    ...cardRead(['miniapp', 'booking', opened?.id], (signal) => getBooking(opened!.id, signal)),
    enabled: Boolean(opened),
    // Kept current while the card is open: the guest text carries the lockbox
    // code only with a read from the last seconds.
    refetchInterval: 10_000,
  })
  const booking = fresh.data?.booking ?? opened
  // Acting on a booking read before this card opened sends old dates or statuses.
  const settling = !readyToAct(fresh, openedAt)

  // Read on every open, like the booking: Wi-Fi and guest-only facts depend on
  // the caller's rights, which may have changed since a cached read.
  const property = useQuery({
    ...cardRead(['miniapp', 'property', booking?.property_id], (signal) => getProperty(booking!.property_id, signal)),
    enabled: Boolean(booking),
  })

  // Booking and payments from one answer: a total from one read and payments
  // from another showed debts that were already paid.
  const payments = fresh.data?.payments ?? []
  const sums = settlement(booking?.total_price ?? 0, payments)
  const { waiting } = sums
  // Until the card's own read lands, the list row's figures: no payments read is not "nothing paid".
  const paid = fresh.data ? sums.paid : (opened?.paid_amount ?? 0)
  const due = fresh.data ? sums.due : Math.max(0, (opened?.total_price ?? 0) - paid)
  // Minibar orders on the guest's tab: owed on top of the stay, paid on the order itself.
  const ordersDue = fresh.data?.booking.orders_due ?? booking?.orders_due ?? 0
  const received = payments.filter((payment) => payment.status === 'completed')
  const suggested = paymentSuggestions(due, booking?.total_price ?? 0, useFirstNight(booking))

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ['miniapp'] })
  }

  // Whether an answer is about the attempt on the phone now. A late answer to an
  // earlier one (the card was closed and reopened meanwhile) must not settle a newer one.
  function isCurrent(attempt: MoneyAttempt): boolean {
    return opened ? sameAttempt(loadAttempt(attemptStorage(), opened.id), attempt) : false
  }

  // Whether a failed send may change the attempt: only the latest send of the one
  // on the phone. An earlier send's late refusal says nothing about a lost retry.
  function failedLatest(attempt: MoneyAttempt): MoneyAttempt | null {
    const stored = opened ? storedAttempt(attemptStorage(), opened.id) : null
    return latestCall(stored, attempt) ? stored : null
  }

  // Every read and write of the money attempt runs under a lock the app's windows
  // share: two windows must not each start a payment, or overwrite the other's.
  function underLock<T>(run: () => T): Promise<T> {
    return withMoneyLock(opened?.id ?? '', run)
  }

  // The attempt is settled: gone from the phone unless another one took its place.
  function settled(attempt: MoneyAttempt): Promise<void> {
    return underLock(() => {
      if (isCurrent(attempt)) setUnsettled(null)
      else setUnsettledState(opened ? loadAttempt(attemptStorage(), opened.id) : null)
    })
  }

  const [checking, setChecking] = useState(false)

  function fail(mutationError: unknown) {
    resultFeedback('error')
    setError(errorText(mutationError, t('miniapp.loadFailed'), t))
  }

  function done() {
    resultFeedback('success')
    setError('')
    refresh()
  }

  const extend = useMutation({
    mutationFn: (checkOut: string) => updateBooking(booking!.id, { check_out: checkOut }),
    onSuccess: () => done(),
    onError: fail,
  })

  const setStatus = useMutation({
    mutationFn: (status: BookingStatus) => changeBookingStatus(booking!.id, status),
    onSuccess: (_, status) => {
      done()
      if (!alive.current || !booking) return
      // Check-in and check-out end on their own screens, a cancellation on its own; a confirmation stays on the card.
      if (status === 'checked_in' || status === 'checked_out')
        setView({ kind: 'checked', as: status === 'checked_in' ? 'in' : 'out', booking: { ...booking, status } })
      if (status === 'cancelled') setView({ kind: 'cancelled' })
    },
    onError: fail,
  })

  const pay = useMutation({
    mutationFn: (attempt: PaymentAttempt) =>
      addPayment(booking!.id, { amount: attempt.amount, type: 'payment', method: attempt.method }, attempt.key),
    onSuccess: (_, attempt) =>
      void underLock(() => {
        if (!isCurrent(attempt)) return refresh()
        setUnsettled(null)
        setAmount('')
        done()
      }),
    onError: (mutationError, attempt) =>
      void underLock(() => {
        const stored = failedLatest(attempt)
        if (!stored) return
        // Kept (it was saved before sending) unless the server clearly refused it.
        setUnsettled(afterFailure(stored, mutationError))
        fail(mutationError)
      }),
  })

  const receive = useMutation({
    // Confirming twice is harmless on the server, so a retry is always safe.
    mutationFn: (attempt: ReceiveAttempt) => confirmPayment(booking!.id, attempt.paymentId),
    onSuccess: (_, attempt) =>
      void underLock(() => {
        if (!isCurrent(attempt)) return refresh()
        setUnsettled(null)
        done()
      }),
    onError: (mutationError, attempt) =>
      void underLock(() => {
        const stored = failedLatest(attempt)
        if (!stored) return
        setUnsettled(afterFailure(stored, mutationError))
        fail(mutationError)
      }),
  })

  // Money moves one step at a time: until a payment lands and the list is reread,
  // or while an earlier attempt has no known outcome, "Balance" and every money
  // button would work from the old figures.
  const moneyBusy = settling || pay.isPending || receive.isPending || unsettled !== null

  if (!booking) return null

  const next = NEXT_STEP[booking.status]
  const target = extendedCheckOut(booking)
  const hourly = booking.rental_mode === 'hourly'
  const digits = phoneDigits(booking.guest_phone)
  const amountValue = Number(amount)
  // The lockbox code only with a booking read in the last seconds and the flat
  // read since the card opened: the CRM may cancel the stay while the card is open.
  const secretsOk = secretsFresh(fresh, openedAt, Date.now()) && readyToAct(property, openedAt)
  const checkInText = buildCheckInMessage(booking, property.data, lang, t, secretsOk)
  const money = (value: number) => `${formatMoney(value, lang)} ₸`
  // What a payment sends, to the tiyn: a confirmation must name the sum that goes.
  const exact = (value: number) => `${formatMoneyExact(value, lang)} ₸`
  const when = (value: string) => `${formatDay(value, lang)} ${formatTime(value, lang)}`
  const unit = booking.property_internal_name || booking.property_name || '—'
  const guest = booking.guest_name || '—'
  const stay = hourly
    ? t('miniapp.card.whenHours', {
        day: formatDayShort(booking.check_in, lang),
        from: formatTime(booking.check_in, lang),
        to: formatTime(booking.check_out, lang),
      })
    : t('miniapp.card.whenNights', { from: formatDayShort(booking.check_in, lang), to: formatDayShort(booking.check_out, lang) })
  const debt = due + ordersDue
  const deposit = depositState(fresh.data?.booking ?? booking, fresh.data?.deposits ?? [])
  const actions = cardActions(booking, { debt, depositMissing: deposit === 'missing', today })
  const home = { label: t('miniapp.flow.toHome'), onClick: onHome }
  const backToCard = () => setView({ kind: 'card' })

  async function askExtend() {
    if (!target || !booking) return
    // The new total first: a night added to a hand-set price is a free night.
    let message = t('miniapp.booking.extendAsk', { until: when(target) })
    if (booking.total_price !== booking.calculated_price) {
      message = t('miniapp.booking.extendManual', { until: when(target) })
    } else {
      try {
        const quote = await calculatePrice({
          property_id: booking.property_id,
          check_in: booking.check_in,
          check_out: target,
          adults_count: booking.adults_count,
          children_count: booking.children_count,
          rental_mode: booking.rental_mode,
        })
        message = t('miniapp.booking.extendPrice', { until: when(target), total: money(quote.total) })
      } catch {
        // No quote is no reason to refuse; the question just says less.
      }
    }
    // Closed while the price was asked: the question must not appear over another card.
    if (!alive.current) return
    if ((await confirmAction(message)) && alive.current) extend.mutate(target)
  }

  async function askStep(status: BookingStatus) {
    const question = `${t(stepAskKeys[status] ?? '')} ${t(status === 'confirmed' ? 'bookings.steps.canCancel' : 'bookings.steps.noUndo')}`
    if ((await confirmAction(question)) && alive.current) setStatus.mutate(status)
  }


  // Each send is numbered and kept before it goes out, under the lock: closing
  // the card mid-request must not lose the key, a late failure of an earlier
  // send must not undo a later one, and another window's attempt is never
  // overwritten — a first send finds none, a retry finds its own.
  async function send(attempt: MoneyAttempt) {
    const call = await underLock(() => {
      const stored = opened ? storedAttempt(attemptStorage(), opened.id) : null
      if (attempt.call ? !sameAttempt(stored, attempt) : stored !== null) {
        // Settled or started in another window: show what is on the phone now.
        setUnsettledState(opened ? loadAttempt(attemptStorage(), opened.id) : null)
        return 'other' as const
      }
      const next = nextCall(stored ? { ...stored, uncertain: stored.uncertain || attempt.uncertain } : attempt)
      if (setUnsettled(next)) return next
      // A first send that cannot be kept is not sent at all.
      if (!attempt.call) setUnsettledState(null)
      return 'notKept' as const
    })
    if (call === 'other') {
      // The other window's money may have landed: nothing moves on this card's
      // old figures, so the typed amount goes and the booking is read again.
      setAmount('')
      refresh()
      return resultFeedback('error')
    }
    if (call === 'notKept') {
      resultFeedback('error')
      setError(t('miniapp.booking.notKept'))
      return
    }
    if (call.kind === 'payment') pay.mutate(call)
    else receive.mutate(call)
  }

  async function askPay() {
    const methodLabel = t(`miniapp.methods.${method}`)
    if (await confirmAction(t('miniapp.booking.payAsk', { amount: exact(amountValue), method: methodLabel }))) {
      if (!alive.current) return
      send({ kind: 'payment', amount: amountValue, method, key: newKey() } satisfies PaymentAttempt)
    }
  }

  // Settles an attempt whose answer was lost, on the server. For a payment the
  // key is voided under its lock: either it recorded the payment, or it never
  // will, even if the first send is still on its way. "Received" has no key:
  // a fresh read settles it only once the payment shows completed.
  async function checkAttempt(attempt: MoneyAttempt) {
    setChecking(true)
    try {
      if (attempt.kind === 'payment') {
        const outcome = await voidPaymentKey(booking!.id, attempt.key)
        await settled(attempt)
        if (!outcome.voided) {
          // Recorded: the amount still in the field must not be paid again.
          setAmount('')
          return done()
        }
        // Never recorded: the amount stays in the field to be entered again.
        setError(t('miniapp.booking.notRecorded', { amount: money(attempt.amount) }))
        refresh()
        return
      }
      // The card's own read: cancelled if the card closes, never a stale answer
      // written into the cache as fresh.
      const startedAt = Date.now()
      const read = await fresh.refetch()
      if (!alive.current) return
      if (!read.isSuccess || read.dataUpdatedAt < startedAt) return fail(read.error)
      const outcome = receiveOutcome(read.data.payments.find((item) => item.id === attempt.paymentId))
      // Still pending: the lost confirm may land yet, so only a retry may follow.
      if (outcome === 'waiting') return setError(t('miniapp.booking.notReceived', { amount: money(attempt.amount) }))
      await settled(attempt)
      if (outcome === 'received') return done()
      setError(t('miniapp.booking.receiveGone', { amount: money(attempt.amount) }))
    } catch (checkError) {
      fail(checkError)
    } finally {
      setChecking(false)
    }
  }

  async function askReceive(payment: BookingPayment) {
    if (await confirmAction(t('miniapp.booking.receivedAsk', { amount: money(payment.amount) }))) {
      if (!alive.current) return
      send({ kind: 'receive', paymentId: payment.id, amount: payment.amount } satisfies ReceiveAttempt)
    }
  }

  if (view.kind === 'checked') return <CheckDone kind={view.as} booking={view.booking} onHome={onHome} />
  if (view.kind === 'cancelled')
    return (
      <DoneView
        title={t('miniapp.card.cancelled')}
        text={t('miniapp.card.cancelledText', { unit })}
        actions={[{ ...home, primary: true }]}
        onBack={onHome}
      />
    )
  if (view.kind === 'linkOpened')
    return (
      <DoneView
        title={t('miniapp.newBooking.linkOpened')}
        text={t('miniapp.newBooking.linkOpenedText')}
        actions={[{ label: t('miniapp.card.backToCard'), onClick: backToCard }, { ...home, primary: true }]}
        onBack={backToCard}
      />
    )
  if (view.kind === 'cancelAsk')
    return (
      <DoneView
        ask
        title={t('miniapp.card.cancelAsk')}
        text={[`${guest} · ${unit}`, stay, t('miniapp.card.cancelText')].join('\n')}
        error={error}
        actions={[
          {
            label: t('miniapp.booking.cancel'),
            onClick: () => setStatus.mutate('cancelled'),
            danger: true,
            disabled: settling || setStatus.isPending,
          },
          { label: t('miniapp.card.keep'), onClick: backToCard },
        ]}
        onBack={backToCard}
      />
    )

  const rows: { label: string; value: string; tone?: 'bad' | 'good' }[] = [
    { label: t('miniapp.newBooking.rowUnit'), value: [booking.property_internal_name, booking.property_name].filter(Boolean).join(' · ') || '—' },
    { label: t('miniapp.newBooking.rowWhen'), value: stay },
    { label: t('miniapp.newBooking.guests'), value: String(booking.adults_count + booking.children_count) },
    { label: t('miniapp.card.total'), value: money(booking.total_price) },
    { label: t('miniapp.card.paid'), value: money(paid) },
    ...(deposit
      ? [
          {
            label: t('miniapp.newBooking.rowDeposit'),
            value: t(deposit === 'missing' ? 'miniapp.card.depositMissing' : 'miniapp.card.depositReceived'),
            tone: deposit === 'missing' ? ('bad' as const) : ('good' as const),
          },
        ]
      : []),
    {
      label: t('miniapp.card.debt'),
      value: debt > 0 ? money(debt) : t('miniapp.card.noDebt'),
      tone: debt > 0 ? ('bad' as const) : ('good' as const),
    },
  ]

  const run: Record<(typeof actions)[number]['id'], { label: string; onClick: () => void; disabled: boolean }> = {
    pay: {
      label: t('miniapp.home.pay'),
      onClick: () => moneyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      disabled: false,
    },
    step: {
      label: next ? t(next.labelKey) : '',
      onClick: () => next && askStep(next.status),
      disabled: settling || setStatus.isPending,
    },
    extend: { label: t('miniapp.home.extend'), onClick: askExtend, disabled: settling || extend.isPending },
    edit: { label: t('miniapp.edit.open'), onClick: () => setEditing(true), disabled: settling },
    link: {
      label: t('miniapp.booking.guestLink'),
      onClick: () => {
        openWhatsApp(
          booking.guest_phone ?? '',
          t('miniapp.booking.guestLinkText', { name: booking.guest_name ?? '', url: booking.guest_url }),
        )
        setView({ kind: 'linkOpened' })
      },
      disabled: settling,
    },
  }

  // The screen is named by the guest for a screen reader: "Booking" alone says nothing about which.
  return (
    <Page title={t('miniapp.card.title')} label={guest} onBack={onClose}>
      <div className="tg-surface rounded-[14px] p-3.5">
        <p className="text-xl font-bold leading-tight">{guest}</p>
        {booking.guest_phone && <p className="tg-hint text-sm">{booking.guest_phone}</p>}
        {digits && (
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <a
              href={`tel:+${digits}`}
              className="tg-soft tg-accent-text flex h-11 items-center justify-center rounded-xl text-sm font-bold"
            >
              {t('miniapp.booking.call')}
            </a>
            <button
              type="button"
              onClick={() => openWhatsApp(booking.guest_phone ?? '', '')}
              className="tg-soft tg-accent-text h-11 rounded-xl text-sm font-bold"
            >
              {t('miniapp.card.whatsapp')}
            </button>
          </div>
        )}
      </div>

      <div className="tg-surface flex shrink-0 flex-col overflow-hidden rounded-[14px] leading-tight">
        {rows.map((row) => (
          <div key={row.label} className="tg-line flex justify-between gap-3 border-b px-3.5 py-[11px] text-[15px] last:border-b-0">
            <span className="tg-hint shrink-0">{row.label}</span>
            <span
              className={`text-right font-semibold ${row.tone === 'bad' ? 'tg-bad-text' : row.tone === 'good' ? 'tg-good-text' : ''}`}
            >
              {row.value}
            </span>
          </div>
        ))}
      </div>

      {actions.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              disabled={run[action.id].disabled}
              onClick={() => {
                tapFeedback()
                run[action.id].onClick()
              }}
              className={`h-[52px] rounded-xl text-[15px] font-bold disabled:opacity-40 ${
                action.primary ? 'tg-active' : 'tg-soft tg-accent-text'
              }`}
            >
              {run[action.id].label}
            </button>
          ))}
        </div>
      )}

      {canCancel(booking.status) && (
        <button
          type="button"
          disabled={settling}
          onClick={() => {
            tapFeedback()
            setError('')
            setView({ kind: 'cancelAsk' })
          }}
          className="tg-bad-text h-11 shrink-0 text-[15px] font-semibold disabled:opacity-40"
        >
          {t('miniapp.booking.cancel')}
        </button>
      )}

      {/* Below the mockup's card: what it leaves out. */}
      {booking.overbooking && (
        <p role="alert" className="rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white">
          {t('bookings.overbooking.detail')}
        </p>
      )}

      {booking.status === 'cancelled' && (
        <p className="tg-bad rounded-xl px-3.5 py-3 text-sm font-semibold">{t('miniapp.card.cancelled')}</p>
      )}

      {error && (
        <p role="alert" className="text-sm font-semibold">
          {error}
        </p>
      )}

      {fresh.isError && !fresh.isFetching && (
        <div className="grid grid-cols-[1fr_auto] items-center gap-2">
          <p className="text-sm">{t('miniapp.booking.stale')}</p>
          <ActionButton onClick={() => fresh.refetch()}>{t('miniapp.retry')}</ActionButton>
        </div>
      )}

      <div ref={moneyRef} className="flex scroll-mt-3 flex-col gap-3.5">
        {ordersDue > 0 && (
          <p className="tg-hint text-xs">{t('miniapp.booking.ordersDue', { amount: money(ordersDue) })}</p>
        )}
      {(due > 0 || waiting.length > 0 || received.length > 0 || unsettled) && (
        <div className="tg-surface space-y-3 rounded-xl p-3">
          <p className="text-sm font-semibold">{t('miniapp.booking.money')}</p>

          {received.map((payment) => (
            <p key={payment.id} className="flex justify-between text-xs">
              <span className="tg-hint">
                {formatDay(parseApiDateTime(payment.paid_at || payment.created_at).toISOString(), lang)} · {t(`miniapp.methods.${payment.method}`)}
              </span>
              <span>{money(payment.type === 'refund' ? -payment.amount : payment.amount)}</span>
            </p>
          ))}

          {waiting.map((payment) => (
            <div key={payment.id} className="flex items-center justify-between gap-2 text-xs">
              <span>
                {t('miniapp.booking.waiting')}: {money(payment.amount)}
              </span>
              <button
                type="button"
                disabled={moneyBusy}
                onClick={() => askReceive(payment)}
                className="tg-active rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-40"
              >
                {t('miniapp.booking.received')}
              </button>
            </div>
          ))}

          {unsettled && (
            <div className="space-y-2">
              <p className="text-xs">
                {t(unsettled.kind === 'payment' ? 'miniapp.booking.unsettled' : 'miniapp.booking.unsettledReceive', {
                  amount: money(unsettled.amount),
                })}
              </p>
              <ActionButton
                tone="primary"
                disabled={settling || checking || pay.isPending || receive.isPending}
                onClick={() => send(unsettled)}
              >
                <Wallet className="h-4 w-4" />
                {t('miniapp.booking.retryPayment', { amount: money(unsettled.amount) })}
              </ActionButton>
              <ActionButton
                disabled={checking || pay.isPending || receive.isPending}
                onClick={() => checkAttempt(unsettled)}
              >
                {checking ? t('miniapp.loading') : t('miniapp.booking.checkAttempt')}
              </ActionButton>
            </div>
          )}

          {due > 0 && !unsettled && (
            <>
              <div className="flex gap-1">
                {METHODS.map((value) => (
                  <Chip
                    key={value}
                    label={t(`miniapp.methods.${value}`)}
                    active={method === value}
                    onClick={() => setMethod(value)}
                  />
                ))}
              </div>
              <Field
                label={t('miniapp.booking.payment')}
                value={amount}
                onChange={setAmount}
                type="number"
                inputMode="numeric"
                placeholder={String(due)}
              />
              {/* Ready sums: the first night, half of the price, all that is left. */}
              <div className="flex flex-wrap gap-1">
                {[
                  ...(suggested.firstNight !== null ? [{ label: t('miniapp.booking.firstDay'), value: suggested.firstNight }] : []),
                  ...(suggested.half !== null ? [{ label: '50%', value: suggested.half }] : []),
                  { label: t('miniapp.booking.rest'), value: suggested.all },
                ]
                  .filter((option, i, all) => option.value > 0 && all.findIndex((o) => o.value === option.value) === i)
                  .map((option) => (
                    <Chip
                      key={option.label}
                      label={`${option.label} · ${exact(option.value)}`}
                      active={amountValue === option.value}
                      onClick={() => {
                        if (!moneyBusy) setAmount(String(option.value))
                      }}
                    />
                  ))}
              </div>
              <ActionButton
                tone="primary"
                disabled={moneyBusy || !(amountValue > 0)}
                onClick={askPay}
              >
                <Wallet className="h-4 w-4" />
                {amountValue > 0
                  ? t('miniapp.booking.recordAmount', { amount: exact(amountValue) })
                  : t('miniapp.booking.record')}
              </ActionButton>
            </>
          )}
        </div>
      )}

      <DepositRow
        bookingId={booking.id}
        suggestedAmount={suggestedDeposit(booking.rental_mode, property.data?.pricing ?? undefined, booking.total_price)}
        onError={fail}
        locked={moneyBusy}
      />
      </div>

      <pre className="tg-surface max-h-40 overflow-y-auto whitespace-pre-wrap rounded-xl p-3 text-xs">
        {checkInText}
      </pre>

      <div className="grid grid-cols-[1fr_auto] gap-2">
        <ActionButton
          tone="primary"
          disabled={settling}
          onClick={() => openWhatsApp(booking.guest_phone ?? '', checkInText)}
        >
          <Send className="h-4 w-4" />
          {t('miniapp.booking.sendGuest')}
        </ActionButton>
        <ActionButton
          disabled={settling}
          onClick={async () => {
            const ok = await copyText(checkInText)
            setCopied(ok)
            window.setTimeout(() => setCopied(false), 1500)
          }}
        >
          <Copy className="h-4 w-4" />
          {copied ? t('miniapp.copied') : t('miniapp.offer.copy')}
        </ActionButton>
      </div>

      <ActionButton disabled={settling} onClick={() => setEditingGuest(true)}>
        <User className="h-4 w-4" />
        {t('bookings.guestEdit.open')}
      </ActionButton>

      {editingGuest && <GuestSheet booking={booking} onClose={() => setEditingGuest(false)} />}

      {editing && (
        <EditBookingSheet
          // Edited from the booking as the server has it now, never a stale row.
          booking={booking}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false)
            setError('')
          }}
        />
      )}
    </Page>
  )
}
