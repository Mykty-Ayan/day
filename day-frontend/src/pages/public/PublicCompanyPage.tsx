import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns'
import { Calendar, CircleCheck, Images, Instagram, LayoutGrid, MessageCircle, Minus, Plus, Ruler, Search, ShieldCheck, Users } from 'lucide-react'
import { getPublicCompany, type PublicCatalogFlat, type PublicCompany, type PublicCompanyFlat } from '../../api/public'
import { cityLabel } from '../../lib/cities'
import { flatPath, sitePath } from '../../lib/guest-links'
import { DEFAULT_ACCENT, aroundPrice, catalogSearch, dateRange, money, onAccent, promoFromUrl, retryNetwork, stayFromUrl, withFromCatalog, withPromo } from '../../lib/public-stay'
import { GuestFrame, LoadFailed } from './GuestFrame'
import { GuestLink } from './GuestLink'
import { useAppBack } from './guest-app-hooks'
import { CompanyHero } from './CompanyHero'
import { Calendar as DayCalendar } from '../../components/ui/calendar'
import { Popover, PopoverAnchor, PopoverContent } from '../../components/ui/popover'
import { ar, de, enUS, kk, ko, ru, tr, uz, zhCN, type DayPickerLocale } from 'react-day-picker/locale'
import { searchTitle, useDocumentTitle } from '../../hooks/useDocumentTitle'
import { GuestPhoto } from './GuestPhoto'
import { GuestQuestions } from './GuestQuestions'
import { CompanyLoading, TilesLoading } from './GuestSkeleton'

// The mockup's blue when the company has no color of its own.
// A search by dates holds as many nights as the server takes (MAX_SEARCH_NIGHTS), and checks
// out no later than the flat's page shows nights (MAX_SEARCH_AHEAD_DAYS, WINDOW_NIGHTS).
const MAX_SEARCH_NIGHTS = 30
// The calendar in the guest's language, its arrows' names too.
const CALENDAR_LOCALES: Record<string, DayPickerLocale> = { ru, kz: kk, en: enUS, ar, de, ko, tr, uz, zh: zhCN }
export const MAX_SEARCH_AHEAD_DAYS = 119
// «For a family»: a flat that takes four guests or more.
const FAMILY_GUESTS = 4

export type Stay = { checkIn: string; checkOut: string; guests: number }
type Filter = number | 'family' | null

/** A company's page for guests, opened by its link with no sign-in: who it is,
 *  how to write to it, its rules and its flats, each leading to the flat's page. */
export default function PublicCompanyPage({ slug }: { slug: string }) {
  return <GuestFrame overlay="page" wide>{(locale) => <Company slug={slug} locale={locale} />}</GuestFrame>
}

function Company({ slug, locale }: { slug: string; locale: string }) {
  const { t } = useTranslation()
  useAppBack()
  const company = useQuery({
    queryKey: ['public-company', slug],
    queryFn: () => getPublicCompany(slug),
    retry: retryNetwork,
  })
  useDocumentTitle(searchTitle(locale, company.data?.search_title, company.data?.title))
  return (
    <>
      {company.isPending && <CompanyLoading />}
      {company.isError && !company.data && (
        <LoadFailed error={company.error} onRetry={() => void company.refetch()} gone={{ 404: t('guestCompany.notFound') }} page />
      )}
      {company.data && <CompanyView company={company.data} locale={locale} />}
    </>
  )
}

function CompanyView({ company, locale }: { company: PublicCompany; locale: string }) {
  const { t } = useTranslation()
  const accent = company.accent_color ?? DEFAULT_ACCENT
  // The company's color drives every button and link on the page.
  const style = { '--accent': accent, '--on-accent': onAccent(accent) } as CSSProperties
  const today = company.today ?? format(new Date(), 'yyyy-MM-dd')
  // The guest's dates once they ask: the flats free for all the nights, each with their price.
  // They stand in the address, as in the catalogue: back from a flat, and a reload, open the same list.
  const [stay, setStay] = useState<Stay | null>(() => {
    const { checkIn, checkOut, guests } = stayFromUrl(window.location.search, today, format(addDays(parseISO(today), MAX_SEARCH_AHEAD_DAYS), 'yyyy-MM-dd'))
    return checkIn && checkOut ? { checkIn, checkOut, guests: guests ?? 2 } : null
  })
  // A host's promo code in the address goes on to each flat's page.
  const [promo] = useState(() => promoFromUrl(window.location.search))
  useEffect(() => {
    // Inside the app this list renders once more at the next page's address: it must not write over it.
    if (window.location.pathname !== sitePath(company.slug)) return
    window.history.replaceState(window.history.state, '', withPromo(`${window.location.pathname}${catalogSearch(null, stay)}`, promo))
  }, [company.slug, stay, promo])
  const searched = useQuery({
    queryKey: ['public-company', company.slug, stay?.checkIn, stay?.checkOut, stay?.guests],
    queryFn: () => getPublicCompany(company.slug, stay!),
    enabled: stay != null,
    retry: retryNetwork,
    // The old answer stays on screen while new dates load: no blink.
    placeholderData: keepPreviousData,
  })
  // An answer for earlier dates is not shown as one for the new dates: wait for the new one.
  const answered = stay != null && searched.data != null && !searched.isPlaceholderData
  const flats = answered ? searched.data!.flats : company.flats
  const fit = stay
    ? flats.filter((f) => f.stay_free && (f.max_guests == null || f.max_guests >= stay.guests))
    : flats
  // Filters by rooms, when the flats differ in them, and «for a family»: the guest narrows the list in a tap.
  const roomCounts = [...new Set(company.flats.map((f) => f.rooms).filter((r): r is number => r != null && r > 0))].sort((a, b) => a - b)
  const family = company.flats.some((f) => (f.max_guests ?? 0) >= FAMILY_GUESTS) && company.flats.some((f) => (f.max_guests ?? 0) < FAMILY_GUESTS)
  const filters: Filter[] = roomCounts.length > 1 || family ? [null, ...(roomCounts.length > 1 ? roomCounts : []), ...(family ? ['family' as const] : [])] : []
  const [filter, setFilter] = useState<Filter>(null)
  const shown = fit.filter((f) => (filter == null ? true : filter === 'family' ? (f.max_guests ?? 0) >= FAMILY_GUESTS : f.rooms === filter))
  const most = Math.max(1, ...company.flats.map((f) => f.max_guests ?? 1))
  const range = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' })

  return (
    <main style={style} className="min-h-screen pb-12 text-[#111114]">
      <CompanyHero company={company} locale={locale} />

      {company.flats.length > 0 && <SearchCard today={today} most={most} stay={stay} onSearch={setStay} palette={style} />}

      {company.rules.length > 0 && (
        <ul aria-label={t('guestCompany.rules')} className="flex flex-wrap gap-2 px-3 pb-2">
          {company.rules.map((rule) => (
            <li key={rule} dir="auto" className="inline-flex min-h-9 items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden />
              {rule}
            </li>
          ))}
        </ul>
      )}

      <section aria-labelledby="company-flats">
        <div className="flex items-baseline justify-between px-6 pb-2 pt-6">
          <h2 id="company-flats" className="font-guest-display text-2xl font-bold tracking-[-0.025em]">
            {stay
              ? t('guestCompany.freeOn', { dates: dateRange(range, parseISO(stay.checkIn), parseISO(stay.checkOut)) })
              : t('guestCompany.ourFlats')}
          </h2>
          {(!stay || answered) && <span aria-live="polite" className="text-sm text-[#6B6B74]">{shown.length}</span>}
        </div>
        {stay && fit.length > 0 && <ResetDates onReset={() => setStay(null)} />}
        {filters.length > 0 && (
          <div role="radiogroup" aria-label={t('guestCompany.byRooms')} className="flex gap-2 overflow-x-auto px-3 pb-1 pt-1 [scrollbar-width:none] @4xl/guest:flex-wrap">
            {filters.map((f) => (
              <button
                key={f ?? 'all'}
                type="button"
                role="radio"
                aria-checked={filter === f}
                onClick={() => setFilter(f)}
                className={`h-10 shrink-0 rounded-full border px-4 text-sm font-semibold ${filter === f ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]' : 'border-[#D9D9E0]'}`}
              >
                {f == null ? t('guestCompany.all') : f === 'family' ? t('guestCompany.family') : t('guest.rooms', { count: f })}
              </button>
            ))}
          </div>
        )}
        {company.flats.length === 0 && <p className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6 text-base text-[#6B6B74]">{t('guestCompany.noFlats')}</p>}
        {stay && searched.isError && !answered && (
          <LoadFailed error={searched.error} onRetry={() => void searched.refetch()} gone={{ 404: t('guestCompany.notFound') }} />
        )}
        {answered && shown.length === 0 && (
          <div className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6 text-base text-[#6B6B74]">
            {/* Flats are free and the filter hides them: said so, not «nothing is free». */}
            <p>{t(fit.length > 0 ? 'guestCompany.filterHides' : 'guestCompany.noneFree')}</p>
            <button type="button" onClick={() => (fit.length > 0 ? setFilter(null) : setStay(null))} className="mt-2 h-11 font-semibold text-[var(--accent)]">
              {t(fit.length > 0 ? 'guestCatalog.promoShowAll' : 'guest.resetDates')}
            </button>
          </div>
        )}
        {/* One flat a row on a phone, two on a tablet, three on a laptop. */}
        <div className="@2xl/guest:grid @2xl/guest:grid-cols-2 @4xl/guest:grid-cols-3">
          {(!stay || answered) &&
            shown.map((flat, n) => (
              <FlatTile key={flat.code} flat={flat} site={company.slug} locale={locale} first={n === 0} today={today} stay={stay} promo={promo} />
            ))}
        </div>
        {stay && !answered && !searched.isError && <TilesLoading />}
      </section>

      <GuestQuestions answers={company.answers} locale={locale} />

      {/* On a laptop, how to book and the way to ask side by side. */}
      <div className="@4xl/guest:grid @4xl/guest:auto-cols-fr @4xl/guest:grid-flow-col">
        {company.flats.length > 0 && <HowToBook />}

        {(company.whatsapp || company.instagram) && (
          <section className="guest-rise mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
            <h2 className="font-guest-display text-2xl font-bold tracking-[-0.025em]">{t('guestCompany.askTitle')}</h2>
            <p className="mb-4 mt-2 text-base text-[#6B6B74]">{t('guestCompany.askHint')}</p>
            <div className="flex flex-wrap gap-2">
              {company.whatsapp && (
                <a
                  href={`https://wa.me/${company.whatsapp}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t('guestCompany.write')}
                  className="flex h-12 flex-1 basis-32 items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-3 text-base font-semibold text-[var(--on-accent)]"
                >
                  <MessageCircle className="h-5 w-5" aria-hidden />
                  WhatsApp
                </a>
              )}
              {company.instagram && (
                <a
                  href={`https://instagram.com/${company.instagram}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Instagram @${company.instagram}`}
                  className="flex h-12 min-w-0 flex-1 basis-32 items-center justify-center gap-2 rounded-full bg-[#F3F3F6] px-3 text-base font-semibold"
                >
                  <Instagram className="h-5 w-5 shrink-0" aria-hidden />
                  Instagram
                </a>
              )}
            </div>
          </section>
        )}
      </div>

      <footer className="px-6 pt-4 text-xs text-[#6B6B74]">{t('guest.poweredBy')}</footer>
    </main>
  )
}

/** Back to all the flats, under the heading that names the dates. */
export function ResetDates({ onReset }: { onReset: () => void }) {
  const { t } = useTranslation()
  return (
    <button type="button" onClick={onReset} className="-mt-2 mb-1 ms-6 h-11 text-sm font-semibold text-[var(--accent)]">
      {t('guest.resetDates')}
    </button>
  )
}

// How a guest books, in three steps: on a company's site and in the catalogue alike.
export function HowToBook() {
  const { t } = useTranslation()
  return (
    <section className="guest-rise mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
      <h2 className="font-guest-display text-2xl font-bold tracking-[-0.025em]">{t('guestCompany.howTitle')}</h2>
      <ol className="mt-4 flex flex-col gap-4">
        {[
          [t('guestCompany.how1'), t('guestCompany.how1Hint')],
          [t('guestCompany.how2'), t('guestBook.holdNote')],
          [t('guestCompany.how3'), t('guestCompany.how3Hint')],
        ].map(([title, hint], k) => (
          <li key={k} className="flex items-start gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#111114] text-sm font-bold text-white">{k + 1}</span>
            <span className="flex flex-col gap-1 pt-1">
              <b className="text-base">{title}</b>
              <span className="text-sm leading-snug text-[#6B6B74]">{hint}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

// A flat as the mockup: its photo with the name over it, the facts, the price and one step.
// In the catalogue a flat also says its city and whose it is. `site`: its company's address.
export function FlatTile({ flat, site, locale, first, today, stay, promo = null, fromCatalog = false }: { flat: PublicCompanyFlat | PublicCatalogFlat; site: string; locale: string; first: boolean; today: string; stay: Stay | null; promo?: string | null; fromCatalog?: boolean }) {
  const { t } = useTranslation()
  const facts = [
    flat.max_guests ? { icon: Users, text: t('guest.guests', { count: flat.max_guests }) } : null,
    flat.rooms ? { icon: LayoutGrid, text: t('guest.rooms', { count: flat.rooms }) } : null,
    flat.area_total ? { icon: Ruler, text: t('guest.area', { area: flat.area_total.toLocaleString(locale) }) } : null,
  ].filter(Boolean) as { icon: typeof Users; text: string }[]
  const price = flat.night_price
  const [before, after] = aroundPrice(t('guestCompany.nightFrom', { price: '|' }))
  const dayLabel = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' })
  // The guest's dates go along: the flat's page opens with them picked.
  const page = flatPath(site, flat.code)
  // A host's promo code goes along too, up to the booking.
  // A tile of Day's catalogue marks the booking as one from it; a company's own site does not.
  const href = withFromCatalog(withPromo(stay ? `${page}?in=${stay.checkIn}&out=${stay.checkOut}&guests=${stay.guests}` : page, promo), fromCatalog)
  const nights = stay ? differenceInCalendarDays(parseISO(stay.checkOut), parseISO(stay.checkIn)) : 0
  const place = ['city' in flat ? cityLabel(flat.city, locale) : null, flat.complex_name].filter(Boolean).join(' · ')

  return (
    <GuestLink href={href} className="guest-rise guest-tile mx-2 my-4 block @2xl/guest:my-2 rounded-[28px] bg-white p-2 pb-4">
      <div className={`relative h-[300px] overflow-hidden rounded-[20px] ${flat.photo ? 'bg-[#D9D9E0]' : 'bg-[#111114]'}`}>
        {flat.photo && <GuestPhoto src={flat.photo} sizes="(min-width: 768px) 440px, 100vw" alt="" loading={first ? 'eager' : 'lazy'} decoding="async" className="h-full w-full object-cover" />}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,0)_45%,rgba(0,0,0,.6))]" aria-hidden />
        {stay && (
          <span className="absolute start-3 top-3 inline-flex h-8 items-center gap-2 rounded-full bg-[#E8F7EE] px-3 text-xs font-semibold text-[#17663A]">
            <CircleCheck className="h-4 w-4" aria-hidden />
            {t('guestCompany.freeForDates')}
          </span>
        )}
        {!stay && flat.free_from && (
          <span className={`absolute start-3 top-3 inline-flex h-8 items-center gap-2 rounded-full px-3 text-xs font-semibold ${flat.free_from === today ? 'bg-[#E8F7EE] text-[#17663A]' : 'bg-[#FFF3DC] text-[#8A5A00]'}`}>
            {flat.free_from === today ? <CircleCheck className="h-4 w-4" aria-hidden /> : <Calendar className="h-4 w-4" aria-hidden />}
            {flat.free_from === today ? t('guestCompany.freeToday') : t('guestCompany.freeFrom', { day: dayLabel.format(parseISO(flat.free_from)) })}
          </span>
        )}
        {(flat.photos ?? 0) > 1 && (
          <span className="absolute end-3 top-3 inline-flex h-8 items-center gap-2 rounded-full border border-white/30 bg-black/40 px-3 text-xs font-semibold text-white backdrop-blur-md">
            <Images className="h-4 w-4" aria-hidden />
            {flat.photos}
          </span>
        )}
        <h3 dir="auto" className="font-guest-display absolute inset-x-4 bottom-4 text-2xl font-bold leading-[1.05] tracking-[-0.03em] text-balance break-words text-white hyphens-auto">{flat.name}</h3>
      </div>
      <div className="flex flex-col gap-3 px-3 pt-3">
        {'company' in flat && <p dir="auto" className="text-xs font-semibold text-[#6B6B74]">{flat.company.title}</p>}
        {(place || facts.length > 0) && (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-[#6B6B74]">
            {place && <span dir="auto">{place}</span>}
            {facts.map(({ icon: Icon, text }) => (
              <span key={text} className="inline-flex items-center gap-2">
                <Icon className="h-4 w-4" aria-hidden />
                {text}
              </span>
            ))}
          </p>
        )}
        {/* What the sum is for goes under it: the longest sum and the button still share a line. */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {stay && flat.stay_total != null ? (
            <p>
              <b className="block text-2xl leading-tight tracking-[-0.02em]">{money(flat.stay_total, locale)}</b>
              <span className="text-sm text-[#6B6B74]">{t('guestCompany.forNights', { count: nights })}</span>
            </p>
          ) : price != null ? (
            // The base price: a weekend or a holiday may cost more, and the flat's page says «from» too.
            <p>
              <span className="block leading-tight">
                {before && <span className="text-sm text-[#6B6B74]">{before} </span>}
                <b className="text-2xl leading-tight tracking-[-0.02em]">{money(price, locale)}</b>
              </span>
              <span className="text-sm text-[#6B6B74]">{after}</span>
            </p>
          ) : (
            <span />
          )}
          <span className="flex h-11 shrink-0 items-center rounded-full bg-[var(--accent)] px-4 text-base font-semibold text-[var(--on-accent)]">{t('guestCompany.view')}</span>
        </div>
      </div>
    </GuestLink>
  )
}

// The search as the mockup: check-in and check-out in one calendar, the guests by a stepper,
// then «Show free flats». The dates go to the server only on that tap.
export function SearchCard({
  today,
  most,
  stay,
  onSearch,
  palette,
}: {
  today: string
  most: number
  stay: Stay | null
  onSearch: (stay: Stay) => void
  /** The company's colours: the calendar opens outside the page and would not have them. */
  palette: CSSProperties
}) {
  const { t, i18n } = useTranslation()
  const [checkIn, setCheckIn] = useState(stay?.checkIn ?? '')
  const [checkOut, setCheckOut] = useState(stay?.checkOut ?? '')
  const [guests, setGuests] = useState(stay?.guests ?? Math.min(2, most))
  // Which end the next tap on a day sets; null while the calendar is closed.
  const [picking, setPicking] = useState<'in' | 'out' | null>(null)
  // The field the calendar opened from: the focus goes back to it when the calendar closes.
  const fields = useRef<Record<'in' | 'out', HTMLButtonElement | null>>({ in: null, out: null })
  const opener = useRef<'in' | 'out'>('in')
  const day = new Intl.DateTimeFormat(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' })
  const iso = (d: Date) => format(d, 'yyyy-MM-dd')
  const horizon = iso(addDays(parseISO(today), MAX_SEARCH_AHEAD_DAYS))
  const lastIn = iso(addDays(parseISO(horizon), -1))
  const lastOut = (from: string) => [iso(addDays(parseISO(from), MAX_SEARCH_NIGHTS)), horizon].sort()[0]
  const ready = Boolean(checkIn && checkOut && checkIn >= today && checkIn <= lastIn && checkOut > checkIn && checkOut <= lastOut(checkIn))

  function pick(date: Date) {
    const value = iso(date)
    if (picking === 'out' && checkIn && value > checkIn && value <= lastOut(checkIn)) {
      setCheckOut(value)
      setPicking(null)
    } else if (value <= lastIn) {
      setCheckIn(value)
      setCheckOut('')
      setPicking('out')
    }
  }
  function openAt(end: 'in' | 'out') {
    opener.current = end
    setPicking(end === 'out' && checkIn ? 'out' : 'in')
  }
  // Closed with the check-in alone: the stay is one night, as the old picker did.
  function close() {
    if (checkIn && !checkOut) setCheckOut(iso(addDays(parseISO(checkIn), 1)))
    setPicking(null)
  }

  const field = 'relative flex flex-col gap-1 rounded-[20px] bg-[#F3F3F6] px-4 py-3 text-start'
  const accent = '[&>button]:bg-[var(--accent)] [&>button]:text-[var(--on-accent)] [&>button]:hover:bg-[var(--accent)]'
  const tint = 'bg-[color-mix(in_srgb,var(--accent)_16%,white)]'
  // Half a band behind each end, to the nights inside: the stay reads as one band. Whole class
  // names, so that Tailwind finds them.
  const halfBand = `relative before:absolute before:inset-y-0 before:bg-[color-mix(in_srgb,var(--accent)_16%,white)] [&>button]:relative [&>button]:z-[1] ${accent}`
  const startEnd = `${halfBand} before:start-1/2 before:end-0`
  const endEnd = `${halfBand} before:start-0 before:end-1/2`

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        // Short of dates, the button opens the calendar where they are missing.
        if (ready) onSearch({ checkIn, checkOut, guests })
        else openAt(checkIn ? 'out' : 'in')
      }}
      className="mx-2 mt-4 grid grid-cols-2 gap-2 rounded-[28px] bg-white p-2 @4xl/guest:grid-cols-[1fr_1fr_1fr_auto]"
    >
      <Popover open={picking !== null} onOpenChange={(open) => !open && close()}>
        <PopoverAnchor asChild>
          <div className="col-span-2 grid grid-cols-2 gap-2">
            {(
              [
                ['in', t('guest.checkIn'), checkIn],
                ['out', t('guest.checkOut'), checkOut],
              ] as const
            ).map(([end, label, value]) => (
              <button
                key={end}
                ref={(el) => {
                  fields.current[end] = el
                }}
                type="button"
                data-testid={`search-${end}`}
                aria-haspopup="dialog"
                aria-expanded={picking !== null}
                onClick={() => openAt(end)}
                className={`${field} ${picking === end ? 'ring-2 ring-[var(--accent)]' : ''}`}
              >
                <span className="text-xs font-semibold text-[#6B6B74]">{label}</span>
                <b className="text-base">{value ? day.format(parseISO(value)) : t('guestCompany.pick')}</b>
              </button>
            ))}
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="center"
          sideOffset={8}
          // Into the calendar on the picked day, or today: from the keyboard too, the days are reached.
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            const panel = e.currentTarget as HTMLElement
            // The calendar gives one day the tab stop: the picked one, else today, else the first open.
            panel.querySelector<HTMLButtonElement>('[data-day] button[tabindex="0"]')?.focus()
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            fields.current[opener.current]?.focus()
          }}
          style={palette}
          className="w-auto rounded-[28px] border-[#EEEEF2] bg-white p-2 text-[#111114]"
        >
          <p aria-live="polite" className="px-2 pb-2 pt-1 text-center text-sm font-semibold text-[#6B6B74]">
            {picking === 'out' ? t('guest.pickCheckOut') : t('guest.pickCheckIn')}
          </p>
          <DayCalendar
            mode="range"
            locale={CALENDAR_LOCALES[i18n.language] ?? enUS}
            dir={document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr'}
            selected={checkIn ? { from: parseISO(checkIn), to: checkOut ? parseISO(checkOut) : undefined } : undefined}
            // An onSelect makes `selected` the form's own: without it the calendar keeps a range of its own.
            onSelect={() => {}}
            onDayClick={pick}
            // The company's today, not the browser's: the first day open is the one marked.
            today={parseISO(today)}
            defaultMonth={parseISO(checkIn || today)}
            startMonth={parseISO(today)}
            endMonth={parseISO(horizon)}
            showOutsideDays={false}
            disabled={[
              { before: parseISO(today) },
              { after: parseISO(picking === 'out' && checkIn ? lastOut(checkIn) : lastIn) },
            ]}
            classNames={{
              // Ends styled as range ends only once both are picked: the check-in alone is one day.
              selected: checkOut ? '' : accent,
              range_start: checkOut ? startEnd : accent,
              range_end: checkOut ? endEnd : accent,
              range_middle: `${tint} [&>button]:rounded-none [&>button]:text-[var(--accent)] [&>button]:hover:bg-transparent`,
              today: '[&>button]:font-bold [&>button]:text-[var(--accent)]',
              disabled: '[&>button]:cursor-not-allowed [&>button]:text-[#C7C7CC] [&>button]:hover:bg-transparent',
              day_button:
                'flex h-11 w-full min-w-10 items-center justify-center rounded-full text-base font-medium transition-colors hover:bg-[#F3F3F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2',
              caption_label: 'text-base font-bold capitalize',
              weekday: 'h-8 text-center text-xs font-semibold text-[#6B6B74]',
            }}
          />
        </PopoverContent>
      </Popover>
      <div className={`${field} col-span-2 flex-row items-center justify-between @4xl/guest:col-span-1`}>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-[#6B6B74]">{t('guestCompany.guests')}</span>
          <b aria-live="polite" className="text-base">{t('guestCompany.guestsCount', { count: guests })}</b>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            aria-label={t('guestCompany.lessGuests')}
            disabled={guests <= 1}
            onClick={() => setGuests((g) => g - 1)}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white disabled:text-[#C7C7CC]"
          >
            <Minus className="h-5 w-5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label={t('guestCompany.moreGuests')}
            disabled={guests >= most}
            onClick={() => setGuests((g) => g + 1)}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white disabled:text-[#C7C7CC]"
          >
            <Plus className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </div>
      <button
        type="submit"
        className="col-span-2 flex h-12 items-center justify-center gap-2 rounded-full bg-[var(--accent)] text-base font-semibold text-[var(--on-accent)] @4xl/guest:col-span-1 @4xl/guest:h-auto @4xl/guest:px-8"
      >
        <Search className="h-5 w-5" aria-hidden />
        {t('guestCompany.showFree')}
      </button>
    </form>
  )
}
