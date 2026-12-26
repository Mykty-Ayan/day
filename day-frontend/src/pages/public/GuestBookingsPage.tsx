import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format, parseISO } from 'date-fns'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { ArrowRight, CalendarCheck, CircleCheck, Clock } from 'lucide-react'
import { getBookings, type GuestStayItem } from '../../api/guest-app'
import { holdEnds, hourRange, stayChip, type StayTone } from '../../lib/guest-me'
import { dateRange, money, retryNetwork } from '../../lib/public-stay'
import { formatPhone } from '../../lib/phone'
import GuestCabinet from './GuestCabinet'
import { LoadFailed } from './GuestFrame'
import { GuestPhoto } from './GuestPhoto'
import { TilesLoading } from './GuestSkeleton'
import { useGoTo } from './guest-app-hooks'
import { CARD, H2, MUTE } from './look'

const TITLE = 'font-guest-display px-6 pb-4 pt-2 text-[32px] font-bold leading-[1.05] tracking-[-0.035em]'
const TONES: Record<StayTone, string> = {
  ok: 'bg-[#E8F7EE] text-[#17663A]',
  warn: 'bg-[#FFF3DC] text-[#8A5A00]',
  white: 'bg-white/95 text-[#111114]',
  neutral: 'bg-[#F3F3F6] text-[#4A4A52]',
}

/** «Брони»: the guest's stays at every host, by their number: now, ahead, then the history. */
export default function GuestBookingsPage() {
  return <GuestCabinet>{(me, locale) => <GoThenBookings locale={locale} phone={me.phone} />}</GuestCabinet>
}

/** The bot's buttons open `/me?go=<path>`: signed in, the guest is taken there, and this list does not load first. */
function GoThenBookings({ locale, phone }: { locale: string; phone: string }) {
  return useGoTo() ? null : <Bookings locale={locale} phone={phone} />
}

function Bookings({ locale, phone }: { locale: string; phone: string }) {
  const { t } = useTranslation()
  const stays = useQuery({
    queryKey: ['guest-bookings'],
    queryFn: getBookings,
    retry: retryNetwork,
    // Paid meanwhile in Kaspi: the list says so as soon as the guest is back.
    staleTime: 0,
  })
  const heading = <h1 className={TITLE}>{t('guestMe.bookings')}</h1>
  if (stays.isPending) {
    return (
      <>
        {heading}
        <TilesLoading />
      </>
    )
  }
  if (!stays.data) {
    return (
      <>
        {heading}
        <LoadFailed error={stays.error} onRetry={() => void stays.refetch()} gone={{}} />
      </>
    )
  }
  const { current, upcoming, past } = stays.data
  const sections = [
    { key: 'current', title: t('guestMe.current'), items: current },
    { key: 'upcoming', title: t('guestMe.upcoming'), items: upcoming },
  ]
  return (
    <>
      {heading}
      {current.length + upcoming.length + past.length === 0 && <Empty phone={phone} />}
      {sections.map(
        ({ key, title, items }) =>
          items.length > 0 && (
            <section key={key} aria-label={title}>
              <h2 className={`${H2} px-6 pb-2 pt-6`}>{title}</h2>
              {items.map((item, i) => (
                <StayCard key={item.code ?? `${key}${i}`} item={item} locale={locale} inside={key === 'current'} />
              ))}
            </section>
          ),
      )}
      {past.length > 0 && (
        <section aria-label={t('guestMe.history')}>
          <h2 className={`${H2} px-6 pb-2 pt-6`}>{t('guestMe.history')}</h2>
          <div className="mx-2 my-4 divide-y divide-[#EDEDF2] rounded-[28px] bg-white px-2 py-2">
            {past.map((item, i) => (
              <HistoryRow key={item.code ?? `past${i}`} item={item} locale={locale} />
            ))}
          </div>
        </section>
      )}
    </>
  )
}

function Empty({ phone }: { phone: string }) {
  const { t } = useTranslation()
  return (
    <div className={`${CARD} flex flex-col items-center px-6 pb-6 pt-8 text-center`}>
      <span className="mb-4 flex h-[88px] w-[88px] items-center justify-center rounded-full bg-[#F3F3F6]">
        <CalendarCheck className="h-10 w-10" aria-hidden />
      </span>
      <h2 className="text-lg font-bold tracking-[-0.02em]">{t('guestMe.emptyTitle')}</h2>
      <p className={`mt-2 text-base leading-normal ${MUTE}`}>{t('guestMe.emptyText')}</p>
      <p className={`mt-2 text-sm leading-normal ${MUTE}`}>{t('guestMe.emptyOther', { phone: formatPhone(phone).replaceAll(' ', '\u00a0') })}</p>
      <Link to="/" className="mt-6 flex h-12 self-stretch items-center justify-center rounded-full bg-[#111114] px-6 text-base font-semibold text-white">
        {t('guestMe.findFlat')}
      </Link>
    </div>
  )
}

/** The place and the host: «ЖК «Нурлы Тау» · Алтын Хоум». */
function placeLine(item: GuestStayItem, t: TFunction): string {
  return [item.complex_name, t('guestMe.hostBy', { host: item.host })].filter(Boolean).join(' · ')
}

/** «18–22 января · 4 ночи», or «9 января, 15:00–18:00 · 3 часа» for a stay by the hour. */
function whenLine(item: GuestStayItem, locale: string, t: TFunction): string {
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' })
  const from = parseISO(item.check_in)
  const to = parseISO(item.check_out)
  const length = item.hours != null ? t('guest.hours', { count: item.hours }) : item.nights != null ? t('guest.nights', { count: item.nights }) : null
  const when = item.hours != null ? `${day.format(from)}, ${hourRange(item.check_in, item.check_out)}` : dateRange(day, from, to)
  return [when, length].filter(Boolean).join(' · ')
}

/** When the unpaid hold ends: the time today, the date and time another day. */
function holdOf(item: GuestStayItem, locale: string): string | null {
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' })
  return holdEnds(item.pay_until, format(new Date(), 'yyyy-MM-dd'), (iso) => day.format(parseISO(iso)))
}

function Chip({ item, locale }: { item: GuestStayItem; locale: string }) {
  const { t } = useTranslation()
  const chip = stayChip(item.state, holdOf(item, locale))
  if (!chip) return null
  const Icon = chip.tone === 'ok' ? CircleCheck : chip.tone === 'warn' ? Clock : null
  return (
    <span className={`inline-flex h-8 items-center gap-2 rounded-full px-3 text-xs font-semibold ${TONES[chip.tone]}`}>
      {Icon && <Icon className="h-4 w-4" aria-hidden />}
      {t(chip.key, chip.params)}
    </span>
  )
}

function StayCard({ item, locale, inside }: { item: GuestStayItem; locale: string; /** The stay goes on now: when it ends is what matters. */ inside: boolean }) {
  const { t } = useTranslation()
  const until = holdOf(item, locale)
  return (
    <article className="relative mx-2 my-4 rounded-[28px] bg-white p-2">
      <div className={`relative h-[150px] overflow-hidden rounded-[20px] ${item.photo_url ? 'bg-[#D9D9E0]' : 'bg-[#111114]'}`}>
        {item.photo_url && <GuestPhoto src={item.photo_url} sizes="(min-width: 768px) 700px, 100vw" alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,.1),rgba(0,0,0,.45)_50%,rgba(0,0,0,.8))]" aria-hidden />
        <span className="absolute start-3 top-3">
          <Chip item={item} locale={locale} />
        </span>
        <h3 dir="auto" className="font-guest-display absolute inset-x-4 bottom-4 line-clamp-2 text-2xl font-bold leading-[1.08] tracking-[-0.03em] text-white">
          {item.title}
        </h3>
      </div>
      <div className="px-3 pb-2 pt-3">
        <p dir="auto" className={`text-sm leading-snug ${MUTE}`}>{placeLine(item, t)}</p>
        <p className="mb-1 mt-2 text-lg font-semibold">{whenLine(item, locale, t)}</p>
        {item.hours == null && <p className={`text-sm ${MUTE}`}>{inside ? t('guestMe.checkOutUntil', { time: item.check_out.slice(11, 16) }) : t('guestMe.checkInFrom', { time: item.check_in.slice(11, 16) })}</p>}
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <b className="block text-lg tracking-[-0.02em]">{money(item.total_price, locale)}</b>
            {/* «Paid» is on the badge already. */}
            {item.state !== 'past' && item.state !== 'paid' && item.left_to_pay > 0 ? (
              <span className={`block text-sm ${MUTE}`}>{t('guestMe.leftToPay', { sum: money(item.left_to_pay, locale) })}</span>
            ) : null}
          </div>
          {item.code && (
            <Link
              to="/g/$code"
              params={{ code: item.code }}
              className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-[#111114] px-4 text-base font-semibold text-white after:absolute after:inset-0 after:rounded-[28px] after:content-['']"
            >
              {t('guestMe.openBooking')}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          )}
        </div>
        {item.state === 'waiting_deposit' && until && (
          <p className="mt-3 rounded-[20px] bg-[#FFF3DC] px-4 py-3 text-sm leading-snug text-[#6B4600]">{t('guestMe.depositNote', { until })}</p>
        )}
      </div>
    </article>
  )
}

function HistoryRow({ item, locale }: { item: GuestStayItem; locale: string }) {
  const { t } = useTranslation()
  const body = (
    <>
      <span className={`h-14 w-14 shrink-0 overflow-hidden rounded-[20px] ${item.photo_url ? 'bg-[#D9D9E0]' : 'bg-[#111114]'}`}>
        {item.photo_url && <GuestPhoto src={item.photo_url} sizes="56px" alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <b dir="auto" className="line-clamp-2 text-base leading-tight">{item.title}</b>
        <span dir="auto" className={`text-sm leading-snug ${MUTE}`}>{item.complex_name}</span>
        <span className={`text-sm leading-snug ${MUTE}`}>{whenLine(item, locale, t)}</span>
      </span>
      <Chip item={item} locale={locale} />
    </>
  )
  const row = 'flex min-h-20 items-center gap-3 p-2'
  return (
    <div>
      {item.code ? (
        <Link to="/g/$code" params={{ code: item.code }} className={row}>
          {body}
        </Link>
      ) : (
        <div className={row}>{body}</div>
      )}
      {item.host_slug && (
        <Link to="/$company" params={{ company: item.host_slug }} aria-label={`${t('guestMe.bookAgain')}: ${item.host}`} className="mb-2 ms-2 inline-flex h-11 items-center rounded-full bg-[#F3F3F6] px-4 text-sm font-semibold">
          {t('guestMe.bookAgain')}
        </Link>
      )}
    </div>
  )
}
