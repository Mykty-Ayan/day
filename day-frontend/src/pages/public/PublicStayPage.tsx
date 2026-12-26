import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { addDays, format, parseISO } from 'date-fns'
import { BedDouble, Building2, ChevronLeft, Images, KeyRound, LayoutGrid, LogIn, LogOut, MapPin, MessageCircle, Ruler, ScrollText, Share2, SquareParking, Users, X } from 'lucide-react'
import { getPublicStay, type PublicStay } from '../../api/public'
import { amenityIcon } from '../../lib/amenity-icons'
import { MASK } from '../../lib/clarity'
import { sitePath } from '../../lib/guest-links'
import { mapLinks } from '../../lib/guest-panel'
import { DEFAULT_ACCENT, amenitiesFirst, aroundPrice, bookableStay, catalogSearch, dateRange, money, nightPrice, onAccent, fromCatalogInUrl, promoFromUrl, retryNetwork, ruleItems, stayFromUrl, withPromo } from '../../lib/public-stay'
import { GuestFrame, LoadFailed, NotHere } from './GuestFrame'
import { GuestLink } from './GuestLink'
import { useAppBack } from './guest-app-hooks'
import { useWideFrame } from './frame-width'
import { BookBar, BookSheet, HeldView } from './StayBooking'
import { StayCalendar } from './StayCalendar'
import { DatesSheet } from './StayDates'
import { CARD, H2, MUTE } from './look'
import { StayHereBanner } from './StayHere'
import { MapButtons } from './MapButtons'
import { RuleList } from './HouseRules'
import { useStayQuote } from './stay-quote'
import { heldNow, keepHeld, type Held } from './held-stay'
import { useBackCloses } from './window-back'
import { NearbyList } from './NearbyList'
import { Modal } from '../../components/ui/Modal'
import { searchTitle, useDocumentTitle } from '../../hooks/useDocumentTitle'
import { GuestPhoto } from './GuestPhoto'
import { StayLoading } from './GuestSkeleton'
import { GLASS, PhotoArrows, PhotoViewer } from './PhotoViewer'
import { letGo, photoAt, turnPhoto } from './photo-strip'
import { useSticker } from './use-sticker'

// The mockup's blue when the company has no color of its own.

// About four months ahead: the server gives 120 nights at most.
const WINDOW_NIGHTS = 119
// Photos under the page, after the one on top: the flat at a glance.
// The guest lets themselves in, and reads how; the other ways are said by their name.
const SELF_CHECK_IN: Record<string, string> = { lockbox: 'guest.checkInLockbox', keypad: 'guest.checkInCode', smart_lock: 'guest.checkInCode' }
// Enough amenities to tell the flat, the rest a tap away.
const AMENITIES_SHOWN = 6
// Photos and places near the flat the same way: a few, and a button for all.
const PHOTOS_SHOWN = 4
const NEARBY_SHOWN = 4
/** A flat's page for guests, opened by its link with no sign-in: what the flat is,
 *  what a night costs and which nights are free. */
export default function PublicStayPage({ company, code }: { company: string; code: string }) {
  const sticker = useSticker(code)
  return <GuestFrame overlay wide>{(locale) => <Stay company={company} code={code} sticker={sticker} locale={locale} />}</GuestFrame>
}

function Stay({ company, code, sticker, locale }: { company: string; code: string; sticker: string | null; locale: string }) {
  const { t } = useTranslation()
  useAppBack()
  const navigate = useNavigate()
  const today = format(new Date(), 'yyyy-MM-dd')
  const until = format(addDays(new Date(), WINDOW_NIGHTS), 'yyyy-MM-dd')
  const stay = useQuery({
    queryKey: ['public-stay', code, today],
    queryFn: () => getPublicStay(code, today, until),
    retry: retryNetwork,
  })
  useDocumentTitle(searchTitle(locale, stay.data?.search_title, stay.data?.name))
  // The flat's address holds its company's: /<site>/<code>. The code is the key, so a link
  // written before the company renamed its site still opens, and moves on to today's address.
  const site = stay.data ? (stay.data.company?.slug ?? null) : undefined
  useEffect(() => {
    if (site && site !== company) void navigate({ to: '/$company/$code', params: { company: site, code }, search: true, replace: true })
  }, [site, company, code, navigate])

  return (
    <>
      {stay.isPending && <StayLoading />}
      {/* A refresh that fails later keeps the page the guest has. */}
      {stay.isError && !stay.data && (
        <LoadFailed error={stay.error} onRetry={() => void stay.refetch()} gone={{ 404: t('guest.notFound') }} page />
      )}
      {/* A company with no site has no address for its flats. */}
      {site === null && <NotHere text={t('guest.notFound')} page />}
      {stay.data && site === company && <StayView stay={stay.data} sticker={sticker} locale={locale} today={today} until={until} />}
    </>
  )
}

function StayView({ stay, sticker, locale, today, until }: { stay: PublicStay; sticker: string | null; locale: string; today: string; until: string }) {
  const { t } = useTranslation()
  const [photo, setPhoto] = useState(0)
  const cover = useRef<HTMLDivElement>(null)
  const [gallery, setGallery] = useState(false)
  const [allAmenities, setAllAmenities] = useState(false)
  // The photo open on the whole screen, by its place in the list.
  const [zoomed, setZoomed] = useState<number | null>(null)
  const [picking, setPicking] = useState(false)
  const [booking, setBooking] = useState(false)
  // Dates held from this phone outlive a reload and a look into Kaspi, until the hold's own time.
  const [held, setHeld] = useState<Held | null>(() => heldNow(stay.code))
  // The guest looks at the flat meanwhile: the hold stays a tap away.
  const [aside, setAside] = useState(false)
  useBackCloses(() => setGallery(false), gallery)
  // Opened from the company's search: its dates and guests come picked.
  const [fromSearch] = useState(() => stayFromUrl(window.location.search, today, until))
  const [{ checkIn, checkOut }, setStay] = useState<{ checkIn: string | null; checkOut: string | null }>({
    checkIn: fromSearch.checkIn,
    checkOut: fromSearch.checkOut,
  })

  // A laptop's frame: the page's parts side by side.
  const wide = useWideFrame()

  const shortDay = useMemo(() => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }), [locale])
  // The picked dates stand in the address: a reload opens the same stay, and so does the link the guest shares.
  useEffect(() => {
    const write = () => {
      // Inside the app this page renders once more at the next page's address: it must not write over it.
      if (!window.location.pathname.endsWith(`/${stay.code}`)) return
      const params = new URLSearchParams(window.location.search)
      for (const [key, value] of [['in', checkIn], ['out', checkOut]] as const)
        if (checkIn && checkOut) params.set(key, value!)
        else params.delete(key)
      const search = params.toString() && `?${params}`
      if (search !== window.location.search) window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}`)
    }
    write()
    // A window that closed gave back the entry under it, with the dates it had before.
    window.addEventListener('popstate', write)
    return () => window.removeEventListener('popstate', write)
  }, [stay.code, checkIn, checkOut])

  // Three tiles as the mockup, a number over its word: who fits, the rooms, the size;
  // beds and the floor fill in for what the flat does not say.
  const tiles = [
    stay.max_guests ? { icon: Users, value: String(stay.max_guests), label: t('guest.tileGuests', { count: stay.max_guests }) } : null,
    stay.rooms ? { icon: LayoutGrid, value: String(stay.rooms), label: t('guest.tileRooms', { count: stay.rooms }) } : null,
    stay.area_total ? { icon: Ruler, value: stay.area_total.toLocaleString(locale), label: t('guest.tileArea') } : null,
    stay.beds ? { icon: BedDouble, value: String(stay.beds), label: t('guest.tileBeds', { count: stay.beds }) } : null,
    stay.floor != null ? { icon: Building2, value: String(stay.floor), label: t('guest.tileFloor') } : null,
  ]
    .filter((tile): tile is { icon: typeof Users; value: string; label: string } => tile !== null)
    .slice(0, 3)

  const color = stay.company?.accent_color ?? DEFAULT_ACCENT
  const accent = { '--accent': color, '--on-accent': onAccent(color) } as CSSProperties
  const datesText = checkIn && checkOut ? dateRange(shortDay, parseISO(checkIn), parseISO(checkOut)) : null
  // A stay over a night the page has not seen is not offered; one longer than a page books the
  // host agrees in a chat.
  const bookable = bookableStay(stay, checkIn, checkOut)
  // A host's promo code in the address: the bar tells the price with it, as the booking sheet will.
  // The same guests the sheet opens with, and the same question: the sheet finds the answer ready.
  const [promo] = useState(() => promoFromUrl(window.location.search))
  // Came from Day's catalogue: kept from the first render, the booking carries it.
  const [fromCatalog] = useState(() => fromCatalogInUrl(window.location.search))
  // The way back is to the list the guest came from; opened by its own link, to the company's flats.
  const [cameFrom] = useState(() => listBehind(fromCatalog, catalogSearch(null, checkIn && checkOut ? { checkIn, checkOut, guests: fromSearch.guests ?? 2 } : null)))
  const guestsAsked = Math.min(fromSearch.guests ?? 2, stay.max_guests ?? 50)
  // The booking's own price, with these guests and discounts, on every step alike: here, in the dates' window and
  // in the booking's. Until it comes, or when it does not, the nights' own sum.
  const exact = useStayQuote(stay, bookable && checkIn, bookable && checkOut, guestsAsked, promo)
  const total = exact?.total ?? bookable?.total ?? 0
  const promoPrice =
    bookable && exact?.promo_code
      ? { code: exact.promo_code, total: exact.total, before: exact.total + (exact.promo_discount ?? 0), friend: exact.promo_kind === 'friend' }
      : null
  const night = nightPrice(stay)
  const nightWords = night?.from ? aroundPrice(t('guestCompany.nightFrom', { price: '|' })) : ['', t('guest.perNight')]

  if (held && !aside) {
    return (
      <main style={accent} {...MASK}>
        <HeldView {...held} stay={stay} locale={locale} onFlat={() => setAside(true)} />
      </main>
    )
  }

  // The back and share buttons, at the photos' top start; the language picker takes the top end (GuestFrame overlay).
  const corner = (
    <div className="absolute start-4 top-4 z-10 flex gap-2">
      {(cameFrom || stay.company) && (
        <GuestLink href={cameFrom ?? withPromo(`${sitePath(stay.company!.slug)}${catalogSearch(null, checkIn && checkOut ? { checkIn, checkOut, guests: guestsAsked } : null)}`, promo)} aria-label={t('guestStay.allFlats')} className={GLASS}>
          <ChevronLeft className="h-5 w-5 rtl:rotate-180" aria-hidden />
        </GuestLink>
      )}
      <ShareButton title={stay.name} />
    </div>
  )
  const complex = stay.complex_name && (
    <span dir="auto" className="inline-flex h-9 items-center gap-2 rounded-full border border-white/30 bg-black/40 px-4 text-sm font-semibold backdrop-blur-md">
      <MapPin className="h-4 w-4" aria-hidden />
      {stay.complex_name}
    </span>
  )
  const title = <h1 dir="auto" className="font-guest-display max-w-full flex-1 break-words text-[32px] font-bold leading-[1.05] tracking-[-0.035em] text-balance">{stay.name}</h1>
  const allPhotos = stay.photos.length > 1 && (
    <button type="button" onClick={() => setGallery(true)} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-[#111114]">
      <Images className="h-4 w-4" aria-hidden />
      {t('guest.photoCount', { count: stay.photos.length })}
    </button>
  )
  // On a laptop the first photos lie side by side, as a board: the big one and up to four by it.
  const board = wide && stay.photos.length > 2 ? stay.photos.slice(1, stay.photos.length > 4 ? 5 : 3) : []

  const photos =
    board.length > 0 ? (
      <section aria-label={t('guest.photos')} className={`relative m-2 grid h-[520px] grid-rows-2 gap-2 overflow-hidden rounded-[28px] ${board.length > 2 ? 'grid-cols-4' : 'grid-cols-3'}`}>
        <div className="relative col-span-2 row-span-2 bg-[#D9D9E0]">
          <button type="button" onClick={() => setZoomed(0)} className="h-full w-full">
            <GuestPhoto src={stay.photos[0]} sizes="(min-width: 768px) 620px, 100vw" alt={t('guest.photoOf', { n: 1, total: stay.photos.length })} loading="eager" fetchPriority="high" decoding="async" className="h-full w-full object-cover" />
          </button>
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,.25),rgba(0,0,0,0)_25%,rgba(0,0,0,0)_50%,rgba(0,0,0,.6))]" aria-hidden />
          {corner}
          <div className="absolute inset-x-4 bottom-4 z-10 text-white">
            {complex}
            <div className="mt-3">{title}</div>
          </div>
        </div>
        {board.map((url, n) => (
          <button key={url} type="button" onClick={() => setZoomed(n + 1)} className="h-full w-full bg-[#D9D9E0]">
            <GuestPhoto src={url} sizes="(min-width: 768px) 310px, 50vw" alt={t('guest.photoOf', { n: n + 2, total: stay.photos.length })} decoding="async" className="h-full w-full object-cover" />
          </button>
        ))}
        <div className="absolute bottom-4 end-4 z-10">{allPhotos}</div>
      </section>
    ) : (
      // The flat in a rounded frame, its name over the photo, as the approved mockup (28.10).
      // With no photo yet, a dark frame carries the name.
      <section
        aria-label={t('guest.photos')}
        className={`relative m-2 overflow-hidden rounded-[28px] ${stay.photos.length > 0 ? 'h-[480px] bg-[#D9D9E0] @4xl/guest:h-[520px]' : 'h-[300px] bg-[#111114]'}`}
      >
        {stay.photos.length > 0 && (
          <div
            ref={cover}
            className="flex h-full w-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]"
            // Right to left, the scroll runs below zero.
            onScroll={(e) => setPhoto(photoAt(e.currentTarget))}
            {...letGo}
          >
            {stay.photos.map((url, n) => (
              // Each photo stops the scroll: a fast swipe turns one, not three or four.
              <button key={url} type="button" data-photo onClick={() => setZoomed(n)} className="h-full w-full flex-none snap-center [scroll-snap-stop:always]">
                <GuestPhoto src={url} sizes="(min-width: 1240px) 1240px, 100vw" alt={t('guest.photoOf', { n: n + 1, total: stay.photos.length })} loading={n === 0 ? 'eager' : 'lazy'} fetchPriority={n === 0 ? 'high' : 'auto'} decoding="async" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        )}
        {stay.photos.length > 0 && (
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,.25),rgba(0,0,0,0)_25%,rgba(0,0,0,0)_50%,rgba(0,0,0,.6))]" aria-hidden />
        )}
        {corner}
        <div className="absolute inset-x-4 bottom-4 z-10 text-white">
          {complex}
          {/* The name keeps its longest word whole: where that word and the button do not
              fit side by side, the button goes to the line below instead of over the word. */}
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
            {title}
            {allPhotos}
          </div>
        </div>
        {stay.photos.length > 1 && (
          <>
            <PhotoArrows at={photo} total={stay.photos.length} onTurn={(by) => turnPhoto(cover.current, by)} prev={t('guest.photoPrev')} next={t('guest.photoNext')} />
            <span dir="ltr" className="sr-only" aria-live="polite">{photo + 1} / {stay.photos.length}</span>
          </>
        )}
      </section>
    )

  const price = stay.prices.night != null && (
    <section aria-label={t('guest.price')} className="mx-2 my-2 flex flex-col gap-1 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
      <div className="flex flex-wrap items-baseline gap-x-2">
        {nightWords[0] && <span className={`text-base ${MUTE}`}>{nightWords[0]}</span>}
        <span className="text-[32px] font-bold tracking-[-0.03em]">{money(night?.price ?? stay.prices.night, locale)}</span>
        <span className={`text-base ${MUTE}`}>{nightWords[1]}</span>
      </div>
      {stay.min_nights != null && stay.min_nights > 1 && (
        <span className={`text-sm ${MUTE}`}>{t('guest.minNights', { count: stay.min_nights })}</span>
      )}
      {/* The price is for so many guests: a family of four reads here what the fourth one adds. */}
      {stay.prices.base_guests != null && stay.prices.extra_guest != null && (
        <span className={`inline-block text-sm first-letter:uppercase ${MUTE}`}>
          {t('guest.extraGuest', { guests: t('guest.guests', { count: stay.prices.base_guests }), price: money(stay.prices.extra_guest, locale) })}
        </span>
      )}
      {stay.prices.deposit != null && (
        <span className={`text-sm ${MUTE}`}>{t('guest.deposit', { price: money(stay.prices.deposit, locale) })}</span>
      )}
    </section>
  )

  const facts = tiles.length > 0 && (
    <ul className="mx-2 my-2 grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(80px, 1fr))' }}>
      {tiles.map(({ icon: Icon, value, label }) => (
        <li key={label} className="flex flex-col gap-3 rounded-[28px] bg-white px-4 py-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#111114] text-white">
            <Icon className="h-5 w-5" aria-hidden />
          </span>
          <span className="flex flex-col">
            <b className="text-2xl leading-tight tracking-[-0.02em]">{value}</b>
            <span className={`text-sm ${MUTE}`}>{label}</span>
          </span>
        </li>
      ))}
    </ul>
  )

  // The next photos, right after the dates: the flat is chosen by them. Each keeps its place before it
  // loads, so the page does not grow under the guest's finger. A laptop has five on top already.
  const more = wide ? [] : stay.photos.slice(1, 1 + PHOTOS_SHOWN)
  const photoBoard = more.length > 0 && (
    <div data-testid="photo-board" className="mx-2 my-4">
      <div className="grid grid-cols-2 gap-2">
        {more.map((url, n) => (
          <button key={url} type="button" onClick={() => setZoomed(n + 1)} className="aspect-[4/5] w-full overflow-hidden rounded-[20px] bg-[#D9D9E0]">
            <GuestPhoto src={url} sizes="(min-width: 768px) 400px, 50vw" alt={t('guest.photoOf', { n: n + 2, total: stay.photos.length })} loading="lazy" decoding="async" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      {stay.photos.length > more.length + 1 && (
        <button type="button" onClick={() => setGallery(true)} className="mt-2 h-12 w-full rounded-full bg-white text-base font-semibold">
          {t('guest.allPhotos', { count: stay.photos.length })}
        </button>
      )}
    </div>
  )

  const calendar = stay.nights.length > 0 && (
    <StayCalendar
      nights={stay.nights}
      today={today}
      locale={locale}
      range={{ checkIn, checkOut }}
      onRange={setStay}
      minNights={stay.min_nights}
      deposit={stay.prices.deposit}
      checkInHour={stay.check_in_hour}
      checkOutHour={stay.check_out_hour}
      byNight={stay.prices.night != null}
      total={exact?.total}
      guests={guestsAsked}
    />
  )

  const details = (
    <>
      {stay.amenities.length > 0 && (
        <section className={`${CARD} guest-rise`}>
          <h2 className={H2}>{t('guest.amenities')}</h2>
          <ul className="mt-4 grid grid-cols-2 gap-2 @4xl/guest:grid-cols-3">
            {(allAmenities ? amenitiesFirst(stay.amenities) : amenitiesFirst(stay.amenities).slice(0, AMENITIES_SHOWN)).map((a) => {
              const Icon = amenityIcon(a.name, a.category)
              return (
                // On a phone the icon stands over the words: beside it «Кондиционер» does not fit a 360px screen.
                <li key={a.name} className="flex flex-col gap-3 rounded-[20px] bg-[#F3F3F6] p-3 text-sm font-medium leading-tight @2xl/guest:flex-row @2xl/guest:items-center">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white">
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{a.name}</span>
                </li>
              )
            })}
          </ul>
          {!allAmenities && stay.amenities.length > AMENITIES_SHOWN && (
            <button type="button" onClick={() => setAllAmenities(true)} className="mt-3 h-12 w-full rounded-full bg-[#F3F3F6] text-sm font-semibold">
              {t('guest.allAmenities', { count: stay.amenities.length })}
            </button>
          )}
        </section>
      )}

      {stay.description && (
        <section className={`${CARD} guest-rise flex flex-col gap-4`}>
          <h2 className={H2}>{t('guest.about')}</h2>
          <LongText text={stay.description} />
        </section>
      )}

      <section className={`${CARD} guest-rise flex flex-col gap-4`}>
        <h2 className={H2}>{t('guest.location')}</h2>
        {stay.complex_name && (
          <span dir="auto" className="inline-flex h-9 w-fit items-center gap-2 rounded-full bg-[#F3F3F6] px-4 text-sm font-semibold">
            <MapPin className="h-4 w-4" aria-hidden />
            {stay.complex_name}
          </span>
        )}
        <p className={`text-sm ${MUTE}`}>{t(stay.prices.deposit != null ? 'guest.addressAfter' : 'guest.addressAfterConfirm')}</p>
        {stay.parking && (
          <p dir="auto" className="flex items-start gap-2 text-base">
            <SquareParking className="mt-1 h-5 w-5 shrink-0" aria-hidden />
            <span>
              <span className="font-semibold">{t('guest.parking')}</span> {stay.parking}
            </span>
          </p>
        )}
        {/* The complex by its name on the guest's map: the street and the flat stay for the booking page. */}
        {stay.complex_name && (
          <MapButtons links={mapLinks({ address: stay.complex_name })} />
        )}
        {!!stay.nearby?.length && <NearbyList places={stay.nearby} shown={NEARBY_SHOWN} />}
      </section>

      {(stay.rental_mode !== 'hourly' || stay.check_in_method || stay.house_rules) && (
        <section className={`${CARD} guest-rise flex flex-col gap-4`}>
          <h2 className={H2}>{t('guest.rules')}</h2>
          {stay.rental_mode !== 'hourly' && (stay.check_in_hour != null || stay.check_out_hour != null) && (
            <ul className="grid grid-cols-2 gap-2">
              {stay.check_in_hour != null && (
                <li className="flex items-center gap-2 text-sm">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]"><LogIn className="h-5 w-5 rtl:rotate-180" aria-hidden /></span>
                  {t('guest.checkIn')} {t('guest.from', { hour: stay.check_in_hour })}
                </li>
              )}
              {stay.check_out_hour != null && (
                <li className="flex items-center gap-2 text-sm">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]"><LogOut className="h-5 w-5 rtl:rotate-180" aria-hidden /></span>
                  {t('guest.checkOut')} {t('guest.until', { hour: stay.check_out_hour })}
                </li>
              )}
            </ul>
          )}
          {stay.check_in_method && (
            <p className="flex items-center gap-3 text-sm">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]">
                <KeyRound className="h-5 w-5" aria-hidden />
              </span>
              <span>
                {t(SELF_CHECK_IN[stay.check_in_method] ?? `properties.checkInMethod.${stay.check_in_method}`)}
              </span>
            </p>
          )}
          {stay.house_rules && ruleItems(stay.house_rules) ? (
            <RuleList text={stay.house_rules} />
          ) : stay.house_rules ? (
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]"><ScrollText className="h-5 w-5" aria-hidden /></span>
              <div className="flex min-w-0 flex-col gap-1 pt-2 text-sm">
                <LongText text={stay.house_rules} />
              </div>
            </div>
          ) : null}
        </section>
      )}

      {stay.company?.whatsapp && (
        <a
          href={`https://wa.me/${stay.company.whatsapp}?text=${encodeURIComponent(t('guestStay.askText', { flat: stay.name, code: stay.code, dates: datesText ? ` — ${datesText}` : '' }))}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mx-2 my-4 flex min-h-12 items-center justify-center gap-2 rounded-full bg-white px-4 py-2 text-center text-base font-semibold leading-tight"
        >
          <MessageCircle className="h-5 w-5 shrink-0" aria-hidden />
          {t('guestStay.ask')}
        </a>
      )}
    </>
  )

  // Always on screen, as the mockup: the price, then the stay picked; booking needs the company's site.
  // On a laptop it sits under the calendar in the side column instead of floating.
  const bookBar = (
    <BookBar
      stay={stay}
      locale={locale}
      quote={bookable && { ...bookable, total }}
      night={night}
      promo={promoPrice}
      dates={datesText}
      canPickDates={stay.nights.length > 0}
      onPickDates={() => setPicking(true)}
      onBook={stay.company ? () => setBooking(true) : null}
      inline={wide}
    />
  )

  return (
    <main style={accent} className={`min-h-screen bg-[#EDEDF2] text-[#111114] ${wide ? 'pb-12' : 'pb-28'}`}>
      {/* A phone's column; on a tablet a wider one; on a laptop the page's whole width. */}
      <div className="mx-auto max-w-[480px] @2xl/guest:max-w-[720px] @4xl/guest:max-w-none">
        {photos}

        {held?.booking.expires_at && (
          <button
            type="button"
            onClick={() => {
              setAside(false)
              window.scrollTo(0, 0)
            }}
            className="mx-2 my-2 flex min-h-14 w-[calc(100%-16px)] items-center justify-between gap-3 rounded-[28px] bg-[#111114] px-4 py-3 text-start text-base font-semibold text-white"
          >
            {t('guestBook.heldUntil', { time: new Date(held.booking.expires_at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) })}
            <span className="shrink-0 underline underline-offset-4">{t('guestOffer.details')}</span>
          </button>
        )}

        {/* Opened from a tag or a QR code in the flat: the guest staying now opens their booking. */}
        {sticker && <StayHereBanner code={stay.code} sticker={sticker} whatsapp={stay.company?.whatsapp ?? null} />}

        {wide ? (
          // A laptop: the flat on the start; the price, the dates and the step stay by it as the guest reads.
          <div className="grid grid-cols-[minmax(0,1fr)_440px] items-start">
            <div>
              {facts}
              {details}
            </div>
            {/* The step right under the dates, to stay on a short laptop screen; the price is on the
                bar too, so its card with the deposit comes last. */}
            <aside className="sticky top-0">
              {calendar}
              {bookBar}
              {price}
            </aside>
          </div>
        ) : (
          <>
            {price}
            {facts}
            {calendar}
            {photoBoard}
            {details}
          </>
        )}

        <footer className={`px-6 pb-6 pt-4 text-xs ${MUTE}`}>{t('guest.poweredBy')}</footer>
      </div>

      {!wide && bookBar}
      {booking && bookable && checkIn && checkOut && (
        <BookSheet
          stay={stay}
          locale={locale}
          checkIn={checkIn}
          checkOut={checkOut}
          total={total}
          guests={fromSearch.guests}
          promo={promo}
          fromCatalog={fromCatalog}
          onChangeDates={() => setPicking(true)}
          onClose={() => setBooking(false)}
          onBooked={(made, services) => {
            setBooking(false)
            const now = { booking: made, services, checkIn, checkOut }
            keepHeld(stay.code, now)
            setHeld(now)
            window.scrollTo(0, 0)
          }}
        />
      )}
      {/* After the booking sheet, so over it: «Изменить даты» there opens the dates on top. */}
      {picking && (
        <DatesSheet
          stay={stay}
          locale={locale}
          today={today}
          range={{ checkIn, checkOut }}
          guests={guestsAsked}
          promo={promo}
          onClose={() => setPicking(false)}
          onPicked={(range) => {
            setStay(range)
            setPicking(false)
            setBooking(true)
          }}
        />
      )}
      {gallery && (
        <Modal label={t('guest.photos')} onClose={() => setGallery(false)} className="fixed inset-0 z-overlay overflow-y-auto bg-white">
          <div className="sticky top-0 z-10 flex items-center justify-between bg-white/90 px-4 py-2 backdrop-blur">
            <span className="text-base font-bold">{t('guest.allPhotos', { count: stay.photos.length })}</span>
            <button type="button" autoFocus onClick={() => setGallery(false)} aria-label={t('guest.close')} className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F3F3F6]">
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          {/* Each photo at its own shape, two columns: the flat at a glance, as a board of pins. */}
          <div className="columns-2 gap-2 px-2 pb-8 sm:columns-3">
            {stay.photos.map((url, n) => (
              <button key={url} type="button" onClick={() => setZoomed(n)} className="mb-2 block w-full break-inside-avoid overflow-hidden rounded-[20px] bg-[#F3F3F6]">
                <GuestPhoto src={url} sizes="(min-width: 640px) 33vw, 50vw" alt={t('guest.photoOf', { n: n + 1, total: stay.photos.length })} loading="lazy" decoding="async" className="w-full" />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {zoomed !== null && <PhotoViewer photos={stay.photos.map((url) => ({ url }))} at={zoomed} onAt={setZoomed} onClose={() => setZoomed(null)} />}
    </main>
  )
}

// Long owner's text (about, rules): a few lines, the rest a tap away.
const CLAMP_CHARS = 280

function LongText({ text }: { text: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const long = text.length > CLAMP_CHARS
  return (
    <>
      <p dir="auto" className={`whitespace-pre-line text-base leading-[1.55] text-[#2A2A30] ${long && !open ? 'line-clamp-4' : ''}`}>
        {text}
      </p>
      {long && (
        <button type="button" onClick={() => setOpen((o) => !o)} className="h-11 self-start text-base font-semibold underline underline-offset-4">
          {open ? t('guest.showLess') : t('guest.readMore')}
        </button>
      )}
    </>
  )
}

/** The list a guest came to the flat from: a personal link's flats (kept in the entry's state by that page), or
 *  Day's catalogue with its city and dates; `search`: the catalogue's dates when its own address is not known. */
function listBehind(catalog: boolean, search: string): string | null {
  const offer: unknown = window.history.state?.guestBack
  if (typeof offer === 'string' && offer.startsWith('/o/')) return offer
  if (!catalog) return null
  try {
    const from = new URL(document.referrer)
    if (from.origin === window.location.origin && from.pathname !== window.location.pathname) return `${from.pathname}${from.search}`
  } catch {
    // No referrer: the catalogue's first page.
  }
  return `/${search}`
}

// The flat's own link with the picked dates, never the one from a tag in the flat (?nfc): a friend gets the listing.
function ShareButton({ title }: { title: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  async function share() {
    const { checkIn, checkOut } = stayFromUrl(window.location.search, '', '9999')
    const url = `${window.location.origin}${window.location.pathname}${checkIn && checkOut ? `?in=${checkIn}&out=${checkOut}` : ''}`
    try {
      if (navigator.share) {
        await navigator.share({ title, url })
        return
      }
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // The guest closed the share sheet, or the browser refused: nothing to undo.
    }
  }
  return (
    <>
      <button type="button" onClick={() => void share()} aria-label={t('guest.share')} className={GLASS}>
        <Share2 className="h-5 w-5" aria-hidden />
      </button>
      {copied && (
        <span role="status" className="fixed inset-x-0 top-4 z-overlay mx-auto w-fit rounded-full bg-[#111114] px-4 py-2 text-sm font-semibold text-white shadow-lg">
          {t('guest.linkCopied')}
        </span>
      )}
    </>
  )
}
