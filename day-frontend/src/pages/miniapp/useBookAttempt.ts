/**
 * One press of "Book" and everything that keeps it from booking a guest twice:
 * the colleagues' blacklist is asked first, the attempt is kept on the phone
 * under one Idempotency-Key before it is sent, a lost answer is retried with the
 * same body and key or settled on the server, and until then no other booking
 * starts, whichever flat. The new booking's steps share it.
 */

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { createBooking, voidBookingKey } from '../../api/bookings'
import { SessionChangedError } from '../../api/client'
import { checkBlacklist } from '../../api/miniapp'
import { stayRuleBreaches, type RulesRefusal } from '../../lib/booking-errors'
import { promoRefused, type PromoRefused } from '../../lib/promo-booking'
import { confirmAction, resultFeedback } from '../../lib/telegram'
import type { Booking, BookingCreateInput } from '../../types/booking'
import {
  companyFromToken,
  latestBookingCall,
  loadBookingAttempt,
  phoneStorage,
  sameBooking,
  saveBookingAttempt,
  startBooking,
  storedBookingAttempt,
  withBookingLock,
  type BookingAttempt,
} from './book-attempt'
import { afterFailure, nextCall } from './booking-card'
import { errorText } from './errors'

export function useBookAttempt(onBooked: (booking: Booking) => void) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [error, setError] = useState('')
  // A booking the flat's stay rules refused; "book anyway" books the same one with override_rules.
  const [refusal, setRefusal] = useState<RulesRefusal<BookingCreateInput> | null>(null)
  // A booking refused for its promo code: said at the code's field while the form still books it.
  const [promoRefusal, setPromoRefusal] = useState<{ payload: BookingCreateInput; refused: PromoRefused } | null>(null)
  // A booking sent but not answered, kept on the phone: leaving the screen must
  // not let the guest be booked into a second flat. A retry sends the same body
  // under the same key; until then no other booking starts, whichever flat.
  const [company] = useState(() => companyFromToken(phoneStorage()?.getItem('access_token') ?? null) ?? 'unknown')
  const [pending, setPendingState] = useState<BookingAttempt | null>(() => loadBookingAttempt(phoneStorage(), company))
  function setPending(next: BookingAttempt | null): boolean {
    const kept = saveBookingAttempt(phoneStorage(), company, next)
    setPendingState(next)
    return kept
  }
  // The company every write is pinned to: the client refuses to send it under
  // another company's token (SessionChangedError). A chat relinked meanwhile signs
  // in to another one: asking the server then would answer for that company, and
  // "not made there" would drop a booking that may exist here.
  const pinned = company === 'unknown' ? undefined : company
  function sameSession(): boolean {
    return companyFromToken(phoneStorage()?.getItem('access_token') ?? null) === company
  }
  function inThisCompany<T>(read: () => Promise<T>): () => Promise<T> {
    return () => (sameSession() ? read() : Promise.reject(new Error('The session is another company now')))
  }
  // Whether an answer is about the attempt on the phone now. A late answer to an
  // earlier one (the screen was left and opened again meanwhile) must not settle a newer one.
  function isCurrent(sent: BookingAttempt): boolean {
    return loadBookingAttempt(phoneStorage(), company)?.key === sent.key
  }
  // An attempt whose answer was lost, being settled on the server.
  const [verifying, setVerifying] = useState(false)
  // From the press until the request is out (the blacklist check takes a moment).
  const [checking, setChecking] = useState(false)
  const pressed = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const book = useMutation({
    mutationFn: (sent: BookingAttempt) => createBooking(sent.body, sent.key, pinned),
    // Every read and write of the attempt below runs under the windows' shared lock.
    onSuccess: (created, sent) => {
      queryClient.invalidateQueries({ queryKey: ['miniapp'] })
      void withBookingLock(company, () => {
        if (!isCurrent(sent)) return
        setPending(null)
        resultFeedback('success')
        onBooked(created)
      })
    },
    onError: (mutationError, sent) => {
      // Not sent at all: the session is another company's. The attempt stays as it was.
      if (mutationError instanceof SessionChangedError) return setError(t('miniapp.book.otherCompany'))
      void withBookingLock(company, () => {
        // Only the latest send of the attempt on the phone: an earlier send's late
        // refusal says nothing about a retry whose answer was lost.
        const stored = storedBookingAttempt(phoneStorage(), company)
        if (!latestBookingCall(stored, sent)) return
        resultFeedback('error')
        // A refusal of the first call means nothing was made; otherwise only the same request may follow.
        const left = afterFailure(stored, mutationError)
        setPending(left)
        if (!left) {
          const broken = stayRuleBreaches(mutationError)
          setRefusal(broken ? { payload: sent.body, breaches: broken } : null)
          const code = promoRefused(mutationError)
          setPromoRefusal(code ? { payload: sent.body, refused: code } : null)
          setError(broken || code ? '' : errorText(mutationError, t('miniapp.book.failed'), t))
          return
        }
        // The booking may exist already: the lists must show it before anyone books this guest again.
        queryClient.invalidateQueries({ queryKey: ['miniapp'] })
        setError(t('miniapp.book.maybeMade'))
      })
    },
  })

  async function askBook(body: BookingCreateInput, unit: string, digits: string, overrideRules = false) {
    // A second tap before the first one's check returns must not book twice.
    if (pressed.current || pending) return
    if (!sameSession()) return setError(t('miniapp.book.otherCompany'))
    pressed.current = true
    setChecking(true)
    setError('')
    setRefusal(null)
    setPromoRefusal(null)
    // A new key: the refused one made nothing.
    const attempt: BookingAttempt = {
      unit,
      key: crypto.randomUUID(),
      call: 1,
      body: { ...body, override_rules: overrideRules || undefined },
    }
    try {
      const outcome = await startBooking(attempt, {
        digits,
        check: (number) =>
          queryClient.fetchQuery({
            queryKey: ['miniapp', 'blacklist', company, number],
            queryFn: inThisCompany(() => checkBlacklist(number)),
            staleTime: 60_000,
          }),
        confirmWarned: () => confirmAction(t('miniapp.book.warnedAsk')),
        isOpen: () => alive.current,
        // Kept only if no other window kept one meanwhile, as one step under the lock.
        claim: (kept) =>
          withBookingLock(company, () => {
            if (!alive.current) return 'closed' as const
            if (loadBookingAttempt(phoneStorage(), company)) return 'busy' as const
            if (!saveBookingAttempt(phoneStorage(), company, kept)) return 'notKept' as const
            setPendingState(kept)
            return 'kept' as const
          }),
        send: (kept) => book.mutate(kept),
      })
      if (outcome === 'busy') {
        // Another window booked meanwhile: its attempt is settled first.
        setPendingState(loadBookingAttempt(phoneStorage(), company))
        resultFeedback('error')
        return
      }
      if (outcome === 'checkFailed' || outcome === 'notKept') {
        resultFeedback('error')
        setError(t(outcome === 'checkFailed' ? 'miniapp.book.checkFailed' : 'miniapp.book.notKept'))
      }
    } finally {
      pressed.current = false
      if (alive.current) setChecking(false)
    }
  }

  // A retry is the same body under the same key, numbered and kept before it goes out.
  async function retry(stale: BookingAttempt) {
    if (!sameSession()) return setError(t('miniapp.book.otherCompany'))
    const call = await withBookingLock(company, () => {
      const stored = storedBookingAttempt(phoneStorage(), company)
      // Another window settled it or started another: show what is on the phone now.
      if (stored?.key !== stale.key) {
        setPendingState(loadBookingAttempt(phoneStorage(), company))
        return null
      }
      const next = nextCall({ ...stored, uncertain: stored.uncertain || stale.uncertain })
      return setPending(next) ? next : 'notKept'
    })
    if (call === 'notKept') {
      resultFeedback('error')
      setError(t('miniapp.book.notKept'))
      return
    }
    if (call) book.mutate(call)
  }

  // Settles an attempt whose answer was lost, on the server: the key is voided
  // under its lock, so either it made the booking, or it never will, even if
  // the first send is still on its way. No list search, no guess.
  async function checkAttempt(stale: BookingAttempt) {
    if (!sameSession()) return setError(t('miniapp.book.otherCompany'))
    setVerifying(true)
    try {
      const outcome = await voidBookingKey(stale.key, pinned)
      // Settled: gone from the phone, unless another screen or window already cleared it.
      await withBookingLock(company, () => {
        if (isCurrent(stale)) setPending(null)
        else setPendingState(loadBookingAttempt(phoneStorage(), company))
      })
      queryClient.invalidateQueries({ queryKey: ['miniapp'] })
      if (outcome.booking) {
        setError('')
        resultFeedback('success')
        onBooked(outcome.booking)
        return
      }
      setError(t('miniapp.book.notMade', { unit: stale.unit, guest: stale.body.guest_name }))
    } catch (checkError) {
      resultFeedback('error')
      if (checkError instanceof SessionChangedError) return setError(t('miniapp.book.otherCompany'))
      setError(errorText(checkError, t('miniapp.loadFailed'), t))
    } finally {
      if (alive.current) setVerifying(false)
    }
  }

  return {
    company,
    inThisCompany,
    pending,
    // Nothing in the form changes from the press until an answer settles it.
    locked: checking || book.isPending || pending !== null,
    sending: book.isPending,
    verifying,
    error,
    /** The stay rules the form breaks, only while it still books what was refused. */
    breachesFor: (body: BookingCreateInput) => (refusal && sameBooking(refusal.payload, body) ? refusal.breaches : null),
    /** Why the server refused the code, only while the form still books what was refused. */
    promoRefusedFor: (body: BookingCreateInput) =>
      promoRefusal && sameBooking(promoRefusal.payload, body) ? promoRefusal.refused : null,
    askBook,
    retry,
    checkAttempt,
  }
}
