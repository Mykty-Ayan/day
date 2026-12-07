/**
 * A payment or a "received" on one booking, and everything that keeps it from
 * being recorded twice: the attempt is kept on the phone under one key before it
 * is sent, each send numbered, under a lock the app's windows share; a lost
 * answer is retried with the same key or settled on the server. Until then no
 * other payment starts on the booking. The card and the payment screen share it.
 */

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { addPayment, confirmPayment, voidPaymentKey } from '../../api/bookings'
import { resultFeedback } from '../../lib/telegram'
import type { BookingDetail } from '../../types/booking'
import {
  afterFailure,
  latestCall,
  loadAttempt,
  nextCall,
  receiveOutcome,
  sameAttempt,
  saveAttempt,
  storedAttempt,
  withMoneyLock,
  type MoneyAttempt,
} from './booking-card'
import { formatMoney } from './format'

export type PaymentAttempt = Extract<MoneyAttempt, { kind: 'payment' }>
export type ReceiveAttempt = Extract<MoneyAttempt, { kind: 'receive' }>

/** localStorage when the browser allows it; the attempt then outlives the screen. */
function attemptStorage(): Storage | undefined {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

export function newKey(): string {
  return crypto.randomUUID()
}

type Reread = () => Promise<{ isSuccess: boolean; dataUpdatedAt: number; data?: BookingDetail; error: unknown }>

export function usePaymentAttempt(
  bookingId: string | undefined,
  {
    reread,
    onDone,
    onFail,
    onNotice,
    onOther,
  }: {
    /** The screen's own read of the booking: settles a "received" whose answer was lost. */
    reread: Reread
    /** The money landed: recorded, or received. */
    onDone: (attempt: MoneyAttempt) => void
    onFail: (error: unknown) => void
    /** What a check found, for the screen to say. */
    onNotice: (text: string) => void
    /** Another window settled it or started its own: nothing moves on old figures. */
    onOther?: () => void
  },
) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const money = (value: number) => `${formatMoney(value, i18n.language)} ₸`
  // A check still out when the screen closes must not act on what it reads.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  // A payment whose answer never came: it may be recorded already. Until it is
  // settled by a retry with the same key, no other payment is started.
  // Restored when the screen opens: it may have been closed while the call was out.
  const [unsettled, setUnsettledState] = useState<MoneyAttempt | null>(() =>
    bookingId ? loadAttempt(attemptStorage(), bookingId) : null,
  )
  function setUnsettled(attempt: MoneyAttempt | null): boolean {
    const kept = bookingId ? saveAttempt(attemptStorage(), bookingId, attempt) : false
    setUnsettledState(attempt)
    return kept
  }
  const [checking, setChecking] = useState(false)

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ['miniapp'] })
  }

  // Whether an answer is about the attempt on the phone now. A late answer to an
  // earlier one (the screen was closed and reopened meanwhile) must not settle a newer one.
  function isCurrent(attempt: MoneyAttempt): boolean {
    return bookingId ? sameAttempt(loadAttempt(attemptStorage(), bookingId), attempt) : false
  }

  // Whether a failed send may change the attempt: only the latest send of the one
  // on the phone. An earlier send's late refusal says nothing about a lost retry.
  function failedLatest(attempt: MoneyAttempt): MoneyAttempt | null {
    const stored = bookingId ? storedAttempt(attemptStorage(), bookingId) : null
    return latestCall(stored, attempt) ? stored : null
  }

  // Every read and write of the money attempt runs under a lock the app's windows
  // share: two windows must not each start a payment, or overwrite the other's.
  function underLock<T>(run: () => T): Promise<T> {
    return withMoneyLock(bookingId ?? '', run)
  }

  // The attempt is settled: gone from the phone unless another one took its place.
  function settled(attempt: MoneyAttempt): Promise<void> {
    return underLock(() => {
      if (isCurrent(attempt)) setUnsettled(null)
      else setUnsettledState(bookingId ? loadAttempt(attemptStorage(), bookingId) : null)
    })
  }

  const pay = useMutation({
    mutationFn: (attempt: PaymentAttempt) =>
      addPayment(bookingId!, { amount: attempt.amount, type: 'payment', method: attempt.method }, attempt.key),
    onSuccess: (_, attempt) =>
      void underLock(() => {
        if (!isCurrent(attempt)) return refresh()
        setUnsettled(null)
        refresh()
        onDone(attempt)
      }),
    onError: (mutationError, attempt) =>
      void underLock(() => {
        const stored = failedLatest(attempt)
        if (!stored) return
        // Kept (it was saved before sending) unless the server clearly refused it.
        setUnsettled(afterFailure(stored, mutationError))
        onFail(mutationError)
      }),
  })

  const receive = useMutation({
    // Confirming twice is harmless on the server, so a retry is always safe.
    mutationFn: (attempt: ReceiveAttempt) => confirmPayment(bookingId!, attempt.paymentId),
    onSuccess: (_, attempt) =>
      void underLock(() => {
        if (!isCurrent(attempt)) return refresh()
        setUnsettled(null)
        refresh()
        onDone(attempt)
      }),
    onError: (mutationError, attempt) =>
      void underLock(() => {
        const stored = failedLatest(attempt)
        if (!stored) return
        setUnsettled(afterFailure(stored, mutationError))
        onFail(mutationError)
      }),
  })

  // Each send is numbered and kept before it goes out, under the lock: closing
  // the screen mid-request must not lose the key, a late failure of an earlier
  // send must not undo a later one, and another window's attempt is never
  // overwritten — a first send finds none, a retry finds its own.
  async function send(attempt: MoneyAttempt) {
    const call = await underLock(() => {
      const stored = bookingId ? storedAttempt(attemptStorage(), bookingId) : null
      if (attempt.call ? !sameAttempt(stored, attempt) : stored !== null) {
        // Settled or started in another window: show what is on the phone now.
        setUnsettledState(bookingId ? loadAttempt(attemptStorage(), bookingId) : null)
        return 'other' as const
      }
      const next = nextCall(stored ? { ...stored, uncertain: stored.uncertain || attempt.uncertain } : attempt)
      if (setUnsettled(next)) return next
      // A first send that cannot be kept is not sent at all.
      if (!attempt.call) setUnsettledState(null)
      return 'notKept' as const
    })
    if (call === 'other') {
      // The other window's money may have landed: the booking is read again.
      onOther?.()
      refresh()
      return resultFeedback('error')
    }
    if (call === 'notKept') {
      resultFeedback('error')
      onNotice(t('miniapp.booking.notKept'))
      return
    }
    if (call.kind === 'payment') pay.mutate(call)
    else receive.mutate(call)
  }

  // Settles an attempt whose answer was lost, on the server. For a payment the
  // key is voided under its lock: either it recorded the payment, or it never
  // will, even if the first send is still on its way. "Received" has no key:
  // a fresh read settles it only once the payment shows completed.
  async function checkAttempt(attempt: MoneyAttempt) {
    setChecking(true)
    try {
      if (attempt.kind === 'payment') {
        const outcome = await voidPaymentKey(bookingId!, attempt.key)
        await settled(attempt)
        refresh()
        // Recorded: the amount still typed must not be paid again.
        if (!outcome.voided) return onDone(attempt)
        // Never recorded: the amount stays to be entered again.
        onNotice(t('miniapp.booking.notRecorded', { amount: money(attempt.amount) }))
        return
      }
      // The screen's own read: cancelled if the screen closes, never a stale answer
      // written into the cache as fresh.
      const startedAt = Date.now()
      const read = await reread()
      if (!alive.current) return
      if (!read.isSuccess || !read.data || read.dataUpdatedAt < startedAt) return onFail(read.error)
      const outcome = receiveOutcome(read.data.payments.find((item) => item.id === attempt.paymentId))
      // Still pending: the lost confirm may land yet, so only a retry may follow.
      if (outcome === 'waiting') return onNotice(t('miniapp.booking.notReceived', { amount: money(attempt.amount) }))
      await settled(attempt)
      if (outcome === 'received') {
        refresh()
        return onDone(attempt)
      }
      onNotice(t('miniapp.booking.receiveGone', { amount: money(attempt.amount) }))
    } catch (checkError) {
      onFail(checkError)
    } finally {
      setChecking(false)
    }
  }

  return { unsettled, sending: pay.isPending || receive.isPending, checking, send, checkAttempt }
}
