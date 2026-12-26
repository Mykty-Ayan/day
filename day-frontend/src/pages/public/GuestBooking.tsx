import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { isAxiosError } from 'axios'
import { parseISO } from 'date-fns'
import { ArrowLeft, ArrowRight, Check, MessageCircle, Minus, Plus } from 'lucide-react'
import {
  bookFromOffer,
  getPublicStay,
  type PublicOffer,
  type PublicOfferBooking,
  type PublicOfferFlat,
} from '../../api/public'
import { formatPhone, fullPhone, phoneE164, typedPhone } from '../../lib/phone'
import { clock, isHourly, money, offerDates, retryNetwork } from '../../lib/public-stay'
import { LoadFailed } from './GuestFrame'
import { BookingPageLink } from './StayBooking'
import { RulesDetails } from './HouseRules'
import { useStayQuote } from './stay-quote'
import { useRanOut } from './guest-app-hooks'
import { useBackCloses } from './window-back'

// A field of the guest pages: grey, no frame until it has the focus.
const FIELD = 'h-12 rounded-xl border border-transparent bg-[#F3F3F6] px-4 text-base outline-none focus:border-[var(--accent)]'

/** A heading that takes the focus when its screen opens, so a screen reader tells it. */
function useFocusOnOpen<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useEffect(() => ref.current?.focus(), [])
  return ref
}

/** The flat's own page for the link's dates: its deposit, hours, house rules and whom to write to. */
const useFlat = (code: string, offer: PublicOffer) =>
  useQuery({
    queryKey: ['public-stay', code, offer.check_in, offer.check_out],
    queryFn: () => getPublicStay(code, offer.check_in, offer.check_out),
    retry: retryNetwork,
  })

/** Booking one flat of the link: the guest checks the name, the number the Kaspi
 *  invoice goes to and the guests; Day holds the dates for 30 minutes. */
export function BookForm({
  offer,
  flat,
  locale,
  onBack,
  onBooked,
  onRefresh,
}: {
  offer: PublicOffer
  flat: PublicOfferFlat
  locale: string
  onBack: () => void
  onBooked: (booking: PublicOfferBooking) => void
  /** The flat was taken or the link booked meanwhile: the page reads the link again. */
  onRefresh: () => void
}) {
  const { t } = useTranslation()
  const heading = useFocusOnOpen<HTMLHeadingElement>()
  // The form stands in place of the list: Back returns to it.
  useBackCloses(onBack)
  // The flat's own page: its deposit, hours and house rules.
  const stay = useFlat(flat.code, offer)
  const most = flat.max_guests ?? 50
  const [name, setName] = useState(offer.guest ?? '')
  // null: the invoice goes to the number from the chat.
  const [otherPhone, setOtherPhone] = useState<string | null>(null)
  const [guests, setGuests] = useState(Math.min(offer.guests, most))
  const [agreed, setAgreed] = useState(false)
  // Told wrong only once the guest is done typing the number.
  const [phoneLeft, setPhoneLeft] = useState(false)
  const rules = stay.data?.house_rules
  const hourly = isHourly(offer)
  // The deposit of the link's kind of stay: by the hour, the hourly one.
  const deposit = (hourly ? stay.data?.prices.hour_deposit : stay.data?.prices.deposit) ?? null
  const length = hourly ? t('guest.hours', { count: offer.hours ?? 0 }) : t('guest.nights', { count: offer.nights })
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })

  // More or fewer guests than the link was made for: the booking's own price for them, by the night only.
  const exact = useStayQuote(stay.data ?? { code: flat.code, company: null }, !hourly && guests !== offer.guests && offer.check_in, offer.check_out, guests, null)
  const total = guests === offer.guests ? flat.total : (exact?.total ?? null)

  const book = useMutation({
    mutationFn: () =>
      bookFromOffer(offer.code, {
        flat: flat.code,
        guests,
        // The link's own name and number are Day's: only a change is sent.
        ...(name.trim() && name.trim() !== offer.guest ? { name: name.trim() } : {}),
        ...(otherPhone !== null ? { phone: phoneE164(otherPhone) } : {}),
      }),
    onSuccess: onBooked,
    // Taken meanwhile, or booked by this link elsewhere: what the link says now decides.
    onError: (error) => {
      if (isAxiosError(error) && error.response?.status === 409) onRefresh()
    },
  })
  const status = isAxiosError(book.error) ? book.error.response?.status : undefined
  const refusal = !book.error
    ? null
    : status === 409
      ? t('guestBook.taken')
      : status === 410
        ? t('guestOffer.expired')
        : status === 404
          ? t('guestOffer.notFound')
          : status === 422
            ? t('guestBook.refused')
            : t('guestBook.sendFailed')
  // The deposit and the house rules are the flat's terms: no booking before the guest sees them.
  const ready = stay.isSuccess && flat.free && status !== 410 && !book.isPending
  // What the guest left out, said by its field, which takes the focus: the button never waits in silence.
  const [asked, setAsked] = useState<'name' | 'phone' | 'rules' | null>(null)
  const phoneWrong = otherPhone !== null && !fullPhone(otherPhone) && (asked === 'phone' || (phoneLeft && otherPhone.trim() !== ''))
  const nameField = useRef<HTMLInputElement>(null)
  const phoneField = useRef<HTMLInputElement>(null)
  const agree = useRef<HTMLInputElement>(null)
  function submit() {
    if (!ready) return
    const missing =
      offer.guest === null && name.trim() === '' ? 'name' : otherPhone !== null && !fullPhone(otherPhone) ? 'phone' : rules && !agreed ? 'rules' : null
    setAsked(missing)
    if (missing) return { name: nameField, phone: phoneField, rules: agree }[missing].current?.focus()
    book.mutate()
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      className="flex flex-col pb-12 pt-2"
    >
      <button
        type="button"
        onClick={onBack}
        disabled={book.isPending}
        className="mx-4 flex h-11 items-center gap-2 self-start rounded-full bg-white px-4 text-base font-semibold disabled:opacity-50"
      >
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
        {t('guestBook.back')}
      </button>
      <section className="flex flex-col gap-2 px-6 pb-4 pt-4">
        <h1 ref={heading} tabIndex={-1} className="font-guest-display text-[32px] font-bold leading-[1.05] tracking-[-0.035em] outline-none">
          {t('guestBook.title')}
        </h1>
        <p dir="auto" className="text-base text-[#6B6B74]">{flat.name}</p>
      </section>

      <div className="mx-2 my-4 grid grid-cols-2 gap-2 rounded-[28px] bg-white p-2">
        <div className="flex flex-col gap-1 rounded-[20px] bg-[#F3F3F6] p-3">
          <span className="text-xs font-semibold text-[#6B6B74]">{t('guest.checkIn')}</span>
          <span className="text-base font-bold">
            {hourly && offer.starts_at
              ? `${day.format(parseISO(offer.starts_at))}, ${clock(offer.starts_at)}`
              : day.format(parseISO(offer.check_in))}
            {!hourly && stay.data?.check_in_hour != null && `, ${t('guest.from', { hour: stay.data.check_in_hour })}`}
          </span>
        </div>
        <div className="flex flex-col gap-1 rounded-[20px] bg-[#F3F3F6] p-3">
          <span className="text-xs font-semibold text-[#6B6B74]">{t('guest.checkOut')}</span>
          <span className="text-base font-bold">
            {hourly && offer.ends_at
              ? `${day.format(parseISO(offer.ends_at))}, ${clock(offer.ends_at)}`
              : day.format(parseISO(offer.check_out))}
            {!hourly && stay.data?.check_out_hour != null && `, ${t('guest.until', { hour: stay.data.check_out_hour })}`}
          </span>
        </div>
      </div>

      {stay.isError && !stay.data && (
        <LoadFailed error={stay.error} onRetry={() => void stay.refetch()} gone={{}} />
      )}

      <section className="mx-2 my-4 flex flex-col gap-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
        <p className="text-sm text-[#6B6B74]">{offer.guest !== null ? t('guestBook.fromChat') : t('guestBook.nameNeeded')}</p>

        <label className="flex flex-col gap-2">
          <span className="text-sm font-semibold">{t('guestBook.name')}</span>
          <input
            ref={nameField}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setAsked(null)
            }}
            autoComplete="given-name"
            aria-invalid={asked === 'name'}
            aria-describedby={asked === 'name' ? 'name-needed' : undefined}
            aria-required={offer.guest === null}
            maxLength={255}
            className={FIELD}
          />
          {asked === 'name' && <span id="name-needed" role="alert" className="text-sm text-[#8A5A00]">{t('guestStay.nameNeeded')}</span>}
        </label>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold">{t('guestBook.phone')}</span>
          {otherPhone === null ? (
            <div className="flex items-center justify-between gap-3">
              {/* A number reads left to right in every language, or the guest checks it backwards. */}
              <span dir="ltr" className="text-base">{offer.phone}</span>
              <button type="button" onClick={() => setOtherPhone('')} className="h-11 rounded-full bg-[#F3F3F6] px-4 text-sm font-semibold">
                {t('guestBook.otherPhone')}
              </button>
            </div>
          ) : (
            <input
              ref={phoneField}
              value={otherPhone}
              onChange={(e) => {
                setOtherPhone(typedPhone(e))
                setAsked(null)
                if (fullPhone(e.target.value)) setPhoneLeft(false)
              }}
              onBlur={() => {
                setOtherPhone(formatPhone(otherPhone))
                setPhoneLeft(true)
              }}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              autoFocus
              aria-label={t('guestBook.phone')}
              aria-invalid={phoneWrong}
              aria-describedby="phone-hint"
              placeholder="+7 7__ ___ __ __"
              maxLength={50}
              className={`${FIELD} ${phoneWrong ? 'border-[#8A5A00]' : ''}`}
            />
          )}
          <span id="phone-hint" role={asked === 'phone' ? 'alert' : undefined} className={`text-sm ${phoneWrong ? 'text-[#8A5A00]' : 'text-[#6B6B74]'}`}>
            {otherPhone === null ? t('guestBook.phoneHidden') : phoneWrong ? t('guestBook.phoneWrong') : t('guestBook.phoneHint')}
          </span>
        </div>

        <div className="flex items-center justify-between border-t border-[#E7E7ED] pt-4">
          <span className="text-sm font-semibold">{t('guestBook.guests')}</span>
          <div className="flex items-center gap-1 rounded-full bg-[#F3F3F6] p-1">
            <button
              type="button"
              onClick={() => setGuests((n) => Math.max(1, n - 1))}
              disabled={guests <= 1}
              aria-label={t('guestBook.fewer')}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-sm disabled:opacity-40"
            >
              <Minus className="h-4 w-4" aria-hidden />
            </button>
            <span aria-live="polite" className="w-8 text-center text-lg font-bold tabular-nums">{guests}</span>
            <button
              type="button"
              onClick={() => setGuests((n) => Math.min(most, n + 1))}
              disabled={guests >= most}
              aria-label={t('guestBook.more')}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-sm disabled:opacity-40"
            >
              <Plus className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
      </section>

      <section className="mx-2 my-4 flex flex-col gap-2 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
        {deposit != null && (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-base font-semibold">{t('guestBook.depositNow')}</span>
              <span data-testid="deposit" className="text-2xl font-bold tracking-[-0.03em]">{money(deposit, locale)}</span>
            </div>
            <p className="border-b border-[#E7E7ED] pb-3 text-sm text-[#6B6B74]">{t('guestBook.depositWhy')}</p>
          </>
        )}
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-[#2A2A30]">{t('guestBook.nightsLater', { nights: length })}</span>
          {total != null && <span data-testid="offer-total" className="text-base font-semibold">{money(total, locale)}</span>}
        </div>
        {total == null && <p className="text-sm text-[#6B6B74]">{t('guestBook.totalAfter')}</p>}
      </section>

      {rules && (
        <section className="mx-2 my-4 flex flex-col gap-3 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
          <RulesDetails text={rules} />
          <label className="flex min-h-11 items-center gap-3 text-base">
            <input
              ref={agree}
              type="checkbox"
              checked={agreed}
              onChange={(e) => {
                setAgreed(e.target.checked)
                setAsked(null)
              }}
              aria-required
              aria-describedby={asked === 'rules' ? 'agree-needed' : undefined}
              className="h-6 w-6 shrink-0 accent-[#111114]"
            />
            {t('guestBook.agree')}
          </label>
          {asked === 'rules' && <p id="agree-needed" role="alert" className="text-sm text-[#8A5A00]">{t('guestBook.agreeNeeded')}</p>}
        </section>
      )}

      {refusal && (
        <p role="alert" className="mx-2 my-4 rounded-[20px] bg-[#FFF3DC] p-4 text-sm text-[#8A5A00]">
          {refusal}
        </p>
      )}
      {flat.free && (
        <button
          type="submit"
          disabled={!ready}
          className="m-2 flex h-14 items-center justify-between rounded-full bg-[var(--accent)] pe-2 ps-6 text-base font-semibold text-[var(--on-accent)] disabled:opacity-50"
        >
          {book.isPending ? t('guestBook.booking') : t('guestBook.book')}
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--on-accent)_20%,transparent)]">
            <ArrowRight className="h-5 w-5 rtl:rotate-180" aria-hidden />
          </span>
        </button>
      )}
      <p className="px-6 pt-1 text-xs leading-relaxed text-[#6B6B74]">{t('guestBook.holdNote')}</p>
    </form>
  )
}

/** The link's booking: until when the dates are held and what to pay, or that the
 *  stay is confirmed. */
export function Waiting({ offer, booking, locale }: { offer: PublicOffer; booking: PublicOfferBooking; locale: string }) {
  const { t } = useTranslation()
  const heading = useFocusOnOpen<HTMLHeadingElement>()
  const ranOut = useRanOut(booking.expires_at)
  // The host's WhatsApp is on the flat's own page, read already by the form before this.
  const whatsapp = useFlat(booking.flat, offer).data?.company?.whatsapp
  const flat = offer.flats.find((f) => f.code === booking.flat)
  const until = booking.expires_at
    ? new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(booking.expires_at))
    : null
  const deposit = booking.deposit != null ? money(booking.deposit, locale) : null
  const dates = offerDates(locale, offer)
  const hourly = isHourly(offer)

  return (
    <main className="flex flex-col gap-6 px-4 pb-12 pt-6">
      {booking.status === 'pending' ? (
        <section className="flex flex-col gap-2">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold leading-tight tracking-tight outline-none">
            {ranOut ? t('guestBook.ranOut') : until ? t('guestBook.heldUntil', { time: until }) : t('guestBook.held')}
          </h1>
          <p className="text-base leading-relaxed text-[#2A2A30]">
            {ranOut
              ? t('guestBook.ranOutText')
              : deposit
              ? t('guestBook.invoice', { deposit, phone: booking.phone.replaceAll(' ', '\u00a0'), time: until ?? '' })
              : t('guestBook.noDeposit')}
          </p>
          {deposit && !ranOut && (
            <ol className="mt-2 flex flex-col gap-3">
              {[t('guestBook.step1'), t('guestBook.step2', { deposit }), t('guestBook.step3')].map((step, n) => (
                <li key={step} className="flex items-start gap-3 text-base leading-normal">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#111114] text-sm font-bold text-white">
                    {n + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
          )}
          {deposit && whatsapp && (
            <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer" className="mt-2 flex min-h-12 items-center justify-center gap-2 rounded-full bg-white px-4 py-2 text-center text-balance text-base font-semibold leading-tight">
              <MessageCircle className="h-5 w-5 shrink-0" aria-hidden />
              {t(ranOut ? 'guestCompany.write' : 'guestBook.noInvoice')}
            </a>
          )}
        </section>
      ) : (
        <section className="flex flex-col gap-2">
          <span aria-hidden className="mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-sun text-sun-ink">
            <Check className="h-7 w-7" strokeWidth={3} />
          </span>
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold leading-tight tracking-tight outline-none">
            {t('guestBook.confirmed')}
          </h1>
          <p className="text-base leading-relaxed text-[#2A2A30]">{t('guestBook.confirmedNext')}</p>
        </section>
      )}
      <BookingPageLink code={booking.guest_code} />

      <section className="flex flex-col gap-1 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
        {flat && <h2 dir="auto" className="text-base font-bold">{flat.name}</h2>}
        <p className="text-sm text-[#6B6B74]">
          {dates} · {hourly ? t('guest.hours', { count: offer.hours ?? 0 }) : t('guest.nights', { count: offer.nights })} ·{' '}
          {t('guestOffer.guests', { count: booking.guests })}
        </p>
        {booking.total != null && (
          <p className="text-sm text-[#2A2A30]">{t(hourly ? 'guestBook.hoursAtCheckIn' : 'guestBook.nightsAtCheckIn', { total: money(booking.total, locale) })}</p>
        )}
      </section>
    </main>
  )
}
