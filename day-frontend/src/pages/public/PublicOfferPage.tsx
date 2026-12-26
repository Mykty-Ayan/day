import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { getPublicOffer, type PublicOffer, type PublicOfferFlat } from '../../api/public'
import { parseISO } from 'date-fns'
import { Building2, LayoutGrid, Ruler, Users } from 'lucide-react'
import { DAY_PALETTE, clock, isHourly, money, offerDates, retryNetwork } from '../../lib/public-stay'
import { BookForm, Waiting } from './GuestBooking'
import { GuestFrame, LoadFailed } from './GuestFrame'
import { useWideFrame } from './frame-width'
import { GuestPhoto } from './GuestPhoto'
import { TilesLoading } from './GuestSkeleton'

/** A guest's personal link from aidyn: the flats for the guest's dates, each with
 *  what the stay costs and whether it is still free. */
export default function PublicOfferPage({ code }: { code: string }) {
  return <GuestFrame personal wide>{(locale) => <Offer code={code} locale={locale} />}</GuestFrame>
}

function Offer({ code, locale }: { code: string; locale: string }) {
  const { t } = useTranslation()
  const offer = useQuery({
    queryKey: ['public-offer', code],
    queryFn: () => getPublicOffer(code),
    retry: retryNetwork,
    // Free and taken change by the minute: a guest back from Kaspi sees the link as it is.
    staleTime: 0,
    // Waiting for the deposit: the page sees the operator confirm, or the hold lapse;
    // past its time the sweep is due within the minute.
    refetchInterval: (query) => {
      const booking = query.state.data?.booking
      if (booking?.status !== 'pending') return false
      return booking.expires_at && Date.now() > Date.parse(booking.expires_at) ? 15_000 : 30_000
    },
  })
  return (
    <>
      {offer.isPending && <TilesLoading />}
      {offer.isError && !offer.data && (
        <LoadFailed
          error={offer.error}
          onRetry={() => void offer.refetch()}
          gone={{ 404: t('guestOffer.notFound'), 410: t('guestOffer.expired') }}
        />
      )}
      {offer.data && <OfferView offer={offer.data} locale={locale} onRefresh={() => void offer.refetch()} />}
    </>
  )
}

function OfferView({ offer, locale, onRefresh }: { offer: PublicOffer; locale: string; onRefresh: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [chosen, setChosen] = useState<string | null>(null)
  // A laptop's frame: the stay on the start, the flats by it.
  const wide = useWideFrame()
  // A booking gone from the link: the hold ran out unpaid. Kept from the last render.
  const held = offer.booking !== null
  const [wasHeld, setWasHeld] = useState(held)
  const [lapsed, setLapsed] = useState(false)
  // The booking page's code comes only with the answer to the booking: the link's own reads
  // every 30 seconds leave it out, so it is kept here for the booking it came with.
  const [page, setPage] = useState<{ booking: string; code: string } | null>(null)
  if (held !== wasHeld) {
    setWasHeld(held)
    if (!held) setPage(null)
    setLapsed(!held)
    setChosen(null)
  }
  const dates = useMemo(() => offerDates(locale, offer), [locale, offer])
  // The stay's length: hours by the hour, nights by the night.
  const nights = isHourly(offer) ? t('guest.hours', { count: offer.hours ?? 0 }) : t('guest.nights', { count: offer.nights })
  const allFree = offer.flats.length > 0 && offer.flats.every((f) => f.free)
  const choice = offer.flats.find((f) => f.code === chosen)

  if (offer.booking) {
    const code = offer.booking.guest_code ?? (page && page.booking === offer.booking.flat ? page.code : null)
    // A form and its answer read as one column, on a laptop too.
    return (
      <div style={DAY_PALETTE} className="mx-auto max-w-[640px]">
        <Waiting offer={offer} booking={{ ...offer.booking, guest_code: code }} locale={locale} />
      </div>
    )
  }
  if (choice) {
    return (
      <div style={DAY_PALETTE} className="mx-auto max-w-[640px]">
        <BookForm
          offer={offer}
          flat={choice}
          locale={locale}
          onBack={() => setChosen(null)}
          onBooked={(booking) => {
            if (booking.guest_code) setPage({ booking: booking.flat, code: booking.guest_code })
            queryClient.setQueryData<PublicOffer>(['public-offer', offer.code], (old) => old && { ...old, booking })
            window.scrollTo(0, 0)
          }}
          onRefresh={onRefresh}
        />
      </div>
    )
  }

  // The ticket's two ends: the day big, the weekday and the hour small; by the hour, the hours.
  const hourly = isHourly(offer)
  const dayBig = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  const end = (iso: string, at: string | null | undefined) => ({
    big: dayBig.format(parseISO(iso.slice(0, 10))).replace('.', ''),
    small: [weekday.format(parseISO(iso.slice(0, 10))), at ? clock(at) : null].filter(Boolean).join(', '),
  })
  const from = end(offer.check_in, hourly ? offer.starts_at : null)
  const to = end(hourly && offer.ends_at ? offer.ends_at : offer.check_out, hourly ? offer.ends_at : null)
  const free = offer.flats.filter((f) => f.free).length

  const top = (
    <>
      {/* Who sent the link, by its logo and name, under the language bar. */}
      <div className={`flex items-center gap-3 px-4 ${offer.company ? 'pb-3' : ''}`}>
        {offer.company &&
          (offer.company.logo_url ? (
            <img src={offer.company.logo_url} alt="" className="h-11 w-11 shrink-0 rounded-full bg-white object-cover" />
          ) : (
            <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#111114] text-lg font-bold text-white">
              {offer.company.title.trim().charAt(0).toUpperCase()}
            </span>
          ))}
        {offer.company && <span dir="auto" className="truncate text-base font-semibold">{offer.company.title}</span>}
      </div>
      <div className="px-6 pb-4 pt-1">
        <h1 className="font-guest-display text-[32px] font-bold leading-[1.05] tracking-[-0.035em]">
          {offer.guest ? t('guestOffer.hello', { name: offer.guest }) : t('guestOffer.title')}
        </h1>
        {free > 0 && <p className="mt-2 text-base leading-snug text-[#6B6B74]">{t('guestOffer.hold')}</p>}
      </div>
    </>
  )
  // The stay as a ticket, as the mockup: check-in, the nights, check-out.
  const ticket = (
    <section aria-label={dates} className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-[#6B6B74]">{t('guest.checkIn')}</p>
          <p className="font-guest-display text-[32px] font-bold leading-tight tracking-[-0.03em]">{from.big}</p>
          <p className="text-sm text-[#6B6B74]">{from.small}</p>
        </div>
        <span className="rounded-full bg-[#F3F3F6] px-3 py-1 text-xs font-semibold text-[#111114]">{nights}</span>
        <div className="text-end">
          <p className="text-xs font-semibold text-[#6B6B74]">{t('guest.checkOut')}</p>
          <p className="font-guest-display text-[32px] font-bold leading-tight tracking-[-0.03em]">{to.big}</p>
          <p className="text-sm text-[#6B6B74]">{to.small}</p>
        </div>
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-dashed border-[#DCDCE3] pt-3 text-sm font-semibold">
        <span>{t('guestOffer.guests', { count: offer.guests })}</span>
        {offer.flats.length > 0 && (
          <span className={free > 0 ? 'text-[#157A3A]' : 'text-[#6B6B74]'}>
            {allFree ? (offer.flats.length === 1 ? t('guestCompany.freeForDates') : t('guestOffer.freeAll')) : t('guestOffer.freeOf', { free, total: offer.flats.length })}
          </span>
        )}
      </div>
    </section>
  )
  const lapsedNote = lapsed && (
    <p role="status" className="mx-2 my-4 rounded-[20px] bg-[#FFF3DC] p-4 text-sm text-[#8A5A00]">
      {t('guestOffer.lapsed')}
    </p>
  )
  // One flat a row on a phone; two on a tablet and a laptop, when there are two or more.
  const flats = (
    <>
      {offer.flats.length === 0 && <p className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6 text-base text-[#2A2A30]">{t('guestOffer.none')}</p>}
      <div className={offer.flats.length > 1 ? '@2xl/guest:grid @2xl/guest:grid-cols-2' : ''}>
        {offer.flats.map((flat, n) => (
          <FlatCard
            key={flat.code}
            flat={flat}
            site={offer.company?.slug ?? null}
            stay={hourly ? null : { in: offer.check_in, out: offer.check_out, guests: offer.guests }}
            back={`/o/${offer.code}`}
            nights={nights}
            locale={locale}
            first={n === 0}
            onChoose={() => {
              setChosen(flat.code)
              setLapsed(false)
              window.scrollTo(0, 0)
            }}
          />
        ))}
      </div>
    </>
  )
  const next = free > 0 && (
    <section className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
      <h2 className="font-guest-display text-2xl font-bold tracking-[-0.025em]">{t('guestOffer.next')}</h2>
      <ol className="mt-4 flex flex-col gap-4">
        {[t('guestOffer.hold'), t('guestBook.step1'), t('guestBook.step3')].map((text, k) => (
          <li key={k} className="flex items-start gap-3 text-base leading-snug">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#111114] text-sm font-bold text-white">{k + 1}</span>
            <span className="pt-1">{text}</span>
          </li>
        ))}
      </ol>
    </section>
  )

  return (
    <main style={DAY_PALETTE} className="min-h-screen pb-12 text-[#111114]">
      {wide ? (
        // A laptop: the stay and the next steps stay on the start, the flats beside them.
        <div className="grid grid-cols-[400px_minmax(0,1fr)] items-start">
          <div className="sticky top-0">
            {top}
            {ticket}
            {lapsedNote}
            {next}
          </div>
          <div>{flats}</div>
        </div>
      ) : (
        <div className="mx-auto @2xl/guest:max-w-[720px]">
          {top}
          {ticket}
          {lapsedNote}
          {flats}
          {next}
        </div>
      )}

      <footer className="px-6 pt-3 text-xs text-[#6B6B74]">{t('guest.poweredBy')}</footer>
    </main>
  )
}

function FlatCard({
  flat,
  site,
  stay,
  back,
  nights,
  locale,
  first,
  onChoose,
}: {
  flat: PublicOfferFlat
  // The company's address: the flat's page is /<site>/<code>. None, no page to open.
  site: string | null
  // The link's nights go along, and the flat's page leads back here.
  stay: { in: string; out: string; guests: number } | null
  back: string
  nights: string
  locale: string
  first: boolean
  onChoose: () => void
}) {
  const { t } = useTranslation()
  const facts = [
    flat.max_guests ? { icon: Users, text: t('guest.guests', { count: flat.max_guests }) } : null,
    flat.rooms ? { icon: LayoutGrid, text: t('guest.rooms', { count: flat.rooms }) } : null,
    flat.area_total ? { icon: Ruler, text: t('guest.area', { area: flat.area_total.toLocaleString(locale) }) } : null,
    flat.floor != null ? { icon: Building2, text: t('guest.floor', { floor: flat.floor }) } : null,
  ].filter((f): f is { icon: typeof Users; text: string } => f !== null)

  return (
    <article data-flat={flat.code} className="mx-2 my-4 rounded-[28px] bg-white p-2 pb-4">
      <div className="relative h-[210px] overflow-hidden rounded-[20px] bg-[#D9D9E0] @4xl/guest:h-[280px]">
        {flat.photo && (
          // The name is the heading below; photos past the first wait for the scroll.
          <GuestPhoto src={flat.photo} sizes="(min-width: 768px) 440px, 100vw" alt="" loading={first ? 'eager' : 'lazy'} decoding="async" className={`h-full w-full object-cover ${flat.free ? '' : 'grayscale'}`} />
        )}
        <span className={`absolute start-3 top-3 inline-flex h-8 items-center rounded-full bg-white/90 px-3 text-xs font-semibold ${flat.free ? 'text-[#17663A]' : 'text-[#111114]'}`}>
          {/* Free for the link's dates, not «now»: the offer is for those days. */}
          {flat.free ? t('guestCompany.freeForDates') : t('guestOffer.taken')}
        </span>
      </div>
      <div className="flex flex-col gap-3 px-3 pt-3">
        <h2 dir="auto" className={`font-guest-display text-2xl font-bold leading-tight tracking-[-0.025em] ${flat.free ? '' : 'text-[#6B6B74]'}`}>{flat.name}</h2>
        {(flat.complex_name || facts.length > 0) && (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-[#6B6B74]">
            {flat.complex_name && <span dir="auto">{flat.complex_name}</span>}
            {facts.map(({ icon: Icon, text }) => (
              <span key={text} className="inline-flex items-center gap-2">
                <Icon className="h-4 w-4" aria-hidden />
                {text}
              </span>
            ))}
          </p>
        )}
        {flat.free &&
          (flat.total != null ? (
            <p className="flex flex-wrap items-baseline gap-x-2 rounded-[20px] bg-[#F3F3F6] px-4 py-3">
              <span className="text-2xl font-bold tracking-[-0.03em]">{money(flat.total, locale)}</span>
              <span className="text-sm text-[#6B6B74]">{t('guestOffer.forStay', { nights })}</span>
              {flat.deposit != null && (
                <span className="ms-auto text-sm text-[#6B6B74]">{t('guestOffer.deposit', { price: money(flat.deposit, locale) })}</span>
              )}
            </p>
          ) : (
            <p className="text-sm text-[#6B6B74]">{t('guestOffer.noPrice')}</p>
          ))}
        {flat.free && (
          <div className={`mt-1 grid gap-2 ${site ? 'grid-cols-2' : ''}`}>
            {site && (
              <Link
                to="/$company/$code"
                params={{ company: site, code: flat.code }}
                search={(stay ?? {}) as never}
                state={(now) => ({ ...now, guestBack: back })}
                aria-label={`${t('guestOffer.details')}: ${flat.name}`}
                className="flex h-12 items-center justify-center rounded-full bg-[#F3F3F6] text-base font-semibold"
              >
                {t('guestOffer.details')}
              </Link>
            )}
            <button
              type="button"
              onClick={onChoose}
              aria-label={`${t('guestOffer.choose')}: ${flat.name}`}
              className="h-12 rounded-full bg-[var(--accent)] text-base font-semibold text-[var(--on-accent)]"
            >
              {t('guestOffer.choose')}
            </button>
          </div>
        )}
      </div>
    </article>
  )
}
