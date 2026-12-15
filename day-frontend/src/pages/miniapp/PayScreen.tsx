/**
 * "Record payment" over the whole screen, as the mockup draws it: who pays and
 * what is owed, how much, how they paid, the deposit beside it, and the sum on
 * the main button. Then "Payment recorded" with what went in and what is left.
 *
 * The money goes through the card's safety: the attempt is kept on the phone
 * under one key before it is sent, so a lost answer is retried, never doubled.
 * The mockup records on the button alone; here a confirmation names the sum
 * first, as every money step in Day does.
 */

import { useRef, useState } from 'react'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { createDeposit, depositAction, getBooking, listDeposits } from '../../api/bookings'
import { useFirstNight } from '../../hooks/useFirstNight'
import { confirmAction, resultFeedback, tapFeedback } from '../../lib/telegram'
import type { Booking, PaymentMethod } from '../../types/booking'
import { depositState, settlement, type MoneyAttempt } from './booking-card'
import { cardRead, readyToAct } from './card-state'
import { errorText } from './errors'
import { formatMoney, formatMoneyExact, stayWhen } from './format'
import { DoneView, Page } from './miniapp-ui'
import { amountOptions, firstChoice, mainLabel, payPlan, type AmountChoice } from './pay'
import UnsettledPayment from './UnsettledPayment'
import { useClosingConfirmation } from './useClosingConfirmation'
import { newKey, usePaymentAttempt } from './usePaymentAttempt'

const METHODS: PaymentMethod[] = ['transfer', 'cash', 'card']

/** What the done screen lists: the stay's part, the deposit, how, and what is left. */
type Recorded = { amount: number; deposit: number; method: PaymentMethod | null; left: number }

export default function PayScreen({
  booking: opened,
  onBack,
  onOpenCard,
  onHome,
}: {
  booking: Booking
  onBack: () => void
  /** "Open booking" on the done screen. */
  onOpenCard: (booking: Booking) => void
  onHome: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const queryClient = useQueryClient()
  const [openedAt] = useState(() => Date.now())
  const [choice, setChoice] = useState<AmountChoice | null>(null)
  const [typed, setTyped] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('transfer')
  const [withDeposit, setWithDeposit] = useState(false)
  const [error, setError] = useState('')
  const [recorded, setRecorded] = useState<Recorded | null>(null)
  // What this screen sent, for its done screen. A ref: the payment's answer is
  // handled by callbacks from the render that sent it, before this one is seen.
  const sent = useRef<Omit<Recorded, 'method'> | null>(null)
  useClosingConfirmation(typed.trim() !== '' && !recorded)

  // The card's reads, the same cache entries: money moves only on figures read since this screen opened.
  const fresh = useQuery({
    ...cardRead(['miniapp', 'booking', opened.id], (signal) => getBooking(opened.id, signal)),
  })
  const deposits = useQuery({
    ...cardRead(['miniapp', 'deposits', opened.id], (signal) => listDeposits(opened.id, signal)),
  })
  const booking = fresh.data?.booking ?? opened
  const firstNight = useFirstNight(booking)

  const sums = settlement(booking.total_price, fresh.data?.payments ?? [])
  // Until the screen's own read lands, the list row's figures: no payments read is not "nothing paid".
  const paid = fresh.data ? sums.paid : (opened.paid_amount ?? 0)
  const debt = fresh.data ? sums.due : Math.max(0, opened.total_price - paid)
  const depositMissing = depositState(booking, deposits.data ?? []) === 'missing'
  // A deposit written down but not received yet is the one to receive.
  const pendingDeposit = (deposits.data ?? []).find((deposit) => deposit.status === 'pending')
  const depositAmount = pendingDeposit?.amount ?? booking.deposit_owed ?? 0

  const money = (value: number) => `${formatMoney(value, lang)} ₸`
  // What a confirmation names, to the tiyn: the sum that goes.
  const exact = (value: number) => `${formatMoneyExact(value, lang)} ₸`

  function fail(failure: unknown) {
    resultFeedback('error')
    setError(errorText(failure, t('miniapp.saveFailed'), t))
  }

  const attempt = usePaymentAttempt(opened.id, {
    reread: () => fresh.refetch(),
    onDone: (settled: MoneyAttempt) => {
      resultFeedback('success')
      setError('')
      if (settled.kind !== 'payment') return
      // A payment restored from an earlier visit has no deposit of this one beside it.
      const mine =
        sent.current?.amount === settled.amount
          ? sent.current
          : { amount: settled.amount, deposit: 0, left: Math.max(0, debt - settled.amount) }
      setTyped('')
      setRecorded({ ...mine, method: settled.method })
    },
    onFail: fail,
    onNotice: setError,
    onOther: () => setTyped(''),
  })

  // The deposit card's write key: the card's deposit row waits on this one too.
  const writeKey = ['miniapp', 'deposit-write', opened.id]
  const writingDeposit = useIsMutating({ mutationKey: writeKey }) > 0
  const takeDeposit = useMutation({
    mutationKey: writeKey,
    // Written down and received in one go. The server takes a new one only while
    // none is open, so a press after a lost answer gets 409, not a second deposit.
    mutationFn: async (amount: number) => {
      const target = pendingDeposit ?? (await createDeposit(opened.id, { amount, unless_open: true }))
      return depositAction(opened.id, target.id, { action: 'pay' })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['miniapp'] }),
  })

  const settling = !readyToAct(fresh, openedAt) || !readyToAct(deposits, openedAt)
  const busy = settling || writingDeposit || attempt.sending || attempt.checking || attempt.unsettled !== null

  const options = amountOptions({ debt, paid, total: booking.total_price, firstNight: firstNight.sum, depositMissing })
  const plan = payPlan({
    options,
    choice: choice ?? firstChoice(debt),
    typed,
    debt,
    depositMissing,
    depositAmount,
    withDeposit,
  })
  const kind = mainLabel(plan)

  async function record() {
    const { amount, deposit } = plan
    const methodName = t(`miniapp.methods.${method}`)
    const question =
      kind === 'both'
        ? t('miniapp.pay.askBoth', { amount: exact(amount), method: methodName, deposit: exact(deposit) })
        : kind === 'amount'
          ? t('miniapp.booking.payAsk', { amount: exact(amount), method: methodName })
          : t('miniapp.pay.askDeposit', { amount: exact(deposit) })
    if (!(await confirmAction(question))) return
    setError('')
    const left = Math.max(0, debt - amount)
    if (deposit > 0) {
      try {
        await takeDeposit.mutateAsync(deposit)
      } catch (failure) {
        return fail(failure)
      }
    }
    if (amount <= 0) {
      resultFeedback('success')
      return setRecorded({ amount: 0, deposit, method: null, left })
    }
    sent.current = { amount, deposit, left }
    await attempt.send({ kind: 'payment', amount, method, key: newKey() })
  }

  if (recorded) {
    const lines = [
      recorded.amount > 0 ? t('miniapp.pay.forStay', { amount: money(recorded.amount) }) : null,
      recorded.deposit > 0 ? t('miniapp.pay.depositLine', { amount: money(recorded.deposit) }) : null,
      recorded.method ? t(`miniapp.methods.${recorded.method}`) : null,
      recorded.left > 0 ? t('miniapp.pay.left', { amount: money(recorded.left) }) : t('miniapp.pay.noDebt'),
    ].filter(Boolean)
    return (
      <DoneView
        title={t(recorded.amount > 0 ? 'miniapp.pay.recorded' : 'miniapp.pay.depositRecorded')}
        text={lines.join('\n')}
        actions={[
          { label: t('miniapp.pay.openBooking'), onClick: () => onOpenCard(booking) },
          { label: t('miniapp.flow.toHome'), onClick: onHome, primary: true },
        ]}
        onBack={() => onOpenCard(booking)}
      />
    )
  }

  const chip = (label: string, active: boolean, onClick: () => void, unseen = false) => (
    <button
      key={label}
      type="button"
      aria-pressed={active}
      disabled={busy}
      onClick={() => {
        tapFeedback()
        onClick()
      }}
      className={`h-11 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold disabled:opacity-60 ${
        active ? 'tg-active border-transparent' : 'tg-surface tg-line'
      } ${unseen ? 'invisible' : ''}`}
    >
      {label}
    </button>
  )
  const optionLabel = (id: AmountChoice, value: number) =>
    ({
      rest: t('miniapp.pay.rest', { amount: money(value) }),
      first: t('miniapp.pay.first', { amount: money(value) }),
      half: t('miniapp.pay.half', { amount: money(value) }),
      deposit: t('miniapp.pay.depositOnly'),
      custom: t('miniapp.pay.custom'),
    })[id]
  const label = 'tg-hint mb-1.5 text-[13px] font-bold'

  return (
    <Page
      title={t('miniapp.home.pay')}
      onBack={onBack}
      main={{
        label:
          kind === 'both'
            ? t('miniapp.pay.recordBoth', { amount: money(plan.amount) })
            : kind === 'amount'
              ? t('miniapp.booking.recordAmount', { amount: money(plan.amount) })
              : kind === 'deposit'
                ? t('miniapp.pay.recordDeposit', { amount: money(plan.deposit) })
                : t('miniapp.pay.enterAmount'),
        onClick: () => void record(),
        disabled: busy || kind === 'none',
      }}
    >
      <div className="tg-surface shrink-0 rounded-[14px] px-3.5 py-3">
        <p className="text-[15px] font-bold">{booking.guest_name || '—'}</p>
        <p className="tg-hint text-[13px]">
          {[...new Set([booking.property_internal_name, booking.property_name]), stayWhen(booking, lang)].filter(Boolean).join(' · ')}
        </p>
        <p className="mt-1.5 text-sm">
          {t('miniapp.pay.paidOf', { paid: money(paid), total: money(booking.total_price) })} ·{' '}
          {debt > 0 ? (
            <b className="tg-bad-text">{t('miniapp.home.tagDebt', { amount: money(debt) })}</b>
          ) : (
            <b className="tg-good-text">{t('miniapp.pay.noDebtShort')}</b>
          )}
        </p>
      </div>

      <UnsettledPayment attempt={attempt} locked={settling} />

      {error && (
        <p role="alert" className="tg-bad rounded-xl px-3.5 py-3 text-sm">
          {error}
        </p>
      )}
      {(fresh.isError || deposits.isError) && (
        <p role="alert" className="tg-surface rounded-xl px-3.5 py-3 text-sm">
          {t('miniapp.booking.stale')}
        </p>
      )}

      {options.length > 0 && (
        <div>
          <p className={label}>{t('miniapp.pay.howMuch')}</p>
          <div className="flex flex-wrap gap-1.5">
            {options.map((option) =>
              chip(
                optionLabel(option.id, option.value),
                plan.choice === option.id,
                () => setChoice(option.id),
                option.id === 'first' && firstNight.waiting,
              ),
            )}
          </div>
        </div>
      )}

      {plan.choice === 'custom' && (
        <label className="flex flex-col gap-1.5">
          <span className="tg-hint text-[13px] font-bold">{t('miniapp.pay.sum')}</span>
          <input
            value={typed}
            disabled={busy}
            inputMode="decimal"
            placeholder="0"
            onChange={(event) => setTyped(event.target.value)}
            className="tg-surface tg-line h-12 w-full rounded-xl border px-3.5 text-[17px] disabled:opacity-60"
          />
        </label>
      )}

      {/* Always there, as in the mockup; a deposit alone is recorded without it. */}
      {options.length > 0 && (
        <div>
          <p className={label}>{t('miniapp.pay.how')}</p>
          <div className="flex flex-wrap gap-1.5">
            {METHODS.map((value) => chip(t(`miniapp.methods.${value}`), method === value, () => setMethod(value)))}
          </div>
        </div>
      )}

      {plan.depositBox && (
        <button
          type="button"
          role="checkbox"
          aria-checked={withDeposit}
          disabled={busy}
          onClick={() => {
            tapFeedback()
            setWithDeposit((on) => !on)
          }}
          className="tg-surface flex shrink-0 items-center gap-3 rounded-[14px] px-3.5 py-3 text-left disabled:opacity-60"
        >
          <span
            aria-hidden="true"
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] border-2 ${
              withDeposit ? 'tg-active border-transparent' : 'tg-line'
            }`}
          >
            {withDeposit && (
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12l5 5 9-10" />
              </svg>
            )}
          </span>
          <span className="text-[15px]">{t('miniapp.pay.withDeposit', { amount: money(depositAmount) })}</span>
        </button>
      )}
    </Page>
  )
}
