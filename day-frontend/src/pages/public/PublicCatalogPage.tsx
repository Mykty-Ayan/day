import { useEffect, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { addDays, format, parseISO } from 'date-fns'
import { Tag } from 'lucide-react'
import { getPublicCatalog, pageLanguage, type PublicCatalog } from '../../api/public'
import { catalogHref, cityLabel, type City, type Complex } from '../../lib/cities'
import { inGuestApp } from '../../lib/guest-app'
import {
  DAY_PALETTE,
  catalogCard,
  catalogPromoAsk,
  catalogSearch,
  dateRange,
  promoCardWords,
  promoFromUrl,
  retryNetwork,
  stayFromUrl,
  withPromo,
} from '../../lib/public-stay'
import { GuestFrame, LoadFailed } from './GuestFrame'
import { GuestLink } from './GuestLink'
import { GuestQuestions } from './GuestQuestions'
import { TilesLoading } from './GuestSkeleton'
import { GuestTabBar } from './GuestTabBar'
import { GuideLinks } from './GuideLinks'
import { LinkCard } from './LinkCard'
import { NearbyList } from './NearbyList'
import { PageNotes } from './PageNotes'
import { FlatTile, HowToBook, MAX_SEARCH_AHEAD_DAYS, SearchCard, type Stay, ResetDates } from './PublicCompanyPage'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'

// The search's stepper goes up to this many guests: the flats differ, the catalogue asks all of them.
const MOST_GUESTS = 12

// The history entry that «Show all flats» pushed carries this mark in its state (not in the address:
// a copied link must not open the «all» view).
const ALL_MARK = 'catalogShowAll'
const marked = () => !!window.history.state?.[ALL_MARK]

/** Day's common catalogue for guests, opened with no sign-in: the flats of every company
 *  whose owner said yes, by city and dates, each leading to the flat's own page.
 *  It is also Day's first page for a visitor who is not signed in: a host finds the way in below.
 *  `city`: the catalogue's own page of a city (/almaty), the same list with that city fixed;
 *  `complex`: of a residential complex there (/almaty/zhk-…), with what Day tells of it. */
export default function PublicCatalogPage({ city, complex }: { city?: City; complex?: Complex } = {}) {
  return <GuestFrame overlay="page" wide>{(locale) => <Catalog locale={locale} page={city ?? null} complex={complex ?? null} />}</GuestFrame>
}

function Catalog({ locale, page, complex }: { locale: string; page: City | null; complex: Complex | null }) {
  const { t } = useTranslation()
  const title = complex ? t('guestCatalog.complexTitle', { name: complex.name }) : page ? t('guestCatalog.cityTitle', { city: cityLabel(page.name, locale), inCity: page.inRu }) : t('guestCatalog.title')
  useDocumentTitle(title)
  // In the guests' app: the bar below, no way in for hosts (a guest is not one).
  const app = inGuestApp()
  // The address holds the city and the stay: back from a flat's page opens the same list.
  // A city of the list has a page of its own; another is asked by name (?city=).
  const [city] = useState<string | null>(() => page?.name ?? (new URLSearchParams(window.location.search).get('city')?.trim() || null))
  const [stay, setStay] = useState<Stay | null>(() => {
    const today = format(new Date(), 'yyyy-MM-dd')
    const until = format(addDays(new Date(), MAX_SEARCH_AHEAD_DAYS), 'yyyy-MM-dd')
    const { checkIn, checkOut, guests } = stayFromUrl(window.location.search, today, until)
    return checkIn && checkOut ? { checkIn, checkOut, guests: guests ?? 2 } : null
  })
  // A host's promo code in the address stays in it and goes on to the flats' pages.
  const [promo] = useState(() => promoFromUrl(window.location.search))
  // «Show all flats» (the card of a Day code): the list is the whole catalogue, the code stays in the address.
  // It is one step in the browser's history, so Back returns to the list with the code.
  const [showAll, setShowAll] = useState(false)
  const router = useRouter()
  useEffect(() => {
    // A fresh mount (first open, reload, back from a flat) starts with the list with the code: the card's data
    // is not known yet, so a marked entry cannot be restored honestly and loses its mark.
    if (marked()) window.history.replaceState({ ...window.history.state, [ALL_MARK]: undefined }, '')
    const follow = () => setShowAll(marked())
    window.addEventListener('popstate', follow)
    return () => window.removeEventListener('popstate', follow)
  }, [])
  const toggleAll = () => {
    if (!showAll) {
      router.history.push(`${window.location.pathname}${window.location.search}`, { [ALL_MARK]: true })
      setShowAll(true)
    } else if (marked()) router.history.back()
    else setShowAll(false)
  }
  // The card outlives the answer that carried it: the whole catalogue's answer has no `promo`.
  const [dayPromo, setDayPromo] = useState<PublicCatalog['promo']>(null)
  useEffect(() => {
    // Inside the app a click on a flat moves the router first, and this list still renders once more at the flat's
    // address: it must not write its search over it (that drops the flat's `?from=catalog`).
    if (window.location.pathname !== (complex ? `/${complex.city}/${complex.slug}` : page ? `/${page.slug}` : '/')) return
    window.history.replaceState(window.history.state, '', withPromo(`${window.location.pathname}${catalogSearch(page ? null : city, stay)}`, promo))
  }, [page, complex, city, stay, promo])

  const lang = pageLanguage(locale)
  const catalog = useQuery({
    queryKey: ['public-catalog', city, stay?.checkIn, stay?.checkOut, stay?.guests, catalogPromoAsk(promo, showAll), complex?.slug, lang],
    queryFn: () => getPublicCatalog(city, stay, catalogPromoAsk(promo, showAll), complex?.slug ?? null, lang),
    retry: retryNetwork,
    // The old list stays on screen while the new one loads: no blink.
    placeholderData: keepPreviousData,
  })
  const data = catalog.data
  if (data?.promo && data.promo.code !== dayPromo?.code) setDayPromo(data.promo)
  const card = catalogCard(data?.promo, dayPromo ?? null, showAll, !!data && !catalog.isPlaceholderData)
  const words = card ? promoCardWords(card, locale) : null
  // A list for another city or other dates is not shown as the answer to this search.
  const answered = data != null && !catalog.isPlaceholderData
  const today = data?.today ?? format(new Date(), 'yyyy-MM-dd')
  const range = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' })

  return (
    <main style={DAY_PALETTE} className={`min-h-screen text-[#111114] ${app ? 'pb-[calc(112px+env(safe-area-inset-bottom))]' : 'pb-12'}`}>
      {/* Day by its letter and name; the language button floats at the row's end (GuestFrame). */}
      <div className="flex h-20 items-center gap-3 px-4 pe-24">
        <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#111114] text-lg font-bold text-white">D</span>
        <span className="text-base font-bold">Day</span>
        {/* A host whose sign-in ran out lands here: the way in is on the first screen. */}
        {!app && (
          <a href="/login" className="ms-auto flex h-11 items-center px-2 text-sm font-semibold">
            {t('guestCatalog.signIn')}
          </a>
        )}
      </div>
      <div className="px-6 pb-4 pt-2 @4xl/guest:pb-8 @4xl/guest:pt-12">
        <h1 className="font-guest-display text-[32px] font-bold leading-[1.02] tracking-[-0.035em] text-balance @4xl/guest:text-[48px]">
          {title}
        </h1>
        <p className="mt-3 text-base leading-relaxed text-[#6B6B74] @4xl/guest:max-w-[620px] @4xl/guest:text-lg">{t('guestCatalog.lead')}</p>
      </div>

      {card && words && (
        <section aria-labelledby="catalog-promo" className="mx-2 my-4 flex gap-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6 @4xl/guest:max-w-[760px]">
          <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#E8F7EE] text-[#17663A]">
            <Tag size={20} />
          </span>
          <div className="min-w-0">
            <h2 id="catalog-promo" className="text-lg font-bold leading-snug [overflow-wrap:anywhere]">
              {showAll ? t('guestCatalog.promoPartialTitle', { code: card.code }) : t('guestCatalog.promoTitle', { code: card.code })}
            </h2>
            <p className="mt-1 text-base leading-snug text-[#6B6B74]">
              {showAll ? t('guestCatalog.promoPartialText') : t(`guestCatalog.${words.key}`, words.vars)}
            </p>
            <button type="button" onClick={toggleAll} className="mt-1 min-h-11 text-start text-base font-bold text-[var(--accent)]">
              {showAll ? t('guestCatalog.promoBack') : t('guestCatalog.promoShowAll')}
            </button>
          </div>
        </section>
      )}

      {catalog.isPending && <TilesLoading />}
      {catalog.isError && !data && <LoadFailed error={catalog.error} onRetry={() => void catalog.refetch()} gone={{}} />}

      {data && data.cities.length === 0 && (
        <p className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6 text-base text-[#6B6B74]">{t('guestCatalog.empty')}</p>
      )}
      {data && data.cities.length > 0 && (
        <>
          {/* Links, not switches: each city has its address, for a guest to send on and for search engines to find. */}
          <nav aria-label={t('guestCatalog.city')} className="flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] @4xl/guest:flex-wrap">
            {[null, ...data.cities.map((c) => c.name)].map((name) => (
              <GuestLink
                key={name ?? 'all'}
                href={withPromo(catalogHref(name, stay), promo)}
                aria-current={!complex && city === name ? 'page' : undefined}
                className={`flex h-10 shrink-0 items-center rounded-full border px-4 text-sm font-semibold ${!complex && city === name ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]' : 'border-[#D9D9E0] bg-white'}`}
              >
                <span dir="auto">{name ? cityLabel(name, locale) : t('guestCatalog.allCities')}</span>
              </GuestLink>
            ))}
          </nav>

          <SearchCard today={today} most={MOST_GUESTS} stay={stay} onSearch={setStay} palette={DAY_PALETTE} />

          <section aria-labelledby="catalog-flats">
            <div className="flex items-baseline justify-between px-6 pb-2 pt-6">
              <h2 id="catalog-flats" dir="auto" className="font-guest-display text-2xl font-bold tracking-[-0.025em]">
                {stay
                  ? t('guestCompany.freeOn', { dates: dateRange(range, parseISO(stay.checkIn), parseISO(stay.checkOut)) })
                  : complex?.name ?? (city ? cityLabel(city, locale) : t('guestCatalog.allCities'))}
              </h2>
              {answered && <span aria-live="polite" className="text-sm text-[#6B6B74]">{data.flats.length}</span>}
            </div>
            {stay && answered && data.flats.length > 0 && <ResetDates onReset={() => setStay(null)} />}
            {answered && data.flats.length === 0 && (
              <div className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6 text-base text-[#6B6B74]">
                <p>{stay ? t('guestCatalog.noneFree') : t('guestCatalog.empty')}</p>
                {stay && (
                  <button type="button" onClick={() => setStay(null)} className="mt-2 h-11 font-semibold text-[var(--accent)]">
                    {t('guest.resetDates')}
                  </button>
                )}
              </div>
            )}
            {/* One flat a row on a phone, two on a tablet, three on a laptop. */}
            <div className="@2xl/guest:grid @2xl/guest:grid-cols-2 @4xl/guest:grid-cols-3">
              {answered &&
                data.flats.map((flat, n) => <FlatTile key={flat.code} flat={flat} site={flat.company.slug} locale={locale} first={n === 0} today={today} stay={stay} promo={promo} fromCatalog />)}
            </div>
            {!answered && <TilesLoading />}
          </section>
        </>
      )}

      {!!data?.complexes?.length && (
        <LinkCard
          id="catalog-complexes"
          title={t('guestCatalog.complexes')}
          links={data.complexes.map((c) => ({ href: `/${c.city}/${c.slug}`, label: t('guestCatalog.complexTitle', { name: c.name }), count: c.flats }))}
        />
      )}

      {data?.complex && (
        <>
          <section aria-labelledby="complex-about" className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
            <h2 id="complex-about" className="font-guest-display text-2xl font-bold tracking-[-0.025em]">{t('guestCatalog.complexAbout')}</h2>
            {data.complex.about.map((text) => <p key={text} dir="auto" className="mt-3 text-base leading-relaxed @4xl/guest:max-w-[640px]">{text}</p>)}
          </section>
          {/* On a laptop the places go two a row. */}
          <section aria-labelledby="complex-nearby" className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6 @4xl/guest:[&_ul]:grid @4xl/guest:[&_ul]:grid-cols-2 @4xl/guest:[&_ul]:gap-x-12">
            <h2 id="complex-nearby" className="mb-2 font-guest-display text-2xl font-bold tracking-[-0.025em]">{t('guestCatalog.complexNearby')}</h2>
            <NearbyList places={data.complex.nearby} />
          </section>
        </>
      )}

      {data && page && !app && <PageNotes notes={data.notes} />}

      {data && <GuestQuestions answers={data.answers} locale={locale} />}

      {data && !app && <GuideLinks locale={locale} />}

      {!page && !app && (
        <section aria-labelledby="catalog-about" className="mx-2 my-4 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
          <h2 id="catalog-about" className="font-guest-display text-2xl font-bold tracking-[-0.025em]">{t('guestCatalog.aboutTitle')}</h2>
          <p className="mt-2 text-base leading-relaxed @4xl/guest:max-w-[640px]">{t('guestCatalog.aboutText')}</p>
        </section>
      )}
      {data && !page && !app && <PageNotes notes={data.notes} />}

      {/* On a laptop, how to book and the hosts' way in side by side. */}
      <div className="@4xl/guest:grid @4xl/guest:auto-cols-fr @4xl/guest:grid-flow-col">
        {data && data.flats.length > 0 && <HowToBook />}

        {/* For a host: Day's page for hosts (/host), and the way in. Plain links: the cabinet is another shell. */}
        {!app && (
          <section aria-labelledby="catalog-host" className="mx-2 my-4 rounded-[28px] bg-[#111114] p-4 @2xl/guest:p-6 text-white">
            <h2 id="catalog-host" className="font-guest-display text-2xl font-bold tracking-[-0.025em]">{t('guestCatalog.hostTitle')}</h2>
            <p className="mb-4 mt-2 text-base leading-snug text-white/70">{t('guestCatalog.hostText')}</p>
            <div className="flex flex-wrap gap-2">
              <a href="/host" className="flex min-h-12 flex-1 basis-36 items-center justify-center rounded-full bg-white px-3 py-2 text-center text-base font-semibold leading-tight text-[#111114]">
                {t('guestCatalog.hostJoin')}
              </a>
              <a href="/login" className="flex h-12 grow items-center justify-center rounded-full border border-white/30 px-6 text-base font-semibold @2xl/guest:grow-0">
                {t('guestCatalog.signIn')}
              </a>
            </div>
          </section>
        )}
      </div>

      <footer className="px-6 pt-4 text-xs text-[#6B6B74]">{t('guest.poweredBy')}</footer>
      {app && <GuestTabBar />}
    </main>
  )
}
