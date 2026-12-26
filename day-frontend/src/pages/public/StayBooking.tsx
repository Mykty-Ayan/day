import { useEffect, useRef, useState, type ReactNode } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useTranslation } from 'react-i18next'
import { parseISO } from 'date-fns'
import { ArrowRight, MessageCircle, Minus, Plus, Send, X } from 'lucide-react'
import type { TFunction } from 'i18next'
import { bookingToken, getMe, guestToken, type GuestMe } from '../../api/guest-app'
import { bookStay, getStayQuote, getStayServices, type PromoRefusal, type PublicOfferBooking, type PublicStay } from '../../api/public'
import { askedServices, chosenOffers, offersTotal, serviceRefusal } from '../../lib/guest-services'
import { inGuestApp } from '../../lib/guest-app'
import { REWARD_CAP, REWARD_PERCENT, REWARDS_PER_BOOKING } from '../../lib/referral'
import { formatPhone, fullPhone, phoneE164, typedPhone } from '../../lib/phone'
import { PROMO_MAX, aroundPrice, dateRange, money, retryNetwork } from '../../lib/public-stay'
import { isInsideTelegram } from '../../lib/telegram'
import { Sheet } from './Sheet'
import { RulesDetails } from './HouseRules'
import type { Held } from './held-stay'
import { BookServices } from './BookServices'
import { GuestLink } from './GuestLink'
import { useBotLink, useRanOut } from './guest-app-hooks'

/** wa.me with the flat and, once picked, the dates: the owner sees what is asked. */
function askLink(stay: PublicStay, text: string): string | null {
  const phone = stay.company?.whatsapp
  return phone ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : null
}

/** The price with a host's promo code from the address, as the server counted it. */
export interface PromoPrice {
  code: string
  total: number
  /** The same stay without the code. */
  before: number
  /** A guest's personal code: for a first booking in Day only. */
  friend?: boolean
}

/** The bar at the foot of a flat's page: what the stay costs and the one next step. */
export function BookBar({
  stay,
  locale,
  quote,
  promo = null,
  dates,
  night,
  canPickDates,
  onPickDates,
  onBook,
  inline = false,
}: {
  stay: PublicStay
  locale: string
  quote: { total: number; count: number } | null
  /** With a code from the address that the stay takes: its price, the price without it struck through. */
  promo?: PromoPrice | null
  dates: string | null
  /** Before any dates: the cheapest free night, «from» when others cost more. */
  night: { price: number; from: boolean } | null
  /** False when the page has no nights to pick: the button would lead nowhere. */
  canPickDates: boolean
  onPickDates: () => void
  /** Null when the flat cannot be booked from its page (no company site): the bar tells the price only. */
  onBook: (() => void) | null
  /** In the page's side column (a laptop), under the calendar, instead of floating over the page. */
  inline?: boolean
}) {
  const { t } = useTranslation()
  const ask = askLink(stay, t('guestStay.askText', { flat: stay.name, code: stay.code, dates: dates ? ` — ${dates}` : '' }))
  const [before, after] = night?.from ? aroundPrice(t('guestCompany.nightFrom', { price: '|' })) : ['', t('guest.perNight')]
  // A flat let only by the hour has no nights to pick here: the guest writes instead.
  const byNight = stay.prices.night != null
  return (
    // A floating bar, as the approved mockup: the price on the start, the step on a dark pill with the accent arrow.
    <div className={inline ? 'm-2' : 'fixed inset-x-0 bottom-0 z-sticky px-3 pb-[max(8px,env(safe-area-inset-bottom))] pt-2'}>
      {/* Wraps the buttons onto a second line when the total and the buttons do not fit one: neither is cut. */}
      <div className={`mx-auto flex flex-wrap items-center justify-between gap-3 rounded-[28px] py-2 pe-2 ps-4 ${inline ? 'bg-white' : 'max-w-[460px] bg-white/90 shadow-[0_10px_30px_rgba(17,17,20,0.12)] backdrop-blur-xl'}`}>
        {/* As narrow as the total: the dates below it wrap between the days and the nights instead of widening the block. */}
        <div className="flex-1">
          {quote ? (
            <>
              <span key={promo ? promo.total : quote.total} data-testid="bar-total" className="guest-soft block whitespace-nowrap text-lg font-bold leading-tight">{money(promo ? promo.total : quote.total, locale)}</span>
              {promo && (
                // Wraps rather than cuts: the code's name is what the guest checks, and the bar by the calendar is narrow.
                <span data-testid="bar-promo" className="block w-0 min-w-full break-words text-sm leading-snug text-[#6B6B74]">
                  <s>
                    <span className="sr-only">{t('guestBook.promoWithout')} </span>
                    {money(promo.before, locale)}
                  </s>{' '}
                  · <span dir="auto">{t(promo.friend ? 'guestBook.friendBar' : 'guestBook.promoBar', { code: promo.code })}</span>
                </span>
              )}
              <span className="block w-0 min-w-full text-sm leading-snug text-[#6B6B74]">
                <span className="inline-block max-w-full">{dates}</span> · <span className="inline-block max-w-full">{t('guest.nights', { count: quote.count })}</span>
              </span>
            </>
          ) : night ? (
            // The sum on a line of its own, the words around it small: «от 20 000 ₸», under it «за ночь».
            <>
              <span className="block whitespace-nowrap text-lg font-bold leading-tight max-[379px]:text-base">
                {before && <span className="text-sm font-normal text-[#6B6B74]">{before} </span>}
                {money(night.price, locale)}
              </span>
              <span className="block text-sm text-[#6B6B74]">{after}</span>
            </>
          ) : null}
        </div>
        <div className="ms-auto flex shrink-0 items-center gap-2">
          {ask && (
            <a
              href={ask}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('guestStay.ask')}
              title={t('guestStay.ask')}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F3F3F6] text-[#111114]"
            >
              <MessageCircle className="h-5 w-5" aria-hidden />
            </a>
          )}
          {byNight && (quote ? onBook : canPickDates) && (
            <button
              type="button"
              onClick={quote ? onBook! : onPickDates}
              className={`flex h-14 items-center gap-3 whitespace-nowrap rounded-full bg-[var(--accent)] px-4 text-base font-semibold text-[var(--on-accent)] ${quote ? 'min-[440px]:pe-2 min-[440px]:ps-6' : 'min-[380px]:pe-2 min-[380px]:ps-6'}`}
            >
              {quote ? t('guestBook.book') : t('guestStay.pickDates')}
              {/* The arrow is decoration: a narrow phone keeps its room for the total. */}
              <span className={`hidden h-10 w-10 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--on-accent)_20%,transparent)] ${quote ? 'min-[440px]:flex' : 'min-[380px]:flex'}`}>
                <ArrowRight className="h-5 w-5 rtl:rotate-180" aria-hidden />
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

const REFUSALS: Record<PromoRefusal, string> = {
  unknown: 'guestBook.promoUnknown',
  expired: 'guestBook.promoExpired',
  unavailable: 'guestBook.promoUnavailable',
  min_nights: 'guestBook.promoMinNights',
  dates: 'guestBook.promoDates',
  long_stay: 'guestBook.promoLongStay',
}

/** Why a booking may not spend the guest's discount for friends (422 "rewards_refused"), as the guest reads it. */
const REWARDS_REFUSALS: Record<string, string> = {
  sign_in: 'guestBook.rewardsSignIn',
  other_number: 'guestBook.rewardsOtherNumber',
  not_accepted: 'guestBook.rewardsNotAccepted',
  none_left: 'guestBook.rewardsNoneLeft',
  with_promo: 'guestBook.rewardsWithPromo',
}

/** Why the code is not in the price, as the guest reads it. */
function refusalText(t: TFunction, reason: PromoRefusal, minNights: number | null | undefined): string {
  if (reason === 'min_nights') return t('guestBook.promoMinNights', { nights: t('guest.nights', { count: minNights ?? 1 }) })
  return t(REFUSALS[reason] ?? 'guestBook.promoUnavailable')
}

/** One code typed two ways: the server reads a code in any letter case. */
const sameCode = (typed: string, code: string | null) => code != null && typed.trim().toLocaleUpperCase() === code.toLocaleUpperCase()

// What the guest typed, for this tab only: the window closed by a slip, or a page the phone reloaded after a
// look into Kaspi, does not ask for it again.
const DRAFT = 'guest-book-draft'
interface Draft {
  name: string
  phone: string
  /** The flat the guests and the services were picked for: another one has its own. */
  flat?: string
  guests?: number
  services?: string[]
}
function readDraft(flat: string): Draft {
  try {
    const kept = JSON.parse(sessionStorage.getItem(DRAFT) ?? 'null') as Draft | null
    if (kept) return kept.flat === flat ? kept : { name: kept.name, phone: kept.phone }
  } catch {
    // Nothing kept, or not readable: an empty form.
  }
  return { name: '', phone: '' }
}

/** The guest's name, Kaspi number and party for the picked nights; the dates are then held. */
export function BookSheet({
  stay,
  locale,
  checkIn,
  checkOut,
  total,
  guests: searched = null,
  promo: carried = null,
  fromCatalog = false,
  onChangeDates,
  onClose,
  onBooked,
}: {
  stay: PublicStay
  locale: string
  checkIn: string
  checkOut: string
  total: number
  /** The guests the company's search asked for. */
  guests?: number | null
  /** A host's promo code from the address: asked for by itself, no field needed. */
  promo?: string | null
  /** Came from Day's catalogue: the booking is marked so. */
  fromCatalog?: boolean
  /** Opens the dates over the sheet: what the guest typed stays. */
  onChangeDates: () => void
  onClose: () => void
  /** The hold, and what the services ordered with it cost. */
  onBooked: (booking: PublicOfferBooking, services: number) => void
}) {
  const { t } = useTranslation()
  const most = stay.max_guests ?? 50
  const queryClient = useQueryClient()
  // In the guests' app the form starts with the account's name and number; both can be changed.
  const inApp = inGuestApp()
  const me = useQuery({ queryKey: ['guest-me'], queryFn: getMe, enabled: inApp, retry: retryNetwork })
  // The cabinet has read the account already, as a rule: the form then starts with it, and the first price is the right one.
  const known = inApp ? queryClient.getQueryData<GuestMe>(['guest-me']) : undefined
  const [draft] = useState(() => readDraft(stay.code))
  const [name, setName] = useState(draft.name || (known?.name ?? ''))
  const [phone, setPhone] = useState(draft.phone || (known ? formatPhone(known.phone) : ''))
  const filled = useRef(known != null)
  useEffect(() => {
    if (!me.data || filled.current) return
    filled.current = true
    // What the guest typed before the account came stays.
    setName((typed) => typed || me.data.name)
    setPhone((typed) => typed || formatPhone(me.data.phone))
  }, [me.data])
  const [guests, setGuests] = useState(Math.min(draft.guests ?? searched ?? 2, most))
  // The promo code the price is asked with, the field's text, and whether the field is open.
  const [applied, setApplied] = useState<string | null>(carried)
  const [typed, setTyped] = useState(carried ?? '')
  const [promoOpen, setPromoOpen] = useState(false)
  // The booking refused the code (used up meanwhile): taken off, and the price without it is said.
  const [bookRefusal, setBookRefusal] = useState<{ reason: PromoRefusal; minNights?: number | null } | null>(null)
  // The booking refused a friend's code: the number has booked in Day before. The code stays on
  // until the guest takes it off; the rule is said, never a fact about the number.
  const [friendRefused, setFriendRefused] = useState(false)
  // The guest's discount for friends (only in the app): on from the start unless a host's code came with the
  // address; the guest's own tap decides after that. A code and the discount never go together.
  const [rewardPick, setRewardPick] = useState<boolean | null>(null)
  // A sentence under the controls: why one was turned off (not an alert), or why the booking was refused (an alert).
  const [rewardNote, setRewardNote] = useState<{ key: string; alert: boolean } | null>(null)
  // The discount is the account's: another number typed into the form leaves it off (the booking refuses it too).
  const ownNumber = me.data != null && phoneE164(phone) === me.data.phone
  const rewardsAsked = inApp && (rewardPick ?? carried == null) && ownNumber && applied == null
  // The booking's own price for these guests: extra guests and discounts, as it will be made.
  const exact = useQuery({
    queryKey: ['stay-quote', stay.code, checkIn, checkOut, guests, applied, inApp ? rewardsAsked : null],
    queryFn: () => getStayQuote(stay.code, checkIn, checkOut, guests, applied, inApp ? { token: guestToken(), rewards: rewardsAsked } : null),
    // In the app the price waits for the account: its token tells the quote what discounts the guest has.
    enabled: !inApp || !me.isPending,
    placeholderData: keepPreviousData,
    retry: 1,
  })
  const priced = exact.data && !exact.isPlaceholderData ? exact.data : null
  const available = inApp ? (exact.data?.rewards_available ?? 0) : 0
  const rewardTaken = priced?.promo_kind === 'reward' && (priced.promo_discount ?? 0) > 0
  const rewardsUsed = priced?.rewards_used ?? 0
  // The long-stay discount is bigger: the guest's own is kept for another booking, and the switch gives way to this.
  const rewardsKept = rewardsAsked && priced != null && rewardsUsed === 0 && priced.promo_refusal === 'long_stay'
  // The percent in the title is what the price takes; while it is off, what it took last (or all the guest has).
  const [lastUsed, setLastUsed] = useState(0)
  useEffect(() => {
    if (rewardsUsed > 0) setLastUsed(rewardsUsed)
  }, [rewardsUsed])
  const rewardPercent = REWARD_PERCENT * (rewardsUsed || lastUsed || Math.min(available, REWARDS_PER_BOOKING))
  // The company's services for these nights. Loading, failed or none: the sheet books the nights alone.
  const services = useQuery({
    queryKey: ['stay-services', stay.code, checkIn, checkOut],
    queryFn: () => getStayServices(stay.code, checkIn, checkOut),
    retry: 1,
  })
  const [chosen, setChosen] = useState<string[]>(draft.services ?? [])
  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT, JSON.stringify({ name, phone, flat: stay.code, guests, services: chosen } satisfies Draft))
    } catch {
      // A browser that keeps nothing: the form works as it did.
    }
  }, [name, phone, stay.code, guests, chosen])
  // Refused on booking: off the list even before the services are asked again.
  const [gone, setGone] = useState<string[]>([])
  const [serviceGone, setServiceGone] = useState<string | null>(null)
  const offered = (services.data ?? []).filter((s) => s.available && !gone.includes(s.id))
  const picked = chosenOffers(offered, chosen)
  // The code in the price; only it goes with the booking, so the guest books at the price on screen.
  const promoWon = priced?.promo_code ?? null
  const friend = promoWon != null && priced?.promo_kind === 'friend'
  // Why the code asked for is not in the price, while the field still says that code.
  const refusal = applied && priced?.promo_refusal && sameCode(typed, applied) ? priced.promo_refusal : null
  const promoMistake = refusal != null && refusal !== 'long_stay'
  // While the price with a code is asked, the step waits: the guest never books at a price not shown.
  const waiting = (applied != null || rewardsAsked) && !priced && exact.isFetching
  // The price with the code did not come: the guest is told, and nothing is booked without the code in silence.
  const promoFailed = applied != null && exact.isError && !exact.isFetching
  // Typed and not asked yet: the first tap on «Book» asks the price with it instead of booking.
  const unapplied = typed.trim() !== '' && !sameCode(typed, applied)
  const [sending, setSending] = useState(false)
  // Two taps in one moment both see `sending` false; this does not wait for a render.
  const inFlight = useRef(false)
  const [error, setError] = useState<string | null>(null)
  // No name or no number: said under its field, which takes the focus, not at the foot of the sheet.
  const [nameMissing, setNameMissing] = useState(false)
  const [phoneMissing, setPhoneMissing] = useState(false)
  // Told wrong only once the guest is done typing it.
  const [phoneLeft, setPhoneLeft] = useState(draft.phone !== '')
  // The dates could not be held: the way out stands with the words, not only in them.
  const [datesRefused, setDatesRefused] = useState(false)
  const nameField = useRef<HTMLInputElement>(null)
  const phoneField = useRef<HTMLInputElement>(null)
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })
  const dates = dateRange(day, parseISO(checkIn), parseISO(checkOut))
  const ask = askLink(stay, t('guestStay.askText', { flat: stay.name, code: stay.code, dates: ` — ${dates}` }))
  // The deposit comes as a Kaspi invoice: a guest without Kaspi asks how else.
  const noKaspi = stay.prices.deposit != null ? ask : null
  const phoneWrong = phoneMissing || (phoneLeft && phone.length > 0 && !fullPhone(phone))

  function applyPromo() {
    const code = typed.trim().slice(0, PROMO_MAX)
    if (!code) return
    setBookRefusal(null)
    setRewardNote(null)
    if (available > 0 && rewardsAsked) {
      setRewardPick(false)
      setRewardNote({ key: 'guestBook.rewardOffPromo', alert: false })
    }
    if (promoFailed && sameCode(code, applied)) void exact.refetch()
    else setApplied(code)
  }

  function toggleRewards() {
    setRewardNote(null)
    if (rewardsAsked) return setRewardPick(false)
    setRewardPick(true)
    // The code goes with a word: the guest chose the other discount.
    if (applied != null || typed.trim() !== '') {
      removePromo()
      setRewardNote({ key: 'guestBook.promoOffReward', alert: false })
    }
  }

  function removePromo() {
    setFriendRefused(false)
    setApplied(null)
    setTyped('')
    setPromoOpen(false)
  }

  async function send() {
    if (inFlight.current || waiting) return
    if (unapplied || promoFailed) {
      applyPromo()
      return
    }
    if (!name.trim()) {
      setNameMissing(true)
      nameField.current?.focus()
      return
    }
    if (!fullPhone(phone)) {
      setPhoneMissing(true)
      phoneField.current?.focus()
      return
    }
    inFlight.current = true
    setSending(true)
    setError(null)
    setDatesRefused(false)
    setServiceGone(null)
    setRewardNote((note) => (note?.alert ? null : note))
    // Only what the price on screen took: never a discount the guest was not shown.
    const spend = rewardsAsked && rewardsUsed > 0
    const asked = askedServices(services.data ?? [], chosen)
    try {
      // Signed in again here when the token is gone or refused: the server never says so, it just leaves the page out.
      const token = inApp ? await bookingToken() : null
      const booked = await bookStay(
        stay.code,
        {
          check_in: checkIn,
          check_out: checkOut,
          guests,
          name: name.trim(),
          phone: phoneE164(phone),
          promo: promoWon,
          from_catalog: fromCatalog,
          services: asked,
          ...(spend ? { use_rewards: true } : {}),
        },
        token,
      )
      // «Брони» lists the new stay when the guest goes there.
      if (inApp) void queryClient.invalidateQueries({ queryKey: ['guest-bookings'] })
      // «Друзьям» counts the discounts again: the booking spent some.
      if (spend) void queryClient.invalidateQueries({ queryKey: ['guest-referral'] })
      onBooked(booked, offersTotal((services.data ?? []).filter((s) => asked.includes(s.id))))
    } catch (e) {
      const status = isAxiosError(e) ? e.response?.status : undefined
      const detail = isAxiosError(e) ? e.response?.data?.detail : undefined
      const refused = serviceRefusal(e)
      if (refused) {
        // Nothing was booked: the service leaves the list, and the guest books again without it by themself.
        const service = services.data?.find((s) => s.id === refused.productId)?.name ?? ''
        setGone((g) => [...g, refused.productId])
        setChosen((c) => c.filter((id) => id !== refused.productId))
        setServiceGone(t(refused.reason === 'too_late' ? 'guestBook.serviceTooLate' : 'guestBook.serviceTaken', { name: service }))
        void services.refetch()
        return
      }
      if (status === 422 && (detail?.code === 'rewards_refused' || detail?.code === 'rewards_with_promo')) {
        // Nothing was booked: the form stays as it is, the guest is told why, and books again by themself.
        const key = REWARDS_REFUSALS[detail.code === 'rewards_with_promo' ? 'with_promo' : detail.reason] ?? 'guestBook.rewardsRefused'
        if (detail.reason === 'other_number' || detail.code === 'rewards_with_promo' || detail.reason === 'not_accepted') setRewardPick(false)
        // A discount that is gone: the price is asked again, without it.
        if (detail.reason === 'none_left' || detail.reason === 'not_accepted') void queryClient.invalidateQueries({ queryKey: ['stay-quote', stay.code] })
        setRewardNote({ key, alert: true })
        return
      }
      if (status === 422 && detail?.code === 'promo_refused' && detail.reason === 'unknown' && friend) {
        setFriendRefused(true)
        return
      }
      if (status === 422 && detail?.code === 'promo_refused') {
        // Off with the code: the price is asked again without it, and the guest decides.
        removePromo()
        setBookRefusal({ reason: detail.reason, minNights: detail.min_nights })
        return
      }
      // The server tells no reason on purpose: the dates were taken, or this number holds one already.
      setDatesRefused(status === 409 || status === 422)
      // Someone else's by now: the calendar must not offer them again.
      if (status === 409) void queryClient.invalidateQueries({ queryKey: ['public-stay', stay.code] })
      setError(
        status === 409
          ? t('guestStay.refused')
          : status === 429
            ? t('guestStay.tooMany')
            : status === 422
              ? t('guestBook.refused')
              : t('guestBook.sendFailed'),
      )
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  return (
    <Sheet
      title={t('guestBook.title')}
      width="lg"
      onClose={onClose}
      footer={
        <div className="flex flex-col gap-3">
          {error && (
            <div role="alert" className="text-sm text-amber-800">
              <p>{error}</p>
              {datesRefused && (
                <div className="mt-1 flex flex-wrap gap-x-6">
                  <button type="button" onClick={onChangeDates} className="min-h-11 font-semibold underline underline-offset-4">
                    {t('guestStay.changeDates')}
                  </button>
                  {ask && (
                    <a href={ask} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center font-semibold underline underline-offset-4">
                      {t('guestStay.ask')}
                    </a>
                  )}
                </div>
              )}
            </div>
          )}
          {serviceGone && (
            <p role="alert" className="text-sm text-amber-800">
              {serviceGone}
            </p>
          )}
          {friendRefused && (
            <p role="alert" className="text-sm text-amber-800">
              {t('guestBook.friendRefused')}
            </p>
          )}
          {bookRefusal && (
            <p role="alert" className="text-sm text-amber-800">
              {refusalText(t, bookRefusal.reason, bookRefusal.minNights)}
              {priced && ` ${t('guestBook.promoNowCosts', { total: money(priced.total, locale) })}`}
            </p>
          )}
          <div className="flex flex-col gap-1">
            {stay.prices.deposit != null && (
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-semibold">{t('guestBook.depositNow')}</span>
                <span className="text-base font-bold">{money(stay.prices.deposit, locale)}</span>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm text-[#2A2A30]">{t('guestBook.nightsLater', { nights: t('guest.nights', { count: nights(checkIn, checkOut) }) })}</span>
              <span className="flex items-baseline gap-2">
                {/* What the nights cost before the code or the discount for friends: struck, the price now beside it. */}
                {priced && (priced.promo_discount ?? 0) > 0 && (promoWon || rewardTaken) && (
                  <s data-testid="sheet-before" className="text-sm text-[#6B6B74]">{money(priced.total + (priced.promo_discount ?? 0), locale)}</s>
                )}
                <span key={priced ? priced.total : total} data-testid="sheet-total" className="guest-soft text-base font-semibold">{money(priced ? priced.total : total, locale)}</span>
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={send}
            disabled={sending || waiting}
            className="h-12 w-full rounded-full bg-[var(--accent)] text-base font-semibold text-[var(--on-accent)] disabled:opacity-60"
          >
            {sending ? t('guestBook.booking') : t('guestBook.book')}
          </button>
        </div>
      }
      sub={
        <>
          <p dir="auto" className="text-sm text-[#6B6B74]">
            {stay.name} · <span className="inline-block max-w-full">{dates}</span>
          </p>
          <button type="button" onClick={onChangeDates} className="h-11 text-sm font-semibold text-[var(--accent)]">
            {t('guestStay.changeDates')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-2">
          <span className="text-sm font-semibold">{t('guestBook.name')}</span>
          <input
            ref={nameField}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setNameMissing(false)
            }}
            autoComplete="given-name"
            autoFocus
            maxLength={255}
            aria-invalid={nameMissing}
            aria-describedby={nameMissing ? 'book-name-error' : undefined}
            className={`h-12 rounded-xl border px-3 text-base ${nameMissing ? 'border-amber-600' : 'border-gray-300'}`}
          />
          {nameMissing && (
            <span id="book-name-error" role="alert" className="text-sm text-amber-800">
              {t('guestStay.nameNeeded')}
            </span>
          )}
        </label>
        <label className="flex flex-col gap-2">
          <span className="text-sm font-semibold">{t('guestBook.phone')}</span>
          <input
            ref={phoneField}
            value={phone}
            onChange={(e) => {
              setPhone(typedPhone(e))
              setPhoneMissing(false)
              // Being put right: the words go once it is whole, and come back only when the field is left.
              if (fullPhone(e.target.value)) setPhoneLeft(false)
            }}
            onBlur={() => {
              setPhone(formatPhone(phone))
              setPhoneLeft(true)
            }}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            dir="ltr"
            aria-invalid={phoneWrong}
            aria-describedby="book-phone-hint"
            placeholder="+7 7__ ___ __ __"
            maxLength={50}
            className={`h-12 rounded-xl border px-3 text-base ${phoneWrong ? 'border-amber-600' : 'border-gray-300'}`}
          />
          <span id="book-phone-hint" role={phoneMissing ? 'alert' : undefined} className={`text-sm ${phoneWrong ? 'text-amber-800' : 'text-[#6B6B74]'}`}>
            {phoneWrong ? t('guestBook.phoneWrong') : t('guestBook.phoneHint')}
          </span>
        </label>
        {noKaspi && (
          <a href={noKaspi} target="_blank" rel="noopener noreferrer" className="-my-3 flex min-h-11 items-center self-start text-sm font-semibold text-[var(--accent)]">
            {t('guestBook.noKaspi')}
          </a>
        )}
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">{t('guestBook.guests')}</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setGuests((n) => Math.max(1, n - 1))}
              disabled={guests <= 1}
              aria-label={t('guestBook.fewer')}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-gray-300 disabled:opacity-40"
            >
              <Minus className="h-4 w-4" aria-hidden />
            </button>
            <span aria-live="polite" className="w-6 text-center text-lg font-bold">{guests}</span>
            <button
              type="button"
              onClick={() => setGuests((n) => Math.min(most, n + 1))}
              disabled={guests >= most}
              aria-label={t('guestBook.more')}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-gray-300 disabled:opacity-40"
            >
              <Plus className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>

        <BookServices offers={offered} chosen={chosen} onChoose={setChosen} locale={locale} />

        {/* The guest's discount for friends: only in the app, and only while the guest has one at this host. */}
        {available > 0 &&
          (rewardsKept ? (
            <p data-testid="reward-kept" className="shrink-0 rounded-[20px] bg-[#F3F3F6] px-4 py-3 text-sm text-[#2A2A30]">
              {t('guestBook.rewardLongStay')}
            </p>
          ) : (
            <div className="flex min-h-16 shrink-0 items-center gap-4 rounded-[20px] border-[1.5px] border-[#111114] px-4 py-3">
              <span id="book-reward-label" className="min-w-0 flex-1">
                <b className="block text-base leading-snug">{t('guestBook.rewardTitle', { percent: rewardPercent })}</b>
                <span className="mt-1 block text-sm leading-snug text-[#6B6B74]">
                  {!ownNumber
                    ? t('guestBook.rewardOtherNumber')
                    : rewardsAsked && rewardsUsed === 1 && available >= REWARDS_PER_BOOKING
                      ? t('guestBook.rewardOne', { max: money(REWARD_CAP, locale) })
                      : t('guestBook.rewardHint', { max: money(REWARD_CAP, locale) })}
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={rewardsAsked}
                aria-labelledby="book-reward-label"
                disabled={!ownNumber}
                onClick={toggleRewards}
                className={`relative h-8 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50 ${rewardsAsked ? 'bg-[#111114]' : 'bg-[#8F8F9B]'}`}
              >
                <span aria-hidden className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-[inset-inline-start] ${rewardsAsked ? 'start-5' : 'start-1'}`} />
              </button>
            </div>
          ))}

        {!promoWon &&
          (promoOpen || refusal || promoFailed ? (
            <div className="flex flex-col gap-2">
              <label htmlFor="book-promo" className="text-sm font-semibold">
                {t('guestBook.promoLabel')}
              </label>
              <div className="flex gap-2">
                {/* As typed: the server reads a code in any case, so no capitals are forced. */}
                <input
                  id="book-promo"
                  value={typed}
                  onChange={(e) => {
                    setTyped(e.target.value)
                    if (!e.target.value.trim()) setApplied(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyPromo()
                  }}
                  autoFocus={promoOpen}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={PROMO_MAX}
                  aria-invalid={promoMistake}
                  aria-describedby={refusal || promoFailed ? 'book-promo-why' : undefined}
                  className={`h-12 min-w-0 flex-1 rounded-xl border px-3 text-base ${promoMistake ? 'border-amber-600' : 'border-gray-300'}`}
                />
                <button
                  type="button"
                  onClick={applyPromo}
                  disabled={!typed.trim() || waiting}
                  className="h-12 shrink-0 rounded-xl border border-gray-300 px-4 text-base font-semibold disabled:opacity-40"
                >
                  {t('guestBook.promoApply')}
                </button>
              </div>
              {(refusal || promoFailed) && (
                <span id="book-promo-why" role="alert" className={`text-xs ${refusal === 'long_stay' ? 'text-[#6B6B74]' : 'text-amber-800'}`}>
                  {refusal ? refusalText(t, refusal, priced?.promo_min_nights) : t('guestBook.promoFailed')}
                </span>
              )}
            </div>
          ) : (
            <button type="button" onClick={() => setPromoOpen(true)} className="-my-1 h-11 self-start text-sm font-semibold text-[var(--accent)]">
              {t('guestBook.promoAsk')}
            </button>
          ))}

        {rewardNote && (
          <p role={rewardNote.alert ? 'alert' : 'status'} className={`text-sm ${rewardNote.alert ? 'text-amber-800' : 'text-[#6B6B74]'}`}>
            {t(rewardNote.key)}
          </p>
        )}

        {/* What the sums at the foot are made of; nothing more to say, nothing shown. */}
        <section className="flex flex-col gap-2 rounded-[20px] bg-[#F3F3F6] p-4 empty:hidden">
          {priced && priced.extra_guests > 0 && (
            <div className="flex items-baseline justify-between gap-3 text-sm text-[#6B6B74]">
              <span>{t('guestBook.extraGuests')}</span>
              <span>+{money(priced.extra_guests, locale)}</span>
            </div>
          )}
          {/* The code's discount is the whole discount when it won: said once, as the code's. */}
          {priced && priced.discount > 0 && !promoWon && !rewardTaken && (
            <div className="flex items-baseline justify-between gap-3 text-sm text-[#6B6B74]">
              <span>{t('guestBook.discount')}</span>
              <span>−{money(priced.discount, locale)}</span>
            </div>
          )}
          {priced && rewardTaken && (
            <div data-testid="sheet-reward" className="flex items-baseline justify-between gap-3 text-sm text-[#2A2A30]">
              <span>{t('guestBook.rewardLine', { percent: REWARD_PERCENT * rewardsUsed })}</span>
              <span className="font-semibold">−{money(priced.promo_discount ?? priced.discount, locale)}</span>
            </div>
          )}
          {priced && promoWon && (
            <div data-testid="sheet-promo" className="flex items-center justify-between gap-3 text-sm text-[#2A2A30]">
              {friend ? (
                // The page knows no number: the discount holds only if this is the number's first booking.
                <span dir="auto">
                  <span className="block">{t('guestBook.friendLine', { code: promoWon })}</span>
                  <span className="block text-xs text-[#6B6B74]">{t('guestBook.friendNote')}</span>
                </span>
              ) : (
                <span dir="auto">{t('guestBook.promoLine', { code: promoWon })}</span>
              )}
              <span className="flex items-center gap-1">
                <span className="font-semibold">−{money(priced.promo_discount ?? priced.discount, locale)}</span>
                <button
                  type="button"
                  onClick={removePromo}
                  aria-label={t('guestBook.promoRemove')}
                  title={t('guestBook.promoRemove')}
                  className="-my-2 -me-2 flex h-11 w-11 items-center justify-center rounded-full text-[#6B6B74]"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </span>
            </div>
          )}
          {/* Apart from the nights: the host confirms the services and says how to pay for them. */}
          {picked.length > 0 && (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-[#2A2A30]">{t('guestBook.services')}</span>
                <span data-testid="sheet-services" className="text-base font-semibold">{money(offersTotal(picked), locale)}</span>
              </div>
              <p className="text-xs text-[#6B6B74]">{t('guestBook.servicesPay')}</p>
            </>
          )}
          {/* Until the booking's own price is in, the nights alone, and said so. */}
          {!priced && <p className="text-xs text-[#6B6B74]">{t('guest.totalHint')}</p>}
        </section>

        {stay.house_rules && <RulesDetails text={stay.house_rules} />}
        <p className="text-sm text-[#6B6B74]">{t('guestBook.holdNote')}</p>
      </div>
    </Sheet>
  )
}

/** The guest's own booking page, right after booking: the one link to keep. */
export function BookingPageLink({
  code,
  background = 'bg-[#F3F3F6]',
  children,
}: {
  code: string | null | undefined
  /** The card's color: white on the grey page after a booking (as the mockup), the soft grey elsewhere. */
  background?: string
  children?: ReactNode
}) {
  const { t } = useTranslation()
  if (!code) return null
  return (
    <div className={`flex flex-col gap-2 rounded-[20px] ${background} p-4`}>
      <GuestLink
        href={`/g/${code}`}
        className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-center text-base font-semibold leading-tight text-[var(--on-accent)]"
      >
        {t('guestBook.openPage')}
        <ArrowRight className="h-5 w-5 rtl:rotate-180" aria-hidden />
      </GuestLink>
      <p className="text-sm leading-snug text-[#6B6B74]">{t('guestBook.openPageHint')}</p>
      {children}
    </div>
  )
}

/** «Open in Telegram» for a guest in a browser: the bot writes about the booking. Nothing while the bot is not
 *  known (the answer is not here, failed or names none) and inside Telegram, where the guest already is. */
function TelegramOpen() {
  const { t } = useTranslation()
  const chat = useBotLink(!isInsideTelegram())
  if (!chat || isInsideTelegram()) return null
  return (
    <>
      <a
        href={chat}
        className="mt-2 flex h-12 items-center justify-center gap-2 rounded-full border border-[#111114] bg-white px-6 text-base font-semibold text-[#111114]"
      >
        <Send className="h-5 w-5" aria-hidden />
        {t('guestBook.openTelegram')}
      </a>
      <p className="text-sm leading-snug text-[#6B6B74]">{t('guestBook.openTelegramText')}</p>
    </>
  )
}

const nights = (checkIn: string, checkOut: string) => Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000)

/** After booking: until when the dates are the guest's and what comes next. */
export function HeldView({ stay, booking, services, checkIn, checkOut, locale, onFlat }: Held & { stay: PublicStay; locale: string; onFlat: () => void }) {
  const { t } = useTranslation()
  const ranOut = useRanOut(booking.expires_at)
  const dates = dateRange(new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }), parseISO(checkIn), parseISO(checkOut))
  const ask = askLink(stay, t('guestStay.askText', { flat: stay.name, code: stay.code, dates: ` — ${dates}` }))
  const until = booking.expires_at
    ? new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(booking.expires_at))
    : null
  const deposit = booking.deposit != null ? money(booking.deposit, locale) : null
  return (
    // Starts under the language button: beside it the heading's end, the time, was covered on a phone.
    <section data-held className="flex flex-col gap-3 px-6 pb-12 pt-20" aria-live="polite">
      <svg viewBox="0 0 56 56" className="guest-check h-14 w-14 text-[#17663A]" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="28" cy="28" r="25" pathLength="1" transform="rotate(-90 28 28)" />
        <path d="M18 29l7 7 14-15" pathLength="1" />
      </svg>
      <h1 className="text-2xl font-bold leading-tight tracking-tight">
        {ranOut ? t('guestBook.ranOut') : until ? t('guestBook.heldUntil', { time: until }) : t('guestBook.held')}
      </h1>
      <p className="text-base leading-relaxed text-[#2A2A30]">
        {ranOut ? t('guestBook.ranOutText') : deposit ? t('guestBook.invoice', { deposit, phone: booking.phone.replaceAll(' ', '\u00a0'), time: until ?? '' }) : t('guestBook.noDeposit')}
      </p>
      {deposit && !ranOut && (
        <ol className="mt-1 flex flex-col gap-3">
          {[t('guestBook.step1'), t('guestBook.step2', { deposit }), t('guestBook.step3')].map((step, n) => (
            <li key={step} className="flex items-start gap-3 text-base leading-normal">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold">{n + 1}</span>
              {step}
            </li>
          ))}
        </ol>
      )}
      {deposit && ask && (
        <a href={ask} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center justify-center gap-2 rounded-full bg-white px-4 py-2 text-center text-balance text-base font-semibold leading-tight">
          <MessageCircle className="h-5 w-5 shrink-0" aria-hidden />
          {t(ranOut ? 'guestCompany.write' : 'guestBook.noInvoice')}
        </a>
      )}
      {/* What was booked: the flat, the dates, the guests and what is paid before check-in. */}
      <div data-testid="held-stay" className="flex flex-col gap-1 rounded-[20px] bg-white p-4">
        <h2 dir="auto" className="text-base font-bold">{stay.name}</h2>
        <p className="text-sm text-[#6B6B74]">
          {dates} · {t('guest.nights', { count: nights(checkIn, checkOut) })} · {t('guestOffer.guests', { count: booking.guests })}
        </p>
        {booking.total != null && (
          <p className="text-sm text-[#2A2A30]">{t('guestBook.nightsAtCheckIn', { total: money(booking.total, locale) })}</p>
        )}
        {services > 0 && (
          <div data-testid="held-services" className="text-sm text-[#2A2A30]">
            <p>{t('guestBook.services')}: {money(services, locale)}</p>
            <p className="text-[#6B6B74]">{t('guestBook.servicesPay')}</p>
          </div>
        )}
        <button type="button" onClick={onFlat} className="h-11 self-start text-sm font-semibold underline underline-offset-4">
          {t('guestOffer.details')}
        </button>
      </div>
      {booking.guest_code ? (
        <BookingPageLink code={booking.guest_code} background="bg-white">
          <TelegramOpen />
        </BookingPageLink>
      ) : (
        <>
          {/* An anonymous form gets no page link (it would tell who the company knows): the host sends it. */}
          <p className="text-sm leading-snug text-[#6B6B74]" data-testid="page-from-host">
            {t('guestBook.pageFromHost')}
          </p>
          <div className="flex flex-col gap-2 rounded-[20px] bg-white p-4 empty:hidden">
            <TelegramOpen />
          </div>
        </>
      )}
    </section>
  )
}
