/**
 * A booking over the whole screen, as the mockup draws it: the guest with a call
 * and a WhatsApp button, the stay and its money in rows, the next steps as big
 * buttons, "Cancel booking" under them. Below that, what the mockup leaves out:
 * payments, the deposit, the check-in text. Money and anything that cannot be
 * undone go through a confirmation first.
 */

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Send, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { changeBookingStatus, getBooking } from '../../api/bookings'
import { listGuestOrders } from '../../api/guest-orders'
import { getProperty } from '../../api/properties'
import type { Booking, BookingPayment, BookingStatus } from '../../types/booking'
import { MASK } from '../../lib/clarity'
import { formatPhone } from '../../lib/phone'
import { promoBill, promoBillWords } from '../../lib/promo-booking'
import { confirmAction, copyText, openWhatsApp, resultFeedback, tapFeedback } from '../../lib/telegram'
import { parseApiDateTime } from '../../utils/date-time'
import { canCancel, cardActions, depositState, phoneDigits, settlement, suggestedDeposit } from './booking-card'
import { cardRead, readyToAct, secretsFresh } from './card-state'
import CheckDone from './CheckDone'
import { formatDay, formatDayShort, formatMoney, formatTime } from './format'
import DepositRow from './DepositRow'
import GuestSheet from './GuestSheet'
import { errorText } from './errors'
import { buildCheckInMessage } from './messages'
import { ActionButton, DoneView, Page } from './miniapp-ui'
import { stepAskKeys } from '../../lib/booking-status'
import UnsettledPayment from './UnsettledPayment'
import { usePaymentAttempt, type ReceiveAttempt } from './usePaymentAttempt'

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

export default function BookingCard({
  booking: opened,
  today,
  onClose,
  onPay,
  onExtend,
  onEdit,
  onHome,
}: {
  booking: Booking | null
  today: Date
  onClose: () => void
  /** "Record payment": the payment screen over the card. */
  onPay: (booking: Booking) => void
  /** "Extend": the extend screen over the card. */
  onExtend: (booking: Booking) => void
  /** "Edit": the edit screen over the card. */
  onEdit: (booking: Booking) => void
  /** "To home" on the screens after a step: the card closes and the home tab shows. */
  onHome: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const queryClient = useQueryClient()
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [editingGuest, setEditingGuest] = useState(false)
  const [view, setView] = useState<View>({ kind: 'card' })
  const [openedAt] = useState(() => Date.now())
  // A check still out when the card closes must not act on what it reads.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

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

  // What the guest ordered for the stay, whichever way it is paid: without it the card hides a service to prepare.
  const orders = useQuery({
    ...cardRead(['miniapp', 'booking-orders', opened?.id], () => listGuestOrders(opened!.id)),
    enabled: Boolean(opened),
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

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ['miniapp'] })
  }

  function fail(mutationError: unknown) {
    resultFeedback('error')
    setError(errorText(mutationError, t('miniapp.saveFailed'), t))
  }

  function done() {
    resultFeedback('success')
    setError('')
    refresh()
  }

  const attempt = usePaymentAttempt(opened?.id, {
    reread: () => fresh.refetch(),
    onDone: () => done(),
    onFail: fail,
    onNotice: setError,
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

  // Money moves one step at a time: until a payment lands and the list is reread,
  // or while an earlier attempt has no known outcome, "Balance" and every money
  // button would work from the old figures.
  const { unsettled, sending } = attempt
  const moneyBusy = settling || sending || unsettled !== null

  if (!booking) return null

  const next = NEXT_STEP[booking.status]
  const hourly = booking.rental_mode === 'hourly'
  const digits = phoneDigits(booking.guest_phone)
  // The lockbox code only with a booking read in the last seconds and the flat
  // read since the card opened: the CRM may cancel the stay while the card is open.
  // The clock is read on every render on purpose: an old read must hide the code.
  // eslint-disable-next-line react-hooks/purity -- the linter now sees the whole card, the payment machinery left it
  const secretsOk = secretsFresh(fresh, openedAt, Date.now()) && readyToAct(property, openedAt)
  const checkInText = buildCheckInMessage(booking, property.data, lang, t, secretsOk)
  const money = (value: number) => `${formatMoney(value, lang)} ₸`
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

  async function askStep(status: BookingStatus) {
    const question = `${t(stepAskKeys[status] ?? '')} ${t(status === 'confirmed' ? 'bookings.steps.canCancel' : 'bookings.steps.noUndo')}`
    if ((await confirmAction(question)) && alive.current) setStatus.mutate(status)
  }


  async function askReceive(payment: BookingPayment) {
    if (await confirmAction(t('miniapp.booking.receivedAsk', { amount: money(payment.amount) }))) {
      if (!alive.current) return
      attempt.send({ kind: 'receive', paymentId: payment.id, amount: payment.amount } satisfies ReceiveAttempt)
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

  const bill = promoBill(booking)
  const promo = bill ? promoBillWords(bill, t, money) : null
  const rows: { label: string; value: string; tone?: 'bad' | 'good'; mask?: boolean }[] = [
    { label: t('miniapp.newBooking.rowUnit'), value: [...new Set([booking.property_internal_name, booking.property_name].filter(Boolean))].join(' · ') || '—' },
    { label: t('miniapp.newBooking.rowWhen'), value: stay },
    { label: t('miniapp.newBooking.guests'), value: String(booking.adults_count + booking.children_count) },
    // Above the sum, as a discount reads: already taken off it.
    ...(promo ? [{ label: promo.label, value: promo.value }] : []),
    // Behind the same gate as the flat's lockbox code: a read of the last seconds.
    ...(secretsOk && fresh.data?.booking.door_code
      ? [{ label: t('miniapp.card.doorCode'), value: fresh.data.booking.door_code, mask: true }]
      : []),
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
      onClick: () => onPay(booking),
      disabled: false,
    },
    step: {
      label: next ? t(next.labelKey) : '',
      onClick: () => next && askStep(next.status),
      disabled: settling || setStatus.isPending,
    },
    extend: { label: t('miniapp.home.extend'), onClick: () => onExtend(booking), disabled: false },
    edit: { label: t('miniapp.edit.open'), onClick: () => onEdit(booking), disabled: false },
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
        {booking.guest_phone && <p className="tg-hint text-sm">{formatPhone(booking.guest_phone)}</p>}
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
              {...(row.mask ? MASK : {})}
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

      {orders.data && orders.data.length > 0 && (
        <section aria-labelledby="card-orders" className="tg-surface space-y-3 rounded-xl p-3">
          <h2 id="card-orders" className="text-sm font-semibold">{t('bookings.card.minibar')}</h2>
          {orders.data.map((order) => (
            <div key={order.id} className="text-xs">
              <p className="flex justify-between gap-2 text-sm">
                <span className="min-w-0 break-words">{order.items.map((item) => item.label).join(', ')}</span>
                <span className="shrink-0 tabular-nums">{money(order.total)}</span>
              </p>
              <p className="tg-hint">
                {t('miniapp.orders.number', { number: order.number })} ·{' '}
                {t(`miniapp.orders.status.${order.status}`, { context: order.kind === 'service' ? 'service' : undefined })}
              </p>
              {order.guest_note && <p className="italic">«{order.guest_note}»</p>}
            </div>
          ))}
        </section>
      )}
      {orders.isError && !orders.isFetching && (
        <div className="grid grid-cols-[1fr_auto] items-center gap-2">
          <p className="text-sm">{t('inventory.orders.loadFailed')}</p>
          <ActionButton onClick={() => orders.refetch()}>{t('miniapp.retry')}</ActionButton>
        </div>
      )}
      {ordersDue > 0 && (
        <p className="tg-hint text-xs">{t('miniapp.booking.ordersDue', { amount: money(ordersDue) })}</p>
      )}
      {(waiting.length > 0 || received.length > 0 || unsettled) && (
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

          <UnsettledPayment attempt={attempt} locked={settling} />
        </div>
      )}

      <DepositRow
        bookingId={booking.id}
        suggestedAmount={suggestedDeposit(booking.rental_mode, property.data?.pricing ?? undefined, booking.total_price)}
        onError={fail}
        locked={moneyBusy}
      />

      <pre className="tg-surface max-h-40 shrink-0 overflow-y-auto whitespace-pre-wrap rounded-xl p-3 font-sans text-xs">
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
    </Page>
  )
}
