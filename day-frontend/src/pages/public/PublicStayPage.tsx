import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { addDays, format, parseISO } from 'date-fns'
import { BedDouble, Building2, ChevronLeft, ChevronRight, CigaretteOff, Images, KeyRound, LayoutGrid, LogIn, LogOut, Map as MapIcon, MapPin, MapPinned, Moon, Navigation, PartyPopper, PawPrint, Ruler, ScrollText, Share2, SquareParking, Users, X } from 'lucide-react'
import { getPublicStay, getStayQuote, type PublicOfferBooking, type PublicStay } from '../../api/public'
import { amenityIcon } from '../../lib/amenity-icons'
import { MASK } from '../../lib/clarity'
import { sitePath } from '../../lib/guest-links'
import { DEFAULT_ACCENT, amenitiesFirst, ruleItems, type RuleKind, SITE_MAX_NIGHTS, money, onAccent, fromCatalogInUrl, openedInFlat, promoFromUrl, retryNetwork, stayFromUrl, stayQuote, withPromo } from '../../lib/public-stay'
import { GuestFrame, LoadFailed } from './GuestFrame'
import { GuestLink } from './GuestLink'
import { useAppBack } from './guest-app-hooks'
import { useWideFrame } from './frame-width'
import { BookBar, BookSheet, HeldView } from './StayBooking'
import { StayCalendar } from './StayCalendar'
import { StayHereBanner } from './StayHere'
import { NearbyList } from './NearbyList'
import { Modal } from '../../components/ui/Modal'
import { useSwipeDownToClose } from '../../hooks/useSwipeDownToClose'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { GuestPhoto } from './GuestPhoto'

// The mockup's blue when the company has no color of its own.

// About four months ahead: the server gives 120 nights at most.
const WINDOW_NIGHTS = 119
// Photos under the page, after the one on top: the flat at a glance.
// The guest does it themselves: no lock and no code to send.
const SELF_CHECK_IN = ['lockbox', 'keypad', 'smart_lock']
// Enough amenities to tell the flat, the rest a tap away.
const AMENITIES_SHOWN = 6
const RULE_ICONS: Record<RuleKind, typeof ScrollText> = { smoke: CigaretteOff, quiet: Moon, pets: PawPrint, party: PartyPopper, other: ScrollText }
// The approved guest mockup (28.10): white cards on a light grey page.
const CARD = 'm-2 rounded-[28px] bg-white p-5'
const H2 = 'font-guest-display text-[22px] font-bold tracking-[-0.025em]'
const MUTE = 'text-[#6B6B74]'
// A round button over the photo, glass on whatever the photo is.
const GLASS = 'flex h-11 w-11 items-center justify-center rounded-full border border-white/30 bg-white/20 text-white backdrop-blur-md'
// Arrows over the photos only where there is a mouse: a phone turns them by a swipe.
const ARROW = `${GLASS} absolute top-1/2 z-10 hidden -translate-y-1/2 [@media(hover:hover)]:flex`

/** Turns a strip of photos by one, either way; right to left, the scroll runs below zero.
 *  To the photo by its place, not by a step: a step taken while the last one still
 *  slides would stop at the photo it is passing (each photo stops the scroll). The photo
 *  it slides to is kept on the strip, so quick presses each count, until the guest
 *  takes the strip in hand (`letGo`). */
function turnPhoto(strip: HTMLElement | null, by: 1 | -1) {
  if (!strip) return
  const rtl = getComputedStyle(strip).direction === 'rtl'
  const now = Math.round(Math.abs(strip.scrollLeft) / strip.clientWidth)
  const from = strip.dataset.turning === undefined ? now : Number(strip.dataset.turning)
  const to = Math.min(Math.max(from + by, 0), strip.children.length - 1)
  strip.dataset.turning = String(to)
  strip.scrollTo({ left: to * strip.clientWidth * (rtl ? -1 : 1), behavior: 'smooth' })
}

/** The guest swipes or scrolls the strip: a turn kept on it is over. */
const letGo = { onPointerDown: forget, onTouchStart: forget, onWheel: forget }
function forget(e: { currentTarget: HTMLElement }) {
  delete e.currentTarget.dataset.turning
}

/** The photo a strip shows, as it scrolls; there, a turn is over. */
function photoAt(strip: HTMLElement): number {
  const at = Math.round(Math.abs(strip.scrollLeft) / strip.clientWidth)
  if (strip.dataset.turning === String(at) && Math.abs(Math.abs(strip.scrollLeft) - at * strip.clientWidth) < 2) delete strip.dataset.turning
  return at
}

/** The previous and the next photo of a strip, over its middle; none past the ends. */
function PhotoArrows({ at, total, onTurn, prev, next }: { at: number; total: number; onTurn: (by: 1 | -1) => void; prev: string; next: string }) {
  return (
    <>
      {at > 0 && (
        <button type="button" onClick={() => onTurn(-1)} aria-label={prev} className={`${ARROW} start-3`}>
          <ChevronLeft className="h-5 w-5 rtl:rotate-180" aria-hidden />
        </button>
      )}
      {at < total - 1 && (
        <button type="button" onClick={() => onTurn(1)} aria-label={next} className={`${ARROW} end-3`}>
          <ChevronRight className="h-5 w-5 rtl:rotate-180" aria-hidden />
        </button>
      )}
    </>
  )
}

/** A flat's page for guests, opened by its link with no sign-in: what the flat is,
 *  what a night costs and which nights are free. */
export default function PublicStayPage({ company, code }: { company: string; code: string }) {
  return <GuestFrame overlay wide>{(locale) => <Stay company={company} code={code} locale={locale} />}</GuestFrame>
}

function Stay({ company, code, locale }: { company: string; code: string; locale: string }) {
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
  useDocumentTitle(stay.data?.name)
  // The flat's address holds its company's: /<site>/<code>. The code is the key, so a link
  // written before the company renamed its site still opens, and moves on to today's address.
  const site = stay.data ? (stay.data.company?.slug ?? null) : undefined
  useEffect(() => {
    if (site && site !== company) void navigate({ to: '/$company/$code', params: { company: site, code }, search: true, replace: true })
  }, [site, company, code, navigate])

  return (
    <>
      {stay.isPending && <p className="p-6 text-sm text-[#6B6B74]">{t('guest.loading')}</p>}
      {/* A refresh that fails later keeps the page the guest has. */}
      {stay.isError && !stay.data && (
        <LoadFailed error={stay.error} onRetry={() => void stay.refetch()} gone={{ 404: t('guest.notFound') }} />
      )}
      {/* A company with no site has no address for its flats. */}
      {site === null && <p className="p-6 text-base text-[#2A2A30]">{t('guest.notFound')}</p>}
      {stay.data && site === company && <StayView stay={stay.data} locale={locale} today={today} until={until} />}
    </>
  )
}

function StayView({ stay, locale, today, until }: { stay: PublicStay; locale: string; today: string; until: string }) {
  const { t } = useTranslation()
  const [photo, setPhoto] = useState(0)
  const cover = useRef<HTMLDivElement>(null)
  const viewer = useRef<HTMLDivElement | null>(null)
  const [gallery, setGallery] = useState(false)
  const [allAmenities, setAllAmenities] = useState(false)
  // The photo open on the whole screen, by its place in the list.
  const [zoomed, setZoomed] = useState<number | null>(null)
  const { dialog: swipeDialog, body: swipeBody, touchAction } = useSwipeDownToClose(() => setZoomed(null))
  const [booking, setBooking] = useState(false)
  const [held, setHeld] = useState<{ booking: PublicOfferBooking; services: number } | null>(null)
  // Opened from the company's search: its dates and guests come picked.
  const [fromSearch] = useState(() => stayFromUrl(window.location.search, today, until))
  const [{ checkIn, checkOut }, setStay] = useState<{ checkIn: string | null; checkOut: string | null }>({
    checkIn: fromSearch.checkIn,
    checkOut: fromSearch.checkOut,
  })

  // A laptop's frame: the page's parts side by side.
  const wide = useWideFrame()
  const quote = checkIn && checkOut ? stayQuote(stay.nights, checkIn, checkOut) : null

  const shortDay = useMemo(() => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }), [locale])
  const short = !quote || stay.min_nights == null || quote.count >= stay.min_nights ? null : stay.min_nights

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
  const datesText = checkIn && checkOut ? `${shortDay.format(parseISO(checkIn))} – ${shortDay.format(parseISO(checkOut))}` : null
  // Every night free as loaded: a stay over a night the page has not seen is not offered.
  // Longer than a page books: the host agrees it in a chat.
  const long = quote != null && quote.count > SITE_MAX_NIGHTS
  const bookable = quote && quote.free && short == null && !long ? quote : null
  // A host's promo code in the address: the bar tells the price with it, as the booking sheet will.
  // The same guests the sheet opens with, and the same question: the sheet finds the answer ready.
  const [promo] = useState(() => promoFromUrl(window.location.search))
  // Came from Day's catalogue: kept from the first render, the booking carries it. The back link
  // leads to the company's own site and does not.
  const [fromCatalog] = useState(() => fromCatalogInUrl(window.location.search))
  const guestsAsked = Math.min(fromSearch.guests ?? 2, stay.max_guests ?? 50)
  const promoQuote = useQuery({
    queryKey: ['stay-quote', stay.code, checkIn, checkOut, guestsAsked, promo],
    queryFn: () => getStayQuote(stay.code, checkIn!, checkOut!, guestsAsked, promo),
    enabled: Boolean(promo && bookable && stay.company),
    retry: 1,
  })
  const promoPrice =
    bookable && promoQuote.data?.promo_code
      ? {
          code: promoQuote.data.promo_code,
          total: promoQuote.data.total,
          before: promoQuote.data.total + (promoQuote.data.promo_discount ?? 0),
          friend: promoQuote.data.promo_kind === 'friend',
        }
      : null

  if (held) {
    return (
      <main style={accent} {...MASK}>
        <HeldView {...held} locale={locale} />
      </main>
    )
  }

  // The back and share buttons, at the photos' top start; the language picker takes the top end (GuestFrame overlay).
  const corner = (
    <div className="absolute start-3.5 top-3.5 z-10 flex gap-2">
      {stay.company && (
        <GuestLink href={withPromo(sitePath(stay.company.slug), promo)} aria-label={t('guestStay.allFlats')} className={GLASS}>
          <ChevronLeft className="h-5 w-5 rtl:rotate-180" aria-hidden />
        </GuestLink>
      )}
      <ShareButton title={stay.name} />
    </div>
  )
  const complex = stay.complex_name && (
    <span dir="auto" className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/30 bg-white/20 px-3.5 text-sm font-semibold backdrop-blur-md">
      <MapPin className="h-4 w-4" aria-hidden />
      {stay.complex_name}
    </span>
  )
  const title = <h1 dir="auto" className="font-guest-display max-w-full flex-1 break-words text-[36px] font-bold leading-[1.02] tracking-[-0.035em]">{stay.name}</h1>
  const allPhotos = stay.photos.length > 1 && (
    <button type="button" onClick={() => setGallery(true)} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-semibold text-[#111114]">
      <Images className="h-4 w-4" aria-hidden />
      {t('guest.photoCount', { count: stay.photos.length })}
    </button>
  )
  // On a laptop the first photos lie side by side, as a board: the big one and up to four by it.
  const board = wide && stay.photos.length > 2 ? stay.photos.slice(1, stay.photos.length > 4 ? 5 : 3) : []

  const photos =
    board.length > 0 ? (
      <section aria-label={t('guest.photos')} className={`relative m-2 grid h-[520px] grid-rows-2 gap-2 overflow-hidden rounded-[34px] ${board.length > 2 ? 'grid-cols-4' : 'grid-cols-3'}`}>
        <div className="relative col-span-2 row-span-2 bg-[#D9D9E0]">
          <button type="button" onClick={() => setZoomed(0)} className="h-full w-full">
            <GuestPhoto src={stay.photos[0]} sizes="(min-width: 768px) 620px, 100vw" alt={t('guest.photoOf', { n: 1, total: stay.photos.length })} loading="eager" fetchPriority="high" decoding="async" className="h-full w-full object-cover" />
          </button>
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,.25),rgba(0,0,0,0)_25%,rgba(0,0,0,0)_50%,rgba(0,0,0,.6))]" aria-hidden />
          {corner}
          <div className="absolute inset-x-5 bottom-5 z-10 text-white">
            {complex}
            <div className="mt-3">{title}</div>
          </div>
        </div>
        {board.map((url, n) => (
          <button key={url} type="button" onClick={() => setZoomed(n + 1)} className="h-full w-full bg-[#D9D9E0]">
            <GuestPhoto src={url} sizes="(min-width: 768px) 310px, 50vw" alt={t('guest.photoOf', { n: n + 2, total: stay.photos.length })} decoding="async" className="h-full w-full object-cover" />
          </button>
        ))}
        <div className="absolute bottom-5 end-5 z-10">{allPhotos}</div>
      </section>
    ) : (
      // The flat in a rounded frame, its name over the photo, as the approved mockup (28.10).
      // With no photo yet, a dark frame carries the name.
      <section
        aria-label={t('guest.photos')}
        className={`relative m-2 overflow-hidden rounded-[34px] ${stay.photos.length > 0 ? 'h-[480px] bg-[#D9D9E0] @4xl/guest:h-[520px]' : 'h-[300px] bg-[#111114]'}`}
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
        <div className="absolute inset-x-5 bottom-5 z-10 text-white">
          {complex}
          {/* The name keeps its longest word whole: where that word and the button do not
              fit side by side, the button goes to the line below instead of over the word. */}
          <div className="mt-3 flex flex-wrap items-end justify-between gap-2.5">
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
    <section aria-label={t('guest.price')} className={`${CARD} flex flex-col gap-1`}>
      <div className="flex items-baseline gap-1.5">
        <span className="text-[30px] font-bold tracking-[-0.03em]">{money(stay.prices.night, locale)}</span>
        <span className={`text-base ${MUTE}`}>{t('guest.perNight')}</span>
      </div>
      {stay.min_nights != null && stay.min_nights > 1 && (
        <span className={`text-sm ${MUTE}`}>{t('guest.minNights', { count: stay.min_nights })}</span>
      )}
      {stay.prices.deposit != null && (
        <span className={`text-sm ${MUTE}`}>{t('guest.deposit', { price: money(stay.prices.deposit, locale) })}</span>
      )}
    </section>
  )

  const facts = tiles.length > 0 && (
    <ul className="m-2 grid gap-2" style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>
      {tiles.map(({ icon: Icon, value, label }) => (
        <li key={label} className="flex flex-col gap-3 rounded-[24px] bg-white px-3.5 py-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#111114] text-white">
            <Icon className="h-[18px] w-[18px]" aria-hidden />
          </span>
          <span className="flex flex-col">
            <b className="text-[22px] leading-tight tracking-[-0.02em]">{value}</b>
            <span className={`text-[13px] ${MUTE}`}>{label}</span>
          </span>
        </li>
      ))}
    </ul>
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
    />
  )

  const details = (
    <>
      {stay.amenities.length > 0 && (
        <section className={CARD}>
          <h2 className={H2}>{t('guest.amenities')}</h2>
          <ul className="mt-3.5 grid grid-cols-2 gap-2 @4xl/guest:grid-cols-3">
            {(allAmenities ? amenitiesFirst(stay.amenities) : amenitiesFirst(stay.amenities).slice(0, AMENITIES_SHOWN)).map((a) => {
              const Icon = amenityIcon(a.name, a.category)
              return (
                <li key={a.name} className="flex items-center gap-2.5 rounded-[20px] bg-[#F3F3F6] p-3.5 text-sm font-medium leading-tight">
                  <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-white">
                    <Icon className="h-[17px] w-[17px]" aria-hidden />
                  </span>
                  <span dir="auto">{a.name}</span>
                </li>
              )
            })}
          </ul>
          {!allAmenities && stay.amenities.length > AMENITIES_SHOWN && (
            <button type="button" onClick={() => setAllAmenities(true)} className="mt-2.5 h-12 w-full rounded-full bg-[#F3F3F6] text-sm font-semibold">
              {t('guest.allAmenities', { count: stay.amenities.length })}
            </button>
          )}
        </section>
      )}

      {stay.description && (
        <section className={`${CARD} flex flex-col gap-2`}>
          <h2 className={H2}>{t('guest.about')}</h2>
          <LongText text={stay.description} />
        </section>
      )}

      <section className={`${CARD} flex flex-col gap-3`}>
        <h2 className={H2}>{t('guest.location')}</h2>
        {stay.complex_name && (
          <span dir="auto" className="inline-flex h-9 w-fit items-center gap-1.5 rounded-full bg-[#F3F3F6] px-3.5 text-sm font-semibold">
            <MapPin className="h-4 w-4" aria-hidden />
            {stay.complex_name}
          </span>
        )}
        <p className={`text-sm ${MUTE}`}>{t('guest.addressAfter')}</p>
        {stay.parking && (
          <p dir="auto" className="flex items-start gap-2 text-[15px]">
            <SquareParking className="mt-0.5 h-[18px] w-[18px] shrink-0" aria-hidden />
            <span>
              <span className="font-semibold">{t('guest.parking')}</span> {stay.parking}
            </span>
          </p>
        )}
        {/* The complex by its name on the guest's map: the street and the flat stay for the booking page. */}
        {stay.complex_name && (
          <div className="grid grid-cols-3 gap-2">
            {[
              { icon: Navigation, label: t('guest.map2gis'), href: `https://2gis.kz/search/${encodeURIComponent(stay.complex_name)}` },
              { icon: MapIcon, label: t('guest.mapYandex'), href: `https://yandex.kz/maps/?text=${encodeURIComponent(stay.complex_name)}` },
              { icon: MapPinned, label: t('guest.mapGoogle'), href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(stay.complex_name)}` },
            ].map(({ icon: Icon, label, href }) => (
              <a key={label} href={href} target="_blank" rel="noopener noreferrer" className="flex h-[46px] items-center justify-center gap-1.5 rounded-full bg-[#F3F3F6] text-sm font-semibold">
                <Icon className="h-4 w-4" aria-hidden />
                {label}
              </a>
            ))}
          </div>
        )}
        {!!stay.nearby?.length && <NearbyList places={stay.nearby} />}
      </section>

      {(stay.rental_mode !== 'hourly' || stay.check_in_method || stay.house_rules) && (
        <section className={`${CARD} flex flex-col gap-3.5`}>
          <h2 className={H2}>{t('guest.rules')}</h2>
          {stay.rental_mode !== 'hourly' && (stay.check_in_hour != null || stay.check_out_hour != null) && (
            <ul className="grid grid-cols-2 gap-2">
              {stay.check_in_hour != null && (
                <li className="flex items-center gap-2.5 text-sm">
                  <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]"><LogIn className="h-[17px] w-[17px] rtl:rotate-180" aria-hidden /></span>
                  {t('guest.checkIn')} {t('guest.from', { hour: stay.check_in_hour })}
                </li>
              )}
              {stay.check_out_hour != null && (
                <li className="flex items-center gap-2.5 text-sm">
                  <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]"><LogOut className="h-[17px] w-[17px] rtl:rotate-180" aria-hidden /></span>
                  {t('guest.checkOut')} {t('guest.until', { hour: stay.check_out_hour })}
                </li>
              )}
            </ul>
          )}
          {stay.check_in_method && (
            <p className="flex items-center gap-2.5 text-sm">
              <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]">
                <KeyRound className="h-[17px] w-[17px]" aria-hidden />
              </span>
              <span>
                {SELF_CHECK_IN.includes(stay.check_in_method)
                  ? t('guest.checkInHow', { method: t(`properties.checkInMethod.${stay.check_in_method}`) })
                  : t(`properties.checkInMethod.${stay.check_in_method}`)}
              </span>
            </p>
          )}
          {stay.house_rules && ruleItems(stay.house_rules) ? (
            // Short rules one by one, each with its icon, as the mockup; prose stays one text.
            <ul aria-label={t('guest.rules')} className="grid grid-cols-2 gap-2">
              {ruleItems(stay.house_rules)!.map(({ text, kind }) => {
                const Icon = RULE_ICONS[kind]
                return (
                  <li key={text} dir="auto" className="flex items-center gap-2.5 text-sm">
                    <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]"><Icon className="h-[17px] w-[17px]" aria-hidden /></span>
                    {text}
                  </li>
                )
              })}
            </ul>
          ) : stay.house_rules ? (
            <div className="flex items-start gap-2.5">
              <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]"><ScrollText className="h-[17px] w-[17px]" aria-hidden /></span>
              <div className="flex min-w-0 flex-col gap-1 pt-1.5 text-sm">
                <LongText text={stay.house_rules} />
              </div>
            </div>
          ) : null}
        </section>
      )}

      {/* The photos the top does not show, at their own shapes. */}
      {stay.photos.length > board.length + 1 && (
        <div data-testid="photo-board" className="m-2 columns-2 gap-2 @2xl/guest:columns-3">
          {stay.photos.slice(board.length + 1).map((url, n) => (
            <button key={url} type="button" onClick={() => setZoomed(n + board.length + 1)} className="mb-2 block w-full break-inside-avoid overflow-hidden rounded-[22px] bg-[#D9D9E0]">
              <GuestPhoto src={url} sizes="(min-width: 768px) 400px, 50vw" alt={t('guest.photoOf', { n: n + board.length + 2, total: stay.photos.length })} loading="lazy" decoding="async" className="w-full" />
            </button>
          ))}
        </div>
      )}
    </>
  )

  // Always on screen, as the mockup: the price, then the stay picked; booking needs the company's site.
  // On a laptop it sits under the calendar in the side column instead of floating.
  const bookBar = (
    <BookBar
      stay={stay}
      locale={locale}
      quote={bookable}
      promo={promoPrice}
      dates={datesText}
      canPickDates={stay.nights.length > 0}
      onPickDates={() => document.getElementById('dates')?.scrollIntoView({ behavior: 'smooth' })}
      onBook={stay.company ? () => setBooking(true) : null}
      inline={wide}
    />
  )

  return (
    <main style={accent} className={`min-h-screen bg-[#EDEDF2] text-[#111114] ${wide ? 'pb-10' : 'pb-28'}`}>
      {/* A phone's column; on a tablet a wider one; on a laptop the page's whole width. */}
      <div className="mx-auto max-w-[480px] @2xl/guest:max-w-[720px] @4xl/guest:max-w-none">
        {photos}

        {/* Opened from a tag or a QR code in the flat: the guest staying now opens their booking. */}
        {openedInFlat(window.location.search) && <StayHereBanner code={stay.code} whatsapp={stay.company?.whatsapp ?? null} />}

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
          total={bookable.total}
          guests={fromSearch.guests}
          promo={promo}
          fromCatalog={fromCatalog}
          onClose={() => setBooking(false)}
          onBooked={(made, services) => {
            setBooking(false)
            setHeld({ booking: made, services })
            window.scrollTo(0, 0)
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
              <button key={url} type="button" onClick={() => setZoomed(n)} className="mb-2 block w-full break-inside-avoid overflow-hidden rounded-2xl bg-[#F3F3F6]">
                <GuestPhoto src={url} sizes="(min-width: 640px) 33vw, 50vw" alt={t('guest.photoOf', { n: n + 1, total: stay.photos.length })} loading="lazy" decoding="async" className="w-full" />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {zoomed !== null && (
        <Modal
          label={t('guest.photos')}
          onClose={() => setZoomed(null)}
          onKeyDown={(e) => {
            // On a computer the arrow keys turn the photos, in the reading direction.
            const rtl = document.documentElement.dir === 'rtl'
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault()
              const forward = (e.key === 'ArrowRight') !== rtl
              if (forward ? zoomed < stay.photos.length - 1 : zoomed > 0) turnPhoto(viewer.current, forward ? 1 : -1)
            }
          }}
          {...swipeDialog}
          // pan-x pinch-zoom: the strip keeps its sideways scroll and the pinch, a drag down is ours (swipe-down closes).
          style={{ touchAction }}
          className="fixed inset-0 z-overlay bg-black [overscroll-behavior:contain]"
        >
          <div ref={swipeBody} className="flex h-full flex-col">
          <div className="flex items-center justify-between p-3 text-white">
            <span dir="ltr" className="text-sm">{zoomed + 1} / {stay.photos.length}</span>
            <button type="button" autoFocus onClick={() => setZoomed(null)} aria-label={t('guest.close')} className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10">
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
          <div className="relative flex min-h-0 flex-1">
            <div
              // Opened on the photo tapped, once: later scrolling is the guest's.
              ref={(el) => {
                viewer.current = el
                if (el && !el.dataset.opened) {
                  el.dataset.opened = '1'
                  el.scrollTo({ left: zoomed * el.clientWidth * (document.documentElement.dir === 'rtl' ? -1 : 1) })
                }
              }}
              onScroll={(e) => setZoomed(photoAt(e.currentTarget))}
              {...letGo}
              className="flex flex-1 snap-x snap-mandatory overflow-x-auto"
              style={{ touchAction }}
            >
              {stay.photos.map((url, n) => (
                <img key={url} src={url} data-photo alt={t('guest.photoOf', { n: n + 1, total: stay.photos.length })} className="h-full w-full flex-none snap-center object-contain [scroll-snap-stop:always]" />
              ))}
            </div>
            <PhotoArrows at={zoomed} total={stay.photos.length} onTurn={(by) => turnPhoto(viewer.current, by)} prev={t('guest.photoPrev')} next={t('guest.photoNext')} />
          </div>
          </div>
        </Modal>
      )}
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
        <button type="button" onClick={() => setOpen((o) => !o)} className="h-11 self-start text-[15px] font-semibold underline underline-offset-4">
          {open ? t('guest.showLess') : t('guest.readMore')}
        </button>
      )}
    </>
  )
}

// The flat's own link, never the one from a tag in the flat (?nfc): a friend gets the listing.
function ShareButton({ title }: { title: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  async function share() {
    const url = `${window.location.origin}${window.location.pathname}`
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
        <Share2 className="h-[18px] w-[18px]" aria-hidden />
      </button>
      {copied && (
        <span role="status" className="fixed inset-x-0 top-4 z-overlay mx-auto w-fit rounded-full bg-[#111114] px-4 py-2 text-sm font-semibold text-white shadow-lg">
          {t('guest.linkCopied')}
        </span>
      )}
    </>
  )
}
