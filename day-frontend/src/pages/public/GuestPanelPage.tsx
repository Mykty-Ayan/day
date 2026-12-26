import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { isAxiosError } from 'axios'
import {
  CalendarClock,
  CalendarPlus,
  CalendarX2,
  CarTaxiFront,
  Check,
  CircleCheck,
  Clock,
  Copy,
  FileText,
  KeyRound,
  Lock,
  LogOut,
  MessageCircle,
  Phone,
  Play,
  Send,
  ScrollText,
  SearchCheck,
  Sofa,
  Sparkles,
  Sunrise,
  Wallet,
  Wifi,
  Wrench,
} from 'lucide-react'
import { getGuestPanel, markGuestLeft, type GuestMedia, type GuestPanel } from '../../api/public'
import { MASK } from '../../lib/clarity'
import { isInsideTelegram } from '../../lib/telegram'
import { holdEnds } from '../../lib/guest-me'
import { flatPath } from '../../lib/guest-links'
import { accessOpensAt, accessTimeReached, canReportLeaving, keepLinks, mapLinks, nightsOf, panelButtons, stageOf, waLink, type PanelButton } from '../../lib/guest-panel'
import { DEFAULT_ACCENT, dateRange, money, onAccent, retryNetwork, ruleItems } from '../../lib/public-stay'
import { GuestFrame, LoadFailed } from './GuestFrame'
import { GuestLink } from './GuestLink'
import { useAppBack, useBotLink } from './guest-app-hooks'
import { GuestMinibar } from './GuestMinibar'
import { GuestOrders } from './GuestOrders'
import { GuestServices } from './GuestServices'
import { MapButtons } from './MapButtons'
import { PhotoViewer } from './PhotoViewer'
import { NearbyList } from './NearbyList'
import { GuestPhoto } from './GuestPhoto'
import { PanelLoading } from './GuestSkeleton'
import { CARD, H2, MUTE } from './look'
import { Sheet } from './Sheet'
import { RuleList } from './HouseRules'
import { forgetPanel, keepPanel, keepToldLeft, keptPanel, toldLeft } from './kept-panel'
import { leaveFor } from './window-back'

// The mockup's blue when the company has no color of its own, as on the flat's page.

const ICONS: Record<PanelButton, typeof Wallet> = {
  pay: Wallet,
  earlyCheckIn: Sunrise,
  cannotGetIn: KeyRound,
  extend: CalendarPlus,
  lateCheckOut: Clock,
  cleaning: Sparkles,
  broken: Wrench,
  documents: FileText,
  changeDates: CalendarClock,
  cancel: CalendarX2,
  checkedOut: LogOut,
  question: MessageCircle,
}
// What the guest may need while staying: tiles on «In the flat».
const DURING: PanelButton[] = ['extend', 'lateCheckOut', 'cleaning', 'broken']

// On a laptop a stage is two columns, as Material's supporting pane: what the guest reads on the start,
// the short things beside it (the code, the Wi-Fi, the ways to ask). In the page the order is a phone's:
// first the aside's top, then the main part, then the rest of the aside.
const PANES = '@4xl/guest:grid @4xl/guest:grid-cols-[minmax(0,1fr)_400px] @4xl/guest:grid-rows-[auto_1fr] @4xl/guest:items-start'
const MAIN = '@4xl/guest:col-start-1 @4xl/guest:row-span-2 @4xl/guest:row-start-1'
const TOP = '@4xl/guest:col-start-2 @4xl/guest:row-start-1'
const SIDE = '@4xl/guest:col-start-2 @4xl/guest:row-start-2'

type Tab = 'in' | 'stay' | 'out'

/** A guest's own page for their booking, as the approved mockup (28.10): the stay and
 *  how long until it, then by stage: getting in, in the flat, leaving. */
export default function GuestPanelPage({ code }: { code: string }) {
  return (
    <GuestFrame only={['ru', 'kz', 'en']} overlay="page" personal wide>
      {(locale) => <Panel code={code} locale={locale} />}
    </GuestFrame>
  )
}

function Panel({ code, locale }: { code: string; locale: string }) {
  useAppBack()
  const { t } = useTranslation()
  const cache = useQueryClient()
  const panel = useQuery({
    queryKey: ['guest-panel', code],
    queryFn: async () => keepLinks(await getGuestPanel(code), cache.getQueryData<GuestPanel>(['guest-panel', code])),
    retry: retryNetwork,
    // Paid, confirmed, the way in open: a guest back from Kaspi or WhatsApp sees it as it is now.
    staleTime: 0,
    // Something is still owed: the page left open notices the payment by itself.
    refetchInterval: (query) => (query.state.data && !query.state.data.closed && (query.state.data.booking?.remaining ?? 0) > 0 ? 30_000 : false),
  })
  const gone = isAxiosError(panel.error) && panel.error.response?.status === 404
  useEffect(() => {
    if (panel.data) keepPanel(code, panel.data, panel.dataUpdatedAt)
    else if (gone) forgetPanel(code)
  }, [code, panel.data, panel.dataUpdatedAt, gone])
  const [kept] = useState(() => keptPanel(code))
  // No network, or a try that failed: what this phone had last, and since when, while the next try goes on.
  const cut = panel.fetchStatus === 'paused' || panel.failureCount > 0 || panel.isError
  if (!panel.data && kept && cut && !gone) {
    return (
      <>
        <div className="mx-2 mb-2 rounded-[20px] bg-[#FFF3DC] p-4 pe-24 text-sm text-[#6B4600]">
          <p role="status">{t('guestPanel.saved', { time: new Date(kept.at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) })}</p>
          <button type="button" onClick={() => void panel.refetch()} className="-mb-2 h-11 font-semibold underline underline-offset-4">
            {t('guest.retry')}
          </button>
        </div>
        <PanelView code={code} panel={kept.panel} locale={locale} receivedAt={kept.at} onRefresh={panel.refetch} />
      </>
    )
  }
  if (panel.isPending) return <PanelLoading />
  if (!panel.data) {
    return (
      <LoadFailed error={panel.error} onRetry={() => void panel.refetch()} gone={{ 404: t('guestPanel.notFound') }} page>
        <FindByNumber />
      </LoadFailed>
    )
  }
  return <PanelView code={code} panel={panel.data} locale={locale} receivedAt={panel.dataUpdatedAt} onRefresh={panel.refetch} />
}

/** A link that is not there any more: the bot finds the guest's bookings by their number. */
function FindByNumber() {
  const { t } = useTranslation()
  const chat = useBotLink()
  if (!chat) return null
  return (
    <>
      <p className={`text-sm ${MUTE}`}>{t('guestMe.openText')}</p>
      <a href={chat} className="flex h-12 items-center gap-2 rounded-full bg-white px-6 text-base font-semibold">
        <Send className="h-5 w-5" aria-hidden />
        {t('guestBook.openTelegram')}
      </a>
    </>
  )
}

// The stored times are the flat's wall clock: read them as such, whatever the phone's zone.
const wallClock = (iso: string) => new Date(`${iso.slice(0, 16)}:00`)

/** A copy button for one value the guest types into their phone (the Wi-Fi password). */
function CopyButton({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }}
      aria-label={`${copied ? t('guestPanel.copied') : t('guestPanel.copy')}: ${label}`}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${copied ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'bg-[#F3F3F6] text-[#111114]'}`}
    >
      {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
    </button>
  )
}

/** The departure checklist: the host's instructions, a line each, ticked on this phone only. */
function Checklist({ text, done, onDone }: { text: string; done: Set<number>; onDone: (done: Set<number>) => void }) {
  const { t } = useTranslation()
  const lines = text
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
  if (lines.length < 2) return <p dir="auto" className="whitespace-pre-line text-base leading-relaxed">{text}</p>
  return (
    <>
      <p className={`-mt-1 mb-2 text-sm ${MUTE}`}>
        {done.size === lines.length ? t('guestPanel.allDone') : t('guestPanel.doneOf', { done: done.size, total: lines.length })}
      </p>
      <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-[#F3F3F6]">
        <i className="block h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${(done.size / lines.length) * 100}%` }} />
      </div>
      {lines.map((line, n) => (
        <label key={n} className="flex cursor-pointer items-center gap-3 border-b border-[#E7E7ED] py-2 text-base last:border-0">
          <input
            type="checkbox"
            checked={done.has(n)}
            onChange={() => {
              const next = new Set(done)
              if (next.has(n)) next.delete(n)
              else next.add(n)
              onDone(next)
            }}
            className="h-6 w-6 shrink-0 rounded-xl accent-[var(--accent)]"
          />
          <span dir="auto" className={done.has(n) ? `${MUTE} line-through` : ''}>{line}</span>
        </label>
      ))}
    </>
  )
}

function PanelView({ code, panel, locale, receivedAt, onRefresh }: { code: string; panel: GuestPanel; locale: string; receivedAt: number; onRefresh: () => Promise<unknown> }) {
  const { t } = useTranslation()
  const [help, setHelp] = useState(false)
  // The photos and videos on the whole screen: the group tapped from, read from the panel so that a
  // refresh brings its new links, and the one shown.
  const [viewing, setViewing] = useState<{ of: (p: GuestPanel) => GuestMedia[] | undefined; at: number } | null>(null)
  const viewed = viewing?.of(panel) ?? []
  // A guest in a browser is offered the bot: it writes about the booking. Not on a closed one.
  const chat = useBotLink(!isInsideTelegram() && !panel.closed)
  // A second tap while the first «I have left» is on its way tells the host nothing new.
  const leaving = useRef(false)
  // Asked before it is told: the flat goes to the cleaner on it.
  const [askLeave, setAskLeave] = useState(false)
  // The departure's list, ticked: kept while another stage is open.
  const [ticked, setTicked] = useState<Set<number>>(new Set())
  const [left, setLeft] = useState<'sent' | 'failed' | null>(() => (toldLeft(code) ? 'sent' : null))
  const [telling, setTelling] = useState(false)
  const { booking: b, flat, access, company } = panel
  const stage = stageOf(panel)
  // The stage the guest is at opens first: before getting in, in the flat, leaving.
  const home: Tab = stage === 'departure' || stage === null ? 'out' : stage === 'stay' || b?.status === 'checked_in' ? 'stay' : 'in'
  const [picked, setTab] = useState<Tab | null>(null)
  const tab = picked ?? home
  // An order holds goods or services: while one is being picked, the other waits.
  const [goodsPicked, setGoodsPicked] = useState(false)
  const [servicesPicked, setServicesPicked] = useState(false)
  // The countdown moves with the clock.
  const [now, setNow] = useState(() => new Date())
  // The company's clock against the phone's at the answer: the countdown runs on the
  // company's wall clock whatever zone the phone is in.
  const skew = panel.now ? wallClock(panel.now).getTime() - receivedAt : 0
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const color = company?.accent_color ?? DEFAULT_ACCENT
  const style = {
    '--accent': color,
    '--on-accent': onAccent(color),
    '--accent-soft': `color-mix(in oklab, ${color} 16%, white)`,
  } as CSSProperties

  const longDay = (iso: string) => wallClock(iso).toLocaleDateString(locale, { day: 'numeric', month: 'long' })
  const shortDay = (iso: string) => wallClock(iso).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })
  const fullDay = (iso: string) => wallClock(iso).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })
  const dates = b ? `${longDay(b.check_in)} — ${longDay(b.check_out)}` : ''
  // «4–6 нояб.» under the hello, the dates in short as the mockup.
  const stayRange = b
    ? dateRange(new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }), wallClock(b.check_in), wallClock(b.check_out))
    : ''
  const checkIn = b?.check_in.slice(11, 16) ?? ''
  const checkOut = b?.check_out.slice(11, 16) ?? ''
  const buttons = panelButtons(panel)
  // «Cannot get in» comes first of them all; on arrival day it has a red card of its own too.
  const helpButtons = buttons.filter((k) => k !== 'pay' && !(k === 'checkedOut' && left === 'sent'))
  const maps = flat ? mapLinks(flat) : []
  // Under the address: the complex and the floor always, the entrance and the flat's number with the way in.
  const where = [
    flat?.complex_name,
    access?.entrance ? t('guestPanel.entrance', { n: access.entrance }) : null,
    access?.block ? t('guestPanel.block', { n: access.block }) : null,
    flat?.floor != null ? t('guestPanel.floor', { n: flat.floor }) : null,
    access?.apartment_number ? t('guestPanel.apartment', { n: access.apartment_number }) : null,
  ].filter(Boolean)
  // Yandex Go to the door, by the flat's point (Yandex's own link format, the app's redirect id).
  const taxi =
    flat?.latitude != null && flat.longitude != null
      ? `https://3.redirect.appmetrica.yandex.com/route?end-lat=${flat.latitude}&end-lon=${flat.longitude}&ref=day&appmetrica_tracking_id=1178268795219780156`
      : null
  // Extending: until the next guest arrives, when there is a free night after this stay.
  const freeUntil = b?.free_until && b.free_until > b.check_out.slice(0, 10) ? t('guestPanel.freeUntil', { day: longDay(`${b.free_until}T00:00`) }) : null
  // A later check-out the flat sells: until when, and for how much.
  const late = panel.late_check_out
  const lateUntil = late ? `${String(late.until_hour).padStart(2, '0')}:00` : null
  const lateHint = late
    ? [t('guestPanel.untilTime', { time: lateUntil }), late.price ? money(late.price, locale) : null].filter(Boolean).join(' · ')
    : null
  const hint = (key: PanelButton) => (key === 'extend' ? freeUntil : key === 'lateCheckOut' ? lateHint : null)
  const opensAt = accessOpensAt(panel)
  const paidInFull = b ? b.paid >= b.total : false
  // What is owed for orders on the tab (the minibar's, services) is the server's figure,
  // part of remaining: one rule for the guest's page, the Mini App and the booking card.
  const ordersDue = b?.orders_due ?? 0
  const due = b?.remaining ?? 0
  // Nobody's word yet that the dates are the guest's: what is asked for, and until when it can wait.
  const pending = b?.status === 'pending' && !panel.closed
  const toHold = pending && panel.deposit?.status === 'pending' ? panel.deposit.amount : null
  const holdUntil = holdEnds(b?.hold_until ?? null, panel.today, (day) => longDay(`${day}T00:00`))
  const timeReached = accessTimeReached(panel, new Date().toTimeString().slice(0, 5))

  function message(key: PanelButton): string {
    const intro = t('guestPanel.wa.intro', { name: panel.guest_name ?? '', dates, flat: flat?.name ?? '' })
    if (key === 'question') return intro
    if (key === 'pay' && toHold != null) return `${intro} ${t('guestPanel.wa.payDeposit', { amount: money(toHold, locale) })}`
    if (key === 'lateCheckOut' && late) {
      const ask = late.price
        ? t('guestPanel.wa.lateCheckOutPaid', { until: lateUntil, price: money(late.price, locale) })
        : t('guestPanel.wa.lateCheckOutFree', { until: lateUntil })
      return `${intro} ${ask}`
    }
    return `${intro} ${t(`guestPanel.wa.${key}`, { amount: money(b?.remaining ?? 0, locale), checkIn, checkOut })}`
  }
  const href = (key: PanelButton) => waLink(company!.whatsapp!, message(key))
  const callUs = `tel:+${(company?.whatsapp ?? '').replace(/\D/g, '')}`

  /** «I have left», after a yes: Day is told first (the host hears it, the flat gets a cleaning task) and the page
   *  says how it went; then WhatsApp opens, a failed request does not keep the guest from writing. */
  async function leave() {
    if (leaving.current) return
    leaving.current = true
    setTelling(true)
    try {
      await markGuestLeft(code)
      keepToldLeft(code)
      setLeft('sent')
    } catch {
      setLeft('failed')
    }
    leaving.current = false
    setTelling(false)
    setAskLeave(false)
    if (company?.whatsapp) leaveFor(href('checkedOut'))
  }

  const reason = (key: PanelButton) => {
    const Icon = ICONS[key]
    const row = 'flex min-h-14 items-center gap-3 rounded-[20px] px-2 text-start text-base font-medium text-[#111114] active:bg-[#F3F3F6]'
    const body = (
      <>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]">
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        {t(`guestPanel.buttons.${key}`)}
      </>
    )
    if (key === 'checkedOut') {
      return (
        <button key={key} type="button" onClick={() => { setHelp(false); setAskLeave(true) }} className={row}>
          {body}
        </button>
      )
    }
    return (
      <a key={key} href={href(key)} target="_blank" rel="noopener noreferrer" className={row}>
        {body}
      </a>
    )
  }

  // How long until the next step, by the flat's wall clock against the phone's: hours on
  // the day itself, days before. A guest in another time zone sees the hours off by it.
  function countdown(iso: string): string {
    const minutes = Math.round((wallClock(iso).getTime() - (now.getTime() + skew)) / 60_000)
    if (minutes <= 0) return ''
    if (iso.slice(0, 10) === panel.today) return t('guestPanel.inHours', { h: Math.floor(minutes / 60), m: minutes % 60 })
    const days = Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(panel.today)) / 86_400_000)
    return t('guestPanel.inDays', { count: days })
  }
  const heroLines = (): [string, string] => {
    if (!b || panel.closed) return ['', t('guestPanel.statusClosed')]
    // Past the check-out day and not closed yet: the host has not marked it.
    if (stage === null) return [t('guestPanel.leaveOn', { day: shortDay(b.check_out), time: checkOut }), t('guestPanel.timeToLeave')]
    if (stage === 'departure') return [t('guestPanel.leaveToday', { time: checkOut }), countdown(b.check_out) || t('guestPanel.timeToLeave')]
    if (stage === 'stay' || b.status === 'checked_in') return [t('guestPanel.leaveOn', { day: shortDay(b.check_out), time: checkOut }), t('guestPanel.welcome')]
    return [
      stage === 'arrival' ? t('guestPanel.arriveToday', { time: checkIn }) : t('guestPanel.arriveOn', { day: shortDay(b.check_in), time: checkIn }),
      // The hour has come: in with the way in open, else the code still waits for the payment.
      countdown(b.check_in) || (access ? t('guestPanel.canEnter') : t('guestPanel.doorAfterPay')),
    ]
  }
  const [line1, line2] = heroLines()
  // What the bot has still to tell of this booking; nothing, once the way in is open or the stay is ending.
  const botTells = access || stage === 'departure' || stage === null ? null : pending ? 'guestBook.openTelegramText' : 'guestPanel.telegramAccess'
  // On check-out, and still once the booking is closed: the deposit's fate and the flat to book again.
  // A deposit never paid on a booking that closed (a hold that ran out, a cancel) is no
  // money of the guest's: nothing to come back, nothing to show.
  const depositShown = panel.deposit && !(panel.closed && panel.deposit.status === 'pending')
  const depositCard = depositShown && panel.deposit ? (
                <section aria-label={t('guestPanel.deposit.title')} className={CARD}>
                  <h2 className={`${H2} mb-4`}>{t('guestPanel.deposit.title')}</h2>
                  <p className="text-[32px] font-bold tracking-[-0.03em]">{money(panel.deposit.status === 'partially_held' ? panel.deposit.amount - panel.deposit.held : panel.deposit.amount, locale)}</p>
                  <p className={`text-sm ${panel.deposit.status === 'returned' ? 'text-[#157A3A]' : MUTE}`}>
                    {t(`guestPanel.deposit.${panel.deposit.status}`, {
                      back: money(panel.deposit.amount - panel.deposit.held, locale),
                      held: money(panel.deposit.held, locale),
                    })}
                  </p>
                  {/* What was kept, line by line as the host wrote it, with the photos of it. */}
                  {!!panel.deposit.deductions?.length && (
                    <ul className="mt-4 flex flex-col gap-3" data-testid="deposit-deductions">
                      {panel.deposit.deductions.map((line, n) => (
                        <li key={n} className="flex flex-col gap-2 border-t border-[#F0F0F3] pt-3 first:border-0 first:pt-0">
                          <div className="flex items-baseline justify-between gap-3 text-base">
                            <span dir="auto" className="min-w-0 font-semibold">{line.reason}</span>
                            <span className="shrink-0 font-semibold tabular-nums">{money(line.amount, locale)}</span>
                          </div>
                          {line.photos.length > 0 && (
                            <div className="flex gap-2">
                              {line.photos.map((url, k) => (
                                <button
                                  key={url}
                                  type="button"
                                  onClick={() => setViewing({ of: (p) => p.deposit?.deductions?.[n]?.photos.map((photo) => ({ url: photo, caption: line.reason })), at: k })}
                                  className="block h-20 w-20 overflow-hidden rounded-[20px] bg-[#F3F3F6]"
                                >
                                  <img src={url} alt={t('guestPanel.deposit.photoOf', { reason: line.reason, n: k + 1 })} loading="lazy" className="h-full w-full object-cover" />
                                </button>
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {/* Paid and waiting for the stay's end: how it comes back, as the mockup. */}
                  {panel.deposit.status === 'paid' && (
                    <ol className="mt-4 flex flex-col gap-3">
                      {[
                        [LogOut, t('guestPanel.deposit.step1', { time: checkOut })],
                        [SearchCheck, t('guestPanel.deposit.step2')],
                        [Wallet, t('guestPanel.deposit.step3')],
                      ].map(([Icon, text], n) => {
                        const StepIcon = Icon as typeof Wallet
                        return (
                          <li key={n} className="flex items-center gap-3 text-base font-semibold">
                            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${n === 0 ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'bg-[#F3F3F6]'}`}>
                              <StepIcon className="h-4 w-4" aria-hidden />
                            </span>
                            {text as string}
                          </li>
                        )
                      })}
                    </ol>
                  )}
                </section>
              ) : null
  const againCard = flat?.code && company ? (
                <section className={CARD}>
                  <b className="block text-lg">{t('guestPanel.again.title')}</b>
                  <p className={`mt-1 text-sm leading-relaxed ${MUTE}`}>{t('guestPanel.again.text')}</p>
                  <GuestLink href={flatPath(company.slug, flat.code)} className="mt-4 flex min-h-12 items-center justify-center rounded-full bg-[var(--accent)] px-4 py-2 text-center text-base font-semibold leading-tight text-[var(--on-accent)]">
                    {t('guestPanel.again.open')}
                  </GuestLink>
                </section>
              ) : null
  // Services and the orders stand by the minibar during the stay (the server sends a menu,
  // empty or not); before it, after the booking's own things on the way in.
  const ordersTab: Tab = panel.menu || home !== 'in' ? 'stay' : 'in'
  const services = panel.services?.length ? (
    <div id="services" className="mx-2 my-4 scroll-mt-16">
      <GuestServices code={code} services={panel.services} minibar={panel.minibar} locale={locale} blocked={goodsPicked} onCart={setServicesPicked} />
    </div>
  ) : null
  const orders = panel.orders?.length ? (
    <div className="mx-2 my-4">
      <GuestOrders code={code} orders={panel.orders} locale={locale} />
    </div>
  ) : null
  // The stay's stage has a main part only with something to order or to learn; without it one column.
  const lead = Boolean(access?.howto?.length || panel.menu?.length || (ordersTab === 'stay' && (services || orders)))
  const chip = 'inline-flex h-8 items-center gap-2 rounded-full bg-white/20 px-3 text-xs font-semibold backdrop-blur-md'

  const rulesCard = flat?.house_rules && (
    <section className={CARD}>
      <h2 className={`${H2} mb-4`}>{t('guestPanel.rules')}</h2>
      {ruleItems(flat.house_rules) ? (
        <RuleList text={flat.house_rules} />
      ) : (
        <p dir="auto" className="flex items-start gap-3 whitespace-pre-line text-base leading-relaxed">
          <ScrollText className={`mt-1 h-5 w-5 shrink-0 ${MUTE}`} aria-hidden />
          {flat.house_rules}
        </p>
      )}
    </section>
  )
  const wifi = access && (access.wifi_name || access.wifi_password) && (
    <div className="flex min-w-0 flex-col gap-2 rounded-[28px] bg-white p-4">
      <div className="flex items-center justify-between">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F3F3F6]"><Wifi className="h-5 w-5" aria-hidden /></span>
        {access.wifi_password && <CopyButton label={t('guestPanel.wifiPassword')} value={access.wifi_password} />}
      </div>
      {access.wifi_name && (
        <span className={`text-sm ${MUTE}`}>
          <span dir="ltr" className="break-all">{access.wifi_name}</span>
          {access.wifi_password && ` · ${t('guestPanel.password')}`}
        </span>
      )}
      <b dir="ltr" className="break-all text-lg">{access.wifi_password ?? access.wifi_name}</b>
      {!access.wifi_password && access.wifi_name && <CopyButton label={t('guestPanel.wifiNetwork')} value={access.wifi_name} />}
    </div>
  )

  return (
    <main style={style} className={`min-h-screen bg-[#EDEDF2] text-[#111114] ${helpButtons.length > 0 && !panel.closed ? 'pb-28' : 'pb-8'}`}>
      <div className="mx-auto max-w-[480px] @2xl/guest:max-w-[720px] @4xl/guest:max-w-none">
      {/* Hello and the stay in a line; the language button floats at its end (GuestFrame). */}
      <div className="flex items-center gap-3 px-4 pb-1 pe-24 pt-4">
        <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-lg font-bold text-[color-mix(in_oklab,var(--accent)_80%,black)]">
          {(panel.guest_name ?? flat?.name ?? '·').trim().charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0">
          {/* By the first name, as a host greets: «Дана К.» is said «Дана». */}
          {panel.guest_name && <p className="text-lg font-bold tracking-[-0.02em] [overflow-wrap:anywhere]">{t('guestPanel.hello', { name: panel.guest_name.trim().split(/\s+/)[0] })}</p>}
          {/* The dot stays with the name when the dates go to the next line. */}
          <div className={`text-sm leading-snug ${MUTE}`}>
            <h1 dir="auto" className="inline [overflow-wrap:anywhere]">{flat?.name}</h1>
            {b && <>{'\u00a0· '}<span className="whitespace-nowrap">{stayRange}</span></>}
          </div>
        </div>
      </div>

      {/* The flat's photo with how long until the next step, as the mockup. */}
      <section aria-label={t('guestPanel.trip')} className={`relative m-2 h-[236px] overflow-hidden rounded-[28px] text-white @2xl/guest:h-[320px] ${flat?.photo_url ? 'bg-[#D9D9E0]' : 'bg-[#111114]'}`}>
        {flat?.photo_url && <GuestPhoto src={flat.photo_url} sizes="(min-width: 1240px) 1240px, 100vw" alt="" className="absolute inset-0 h-full w-full object-cover" fetchPriority="high" />}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,.1),rgba(0,0,0,.6)_55%,rgba(0,0,0,.8))]" aria-hidden />
        <div className="absolute inset-x-4 bottom-4">
          {line1 && <p className="text-base font-semibold">{line1}</p>}
          <p className="font-guest-display mb-3 mt-1 text-[32px] font-bold leading-[1.1] tracking-[-0.03em]">{line2}</p>
          {b && (
            <div className="flex flex-wrap gap-2">
              <span className={chip}>
                {b.rental_mode === 'hourly' ? `${checkIn}–${checkOut}` : t('guestPanel.nights', { count: nightsOf(b) })}
              </span>
              {!panel.closed && (b.status === 'confirmed' || b.status === 'checked_in') && (
                <span className={`${chip} !bg-sun text-sun-ink`}>
                  <CircleCheck className="h-3.5 w-3.5" aria-hidden />
                  {t('guestPanel.confirmed')}
                </span>
              )}
              {pending ? (
                <span className={`${chip} !bg-[#FFF3DC] text-[#8A5A00]`}>
                  {toHold == null ? t('guestPanel.minibar.state.new') : holdUntil ? t('guestMe.stateWaitingUntil', { until: holdUntil }) : t('guestMe.stateWaiting')}
                </span>
              ) : !panel.closed &&
                (b.remaining > 0 ? (
                  <span className={`${chip} !bg-[#FFF3DC] text-[#8A5A00]`}>{t('guestPanel.statusDue', { amount: money(b.remaining, locale) })}</span>
                ) : (
                  <span className={chip}>
                    <CircleCheck className="h-3.5 w-3.5 text-[#4ADE80]" aria-hidden />
                    {t('guestPanel.statusPaid')}
                  </span>
                ))}
            </div>
          )}
        </div>
      </section>

      {panel.closed ? (
        <div className={PANES}>
          <section className={`${CARD} ${MAIN}`}>
            <p role="status" className="text-base text-[#2A2A30]">{t('guestPanel.closed')}</p>
            {helpButtons.length > 0 && <div className="mt-3 flex flex-col">{helpButtons.map(reason)}</div>}
          </section>
          <div className={TOP}>
            {depositCard}
            {againCard}
          </div>
        </div>
      ) : (
        <>
          {/* What is owed shows on every stage: orders on the tab are part of it. */}
      {b && due > 0 && (
        <section aria-label={t('guestPanel.payment')} className={`${CARD} @4xl/guest:max-w-[560px]`}>
          {toHold != null ? (
            // Before the deposit the booking is not the guest's yet: the sum that makes it so comes first.
            <>
              <h2 className={`${H2} mb-4`}>{t('guestMe.stateWaiting')}</h2>
              <p data-testid="guest-to-hold" className="text-[32px] font-bold tabular-nums tracking-[-0.03em]">{money(toHold, locale)}</p>
              <p className="mt-1 text-base">{t('guestBook.step1')} {holdUntil ? t('guestMe.depositNote', { until: holdUntil }) : t('guestBook.depositWhy')}</p>
              <p className={`mt-1 text-sm ${MUTE}`}>{t('guestBook.nightsAtCheckIn', { total: money(b.total, locale) })}</p>
            </>
          ) : (
            <>
              <h2 className={`${H2} mb-4`}>{t('guestPanel.payment')}</h2>
              <p data-testid="guest-remaining" className="text-[32px] font-bold tabular-nums tracking-[-0.03em]">{money(due, locale)}</p>
              <p className={`text-sm ${MUTE}`}>{t('guestPanel.paid', { paid: money(b.paid, locale), total: money(b.total, locale) })}</p>
            </>
          )}
          {ordersDue > 0 && (
            <p data-testid="guest-orders-due" className={`text-sm ${MUTE}`}>{t('guestPanel.ordersDue', { amount: money(ordersDue, locale) })}</p>
          )}
          {buttons.includes('pay') && (
            <a
              href={href('pay')}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 flex min-h-12 items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-center text-balance text-base font-semibold leading-tight text-[var(--on-accent)]"
            >
              <MessageCircle className="h-5 w-5 shrink-0" aria-hidden />
              {t(toHold != null ? 'guestBook.noInvoice' : 'guestPanel.buttons.pay')}
            </a>
          )}
        </section>
      )}

          {/* Above the cards only: the help bar and the minibar's cart float over the stages
              when the two meet near the bottom of the screen. */}
          <div className="sticky top-0 z-[1] bg-[linear-gradient(#EDEDF2_80%,transparent)] px-2 pb-2 pt-2 @4xl/guest:flex @4xl/guest:items-center @4xl/guest:justify-between @4xl/guest:gap-4">
            {helpButtons.length > 0 && (
              // As the mockup: help is one tap away on every stage. Before the stages in the page,
              // so the minibar's cart, later, floats over it.
              // On a laptop it has a place of its own, in line with the stages: floating, it lay over the short column.
              // The cart's bar takes its place on a phone while something is picked.
              <div className={`fixed inset-x-0 bottom-0 z-sticky px-3 pb-[max(8px,env(safe-area-inset-bottom))] pt-2 ${goodsPicked || servicesPicked ? '@max-4xl/guest:hidden' : ''} @4xl/guest:static @4xl/guest:order-2 @4xl/guest:w-[384px] @4xl/guest:p-0`}>
                <div className="mx-auto flex max-w-[460px] items-center justify-between gap-2 rounded-full bg-white/90 py-2 pe-2 ps-4 shadow-[0_10px_30px_rgba(17,17,20,0.12)] backdrop-blur-xl">
                  {/* «Нужна помощь?» is never cut: below 390px the button gives up its round icon for it,
                      and a label longer still wraps rather than ends in «…». */}
                  <div className="min-w-0">
                    <b className="block text-base leading-5">{t('guestPanel.needHelp')}</b>
                    <span className={`block text-sm ${MUTE}`}>{t('guestPanel.inWhatsApp')}</span>
                  </div>
                  <button type="button" onClick={() => setHelp(true)} className="flex h-14 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-[var(--accent)] pe-2 ps-4 text-base font-semibold text-[var(--on-accent)] max-[389px]:pe-4">
                    {t('guestPanel.writeHost')}
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--on-accent)_20%,transparent)] max-[389px]:hidden">
                      <MessageCircle className="h-5 w-5" aria-hidden />
                    </span>
                  </button>
                </div>
              </div>
            )}
            <div role="tablist" aria-label={t('guestPanel.stages')} className="grid grid-cols-3 rounded-[20px] bg-[#E2E2E9] p-1 @4xl/guest:w-[560px]">
              {(
                [
                  ['in', KeyRound, t('guestPanel.tabs.in')],
                  ['stay', Sofa, t('guestPanel.tabs.stay')],
                  ['out', LogOut, t('guestPanel.tabs.out')],
                ] as const
              ).map(([key, Icon, label], n, all) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  id={`stage-tab-${key}`}
                  aria-controls={`stage-${key}`}
                  aria-selected={tab === key}
                  tabIndex={tab === key ? 0 : -1}
                  onClick={() => setTab(key)}
                  onKeyDown={(e) => {
                    // Arrows, in the reading direction, and Home/End move to a tab and open it.
                    const rtl = document.documentElement.dir === 'rtl'
                    const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[e.key]
                    const to = step ? (n + step + all.length) % all.length : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null
                    if (to === null) return
                    e.preventDefault()
                    setTab(all[to][0])
                    document.getElementById(`stage-tab-${all[to][0]}`)?.focus()
                  }}
                  className={`flex h-10 items-center justify-center gap-2 rounded-xl text-sm font-semibold ${
                    // A tab not picked sits on the tab bar's grey: a shade darker than the page's grey text.
                    tab === key ? 'bg-white text-[#111114] shadow-[0_1px_4px_rgba(17,17,20,0.12)]' : 'text-[#5C5C66]'
                  }`}
                >
                  {/* Under 390px the icon gives its room to the word: «В квартире» is not cut. */}
                  <Icon className="h-4 w-4 shrink-0 max-[389px]:hidden" aria-hidden />
                  <span className="min-w-0 text-center leading-tight">{label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Kept mounted while another stage is open: the services picked before the stay stay picked. */}
          <div role="tabpanel" id="stage-in" aria-labelledby="stage-tab-in" hidden={tab !== 'in'}>
            {tab === 'in' && (
            <>
              <div className={PANES}>
                {/* The way in first and whole in one card: the stay's code, large, and how to use it; or what it waits for. */}
                {(!access || access.door_code || access.instructions || access.facts.length > 0) && (
                  <section id="check-in" aria-label={t('guestPanel.checkIn')} className={`mx-2 my-4 flex min-w-0 scroll-mt-16 flex-col gap-4 rounded-[28px] bg-[#111114] p-4 text-white @2xl/guest:p-6 ${TOP}`}>
                    {access?.door_code && (
                      <div data-testid="door-code" className="flex min-w-0 items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="flex items-center gap-2 text-sm font-semibold text-white/70">
                            <KeyRound className="h-4 w-4" aria-hidden />
                            {t('guestPanel.doorCode')}
                          </span>
                          <b dir="ltr" {...MASK} className="mt-1 block break-all text-[32px] font-bold leading-tight tracking-[0.12em] tabular-nums">{access.door_code}</b>
                        </div>
                        <CopyButton label={t('guestPanel.doorCode')} value={access.door_code} />
                      </div>
                    )}
                    {access ? (
                      (access.instructions || access.facts.length > 0) && (
                        <div className="flex flex-col gap-3 motion-safe:animate-[fade-in_400ms_ease-out]">
                          <h2 className="text-sm font-semibold text-white/70">{t('guestPanel.checkIn')}</h2>
                          {access.instructions && <p dir="auto" className="whitespace-pre-line text-base leading-normal">{access.instructions}</p>}
                          {access.facts.map((fact) => (
                            <p key={fact} dir="auto" className="hyphens-auto whitespace-pre-line rounded-xl bg-white/[0.12] px-3 py-2 text-base font-semibold [overflow-wrap:anywhere]">{fact}</p>
                          ))}
                        </div>
                      )
                    ) : (
                      <div className="flex flex-col gap-3">
                        <h2 className="flex items-center gap-2 text-lg font-semibold">
                          <Lock className="h-5 w-5 shrink-0 text-[#8FA8FF]" aria-hidden />
                          {t('guestPanel.checkIn')}
                        </h2>
                        <p className="text-base leading-normal text-white/70">{t('guestPanel.doorLater')}</p>
                        <ul className="flex flex-col gap-2 text-base">
                          <li className="flex items-center gap-2">
                            {paidInFull ? <Check className="h-5 w-5 shrink-0 text-[#4ADE80]" aria-hidden /> : <span className="h-5 w-5 shrink-0 rounded-full border-2 border-white/40" aria-hidden />}
                            <span className={paidInFull ? 'text-white/70' : ''}>{t('guestPanel.stepPaid')}</span>
                          </li>
                          {opensAt && (
                            <li className="flex items-center gap-2">
                              {timeReached ? <Check className="h-5 w-5 shrink-0 text-[#4ADE80]" aria-hidden /> : <Clock className="h-5 w-5 shrink-0 text-white/40" aria-hidden />}
                              <span className={timeReached ? 'text-white/70' : ''}>
                                {timeReached
                                  ? t('guestPanel.stepTimeDone', { hours: panel.lead_hours })
                                  : t('guestPanel.stepTime', { when: `${longDay(opensAt)}, ${opensAt.slice(11, 16)}`, hours: panel.lead_hours })}
                              </span>
                            </li>
                          )}
                        </ul>
                      </div>
                    )}
                  </section>
                )}

                {/* Then as the guest goes: to the house, up to the door, through it. */}
                <div className={MAIN}>
                  {flat && (flat.address || maps.length > 0 || where.length > 0 || panel.address_open === false || flat.parking) && (
                    <section aria-label={t('guestPanel.address')} className={CARD}>
                      <h2 className={`${H2} mb-4`}>{t('guestPanel.address')}</h2>
                      {flat.address && (
                        <div className="flex items-start justify-between gap-3">
                          <p dir="auto" className="min-w-0 pt-2 text-lg font-semibold leading-tight">{flat.address}</p>
                          <CopyButton label={t('guestPanel.address')} value={flat.address} />
                        </div>
                      )}
                      {where.length > 0 && <p dir="auto" className={`mt-1 text-sm ${MUTE}`}>{where.join(' · ')}</p>}
                      {/* Before anything is paid the server sends the complex only: say when the rest comes. */}
                      {panel.address_open === false && <p className={`mt-1 text-sm ${MUTE}`}>{t('guestPanel.addressAfterPay')}</p>}
                      {flat.parking && (
                        <p dir="auto" className="mt-2 text-base">
                          <span className="font-semibold">{t('guest.parking')}</span> {flat.parking}
                        </p>
                      )}
                      {maps.length > 0 && (
                        <div className="mt-3">
                          <MapButtons links={maps} />
                        </div>
                      )}
                      {taxi && (
                        <a href={taxi} target="_blank" rel="noopener noreferrer" className="mt-2 flex h-12 items-center justify-center gap-2 rounded-full bg-[#F3F3F6] text-base font-semibold">
                          <CarTaxiFront className="h-5 w-5" aria-hidden />
                          {t('guestPanel.taxi')}
                        </a>
                      )}
                    </section>
                  )}
                  {/* The path to the door, as the mockup: the owner's check-in photos, a step each.
                      It comes without the full payment: a guest who pays on arrival has to find the flat. */}
                  {!!panel.path?.length && (
                    <section aria-label={t('guestPanel.path')} className={CARD}>
                      <h2 className={`${H2} mb-4`}>{t('guestPanel.path')}</h2>
                      <ol className="flex flex-col">
                        {panel.path.map((photo, n) => (
                          <li key={n} className="relative grid grid-cols-[32px_80px_1fr] items-start gap-3 pb-4 last:pb-0">
                            {n < panel.path!.length - 1 && <span aria-hidden className="absolute bottom-0 start-[15px] top-8 w-0.5 bg-[#E4E4EA]" />}
                            <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[#111114] text-sm font-bold text-white">{n + 1}</span>
                            <MediaThumb item={photo} label={photo.caption ?? t('guestPanel.pathStep', { n: n + 1 })} className="h-20 w-20 rounded-[20px]" onOpen={() => setViewing({ of: (p) => p.path, at: n })} />
                            {photo.caption && <p dir="auto" className="pt-1 text-base font-semibold leading-snug">{photo.caption}</p>}
                          </li>
                        ))}
                      </ol>
                    </section>
                  )}
                  {!!access?.door?.length && <MediaGrid title={t('guestPanel.door')} items={access.door} testId="door-media" onOpen={(at) => setViewing({ of: (p) => p.access?.door, at })} />}
                </div>

                <div className={SIDE}>
                  {buttons.includes('cannotGetIn') && stage === 'arrival' && (
                    <section aria-label={t('guestPanel.buttons.cannotGetIn')} className="mx-2 my-4 rounded-[28px] bg-red-700 p-4 text-white">
                      <div className="flex items-center gap-3">
                        <KeyRound className="h-6 w-6 shrink-0" aria-hidden />
                        <div className="min-w-0">
                          <p className="text-base font-semibold">{t('guestPanel.buttons.cannotGetIn')}</p>
                          <p className="text-sm">{t('guestPanel.cannotGetInHint')}</p>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <a href={href('cannotGetIn')} target="_blank" rel="noopener noreferrer" className="flex h-12 flex-1 basis-32 items-center justify-center gap-2 rounded-full bg-white px-2 text-base font-semibold text-red-700">
                          <MessageCircle className="h-5 w-5 shrink-0" aria-hidden />
                          {t('guestPanel.write')}
                        </a>
                        <a href={callUs} className="flex h-12 flex-1 basis-32 items-center justify-center gap-2 rounded-full bg-white px-2 text-base font-semibold text-red-700">
                          <Phone className="h-5 w-5 shrink-0" aria-hidden />
                          {t('guestPanel.call')}
                        </a>
                      </div>
                    </section>
                  )}
                  <div className="mx-2 my-4 grid grid-cols-2 gap-2">
                    {wifi || (
                      <div className="flex min-w-0 flex-col gap-2 rounded-[28px] bg-white p-4">
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F3F3F6] text-[#6B6B74]"><Lock className="h-5 w-5" aria-hidden /></span>
                        <span className={`text-sm ${MUTE}`}>{t('guestPanel.quick.wifi')}</span>
                        <p className="text-sm font-semibold leading-snug">{t('guestPanel.wifiLater')}</p>
                      </div>
                    )}
                    {b && (
                      <div className="flex min-w-0 flex-col gap-2 rounded-[28px] bg-white p-4">
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F3F3F6]"><Clock className="h-5 w-5" aria-hidden /></span>
                        <span className={`text-sm ${MUTE}`}>{t('guestPanel.checkInLabel')} · {shortDay(b.check_in)}</span>
                        <b className="text-lg">{t('guestPanel.fromTime', { time: checkIn })}</b>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
            )}
            {tab === 'in' && home === 'in' && rulesCard}
            {ordersTab === 'in' && services}
            {ordersTab === 'in' && orders}
          </div>

          {/* Kept mounted while another stage is open: the minibar's cart and note stay as the guest left them. */}
          <div role="tabpanel" id="stage-stay" aria-labelledby="stage-tab-stay" hidden={tab !== 'stay'}>
            <div className={lead ? PANES : ''}>
              {tab === 'stay' && (wifi || access?.door_code) && (
                <div className={`mx-2 my-4 grid gap-2 ${wifi && access?.door_code ? 'grid-cols-2' : ''} ${TOP}`}>
                  {access?.door_code && (
                    <div data-testid="stay-code" className="flex min-w-0 flex-col gap-2 rounded-[28px] bg-white p-4">
                      <div className="flex items-center justify-between">
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F3F3F6]"><KeyRound className="h-5 w-5" aria-hidden /></span>
                        <CopyButton label={t('guestPanel.doorCode')} value={access.door_code} />
                      </div>
                      <span className={`text-sm ${MUTE}`}>{t('guestPanel.doorCode')}</span>
                      <b dir="ltr" {...MASK} className="break-all text-lg tabular-nums">{access.door_code}</b>
                    </div>
                  )}
                  {wifi}
                </div>
              )}
              <div className={MAIN}>
              {tab === 'stay' && !!access?.howto?.length && (
                <MediaGrid title={t('guestPanel.howto')} items={access.howto} testId="howto-media" onOpen={(at) => setViewing({ of: (p) => p.access?.howto, at })} />
              )}
              {/* An empty minibar is not shown: nothing to order. */}
              {!!panel.menu?.length && (
                <div id="minibar" className="mx-2 my-4 scroll-mt-16">
                  <GuestMinibar code={code} menu={panel.menu} minibar={panel.minibar} locale={locale} blocked={servicesPicked} onCart={setGoodsPicked} />
                </div>
              )}
              {ordersTab === 'stay' && services}
              {ordersTab === 'stay' && orders}
              </div>
              <div className={SIDE}>
              {tab === 'stay' && DURING.some((k) => buttons.includes(k)) && (
                <section className={CARD}>
                  <h2 className={`${H2} mb-4`}>{t('guestPanel.needMore')}</h2>
                  <div className="grid grid-cols-2 gap-2">
                    {DURING.filter((k) => buttons.includes(k)).map((key) => {
                      const Icon = ICONS[key]
                      return (
                        <a key={key} href={href(key)} target="_blank" rel="noopener noreferrer" className="flex min-w-0 flex-col gap-3 hyphens-auto rounded-[20px] bg-[#F3F3F6] p-3 text-sm font-semibold leading-tight [overflow-wrap:anywhere]">
                          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white"><Icon className="h-5 w-5" aria-hidden /></span>
                          {t(`guestPanel.buttons.${key}`)}
                          {hint(key) && <span className={`-mt-2 text-xs font-normal ${MUTE}`}>{hint(key)}</span>}
                        </a>
                      )
                    })}
                  </div>
                </section>
              )}
              {tab === 'stay' && !!flat?.nearby?.length && (
                <section aria-label={t('guestPanel.nearby')} className={CARD}>
                  <h2 className={`${H2} mb-4`}>{t('guestPanel.nearby')}</h2>
                  <NearbyList places={flat.nearby} shown={4} />
                </section>
              )}
              {tab === 'stay' && rulesCard}
              </div>
            </div>
          </div>

          {tab === 'out' && b && (
            <div role="tabpanel" id="stage-out" aria-labelledby="stage-tab-out" className={PANES}>
              <div className={MAIN}>
              {/* Dark on its own: CARD's white would win over another background in the stylesheet. */}
              <section data-testid="leave-card" className="mx-2 my-4 rounded-[28px] bg-[#111114] p-4 text-white @2xl/guest:p-6">
                <p className="text-sm font-semibold text-white/70">{t('guestPanel.checkOutLabel')}</p>
                <p className="mb-1 mt-2 text-2xl font-bold leading-[1.15] tracking-[-0.03em] first-letter:uppercase">
                  {fullDay(b.check_out)}, {t('guestPanel.untilTime', { time: checkOut })}
                </p>
                {countdown(b.check_out) && <p className="text-sm text-white/65">{countdown(b.check_out)}</p>}
                {(['extend', 'lateCheckOut'] as const).some((k) => buttons.includes(k)) && (
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    {(['extend', 'lateCheckOut'] as const)
                      .filter((k) => buttons.includes(k))
                      .map((key) => {
                        const Icon = ICONS[key]
                        return (
                          <a key={key} href={href(key)} target="_blank" rel="noopener noreferrer" className="flex min-w-0 flex-col gap-2 hyphens-auto rounded-[20px] bg-white/10 p-3 text-base font-semibold leading-tight [overflow-wrap:anywhere]">
                            <Icon className="h-5 w-5 text-[#8FA8FF]" aria-hidden />
                            {t(`guestPanel.buttons.${key}`)}
                            {hint(key) && <span className="text-xs font-normal text-white/60">{hint(key)}</span>}
                          </a>
                        )
                      })}
                  </div>
                )}
              </section>

              {(flat?.check_out_instructions || canReportLeaving(panel)) && (
                <section className={CARD}>
                  <h2 className={`${H2} mb-4`}>{t('guestPanel.beforeLeaving')}</h2>
                  {flat?.check_out_instructions && <Checklist text={flat.check_out_instructions} done={ticked} onDone={setTicked} />}
                  {canReportLeaving(panel) && left === 'sent' ? (
                    <p role="status" className="mt-4 rounded-[20px] bg-[#E8F7EE] px-4 py-3 text-base font-medium text-[#17663A]">{t('guestPanel.leftSent')}</p>
                  ) : canReportLeaving(panel) ? (
                    <>
                      <button type="button" onClick={() => setAskLeave(true)} className="mt-4 flex h-12 w-full items-center justify-center rounded-full bg-[var(--accent)] text-base font-semibold text-[var(--on-accent)]">
                        {t('guestPanel.buttons.checkedOut')}
                      </button>
                      {left === 'failed' && <p role="alert" className="mt-2 text-sm text-[#8A5A00]">{t('guestPanel.leftFailed')}</p>}
                    </>
                  ) : null}
                </section>
              )}

              </div>
              <div className={TOP}>
              {depositCard}

              <section className={CARD}>
                <h2 className={`${H2} mb-4`}>{t('guestPanel.payment')}</h2>
                <p className="flex justify-between py-2 text-base">
                  <span>{b.rental_mode === 'hourly' ? `${checkIn}–${checkOut}` : t('guestPanel.nights', { count: nightsOf(b) })}</span>
                  <b className="font-semibold">{money(b.total, locale)}</b>
                </p>
                {ordersDue > 0 && <p className={`py-2 text-base ${MUTE}`}>{t('guestPanel.ordersDue', { amount: money(ordersDue, locale) })}</p>}
                <p className="flex justify-between py-2 text-base">
                  <span>{b.remaining > 0 ? t('guestPanel.left') : t('guestPanel.statusPaid')}</span>
                  <b className={`font-semibold ${b.remaining > 0 ? 'text-[#8A5A00]' : 'text-[#157A3A]'}`}>{money(b.remaining > 0 ? b.remaining : b.paid, locale)}</b>
                </p>
              </section>

              {againCard}
              </div>
            </div>
          )}

          {chat && botTells && !isInsideTelegram() && (
            <section data-testid="telegram-card" className="mx-2 my-4 rounded-[28px] bg-[#111114] p-4 text-white @2xl/guest:p-6 @4xl/guest:max-w-[560px]">
              <h2 className="font-guest-display text-2xl font-bold tracking-[-0.025em]">{t('guestPanel.telegramTitle')}</h2>
              <p className="mt-2 text-base leading-snug text-white/75">{t(botTells)}</p>
              <a href={chat} className="mt-4 flex h-12 items-center justify-center gap-2 rounded-full bg-white text-base font-semibold text-[#111114]">
                <Send className="h-5 w-5" aria-hidden />
                {t('guestBook.openTelegram')}
              </a>
            </section>
          )}
        </>
      )}
      </div>

      {askLeave && (
        <Sheet title={t('guestPanel.leaveAsk')} width="sm" onClose={() => setAskLeave(false)}>
          <p className="mb-4 text-base">{t('guestPanel.leaveAskText')}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void leave()} disabled={telling} aria-busy={telling} className="h-12 flex-1 basis-32 rounded-full bg-[var(--accent)] px-4 text-base font-semibold text-[var(--on-accent)] disabled:opacity-60">
              {t('guestPanel.leaveYes')}
            </button>
            <button type="button" onClick={() => setAskLeave(false)} className="h-12 flex-1 basis-32 rounded-full bg-[#F3F3F6] px-4 text-base font-semibold">
              {t('guestPanel.leaveNo')}
            </button>
          </div>
        </Sheet>
      )}
      {help && (
        <Sheet title={t('guestPanel.contact')} onClose={() => setHelp(false)}>
          <p className={`mb-2 text-sm ${MUTE}`}>{t('guestPanel.helpHint')}</p>
          <div className="flex flex-col">
            {helpButtons.map(reason)}
            <a href={callUs} className="flex min-h-14 items-center gap-3 rounded-[20px] px-2 text-base font-medium active:bg-[#F3F3F6]">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]">
                <Phone className="h-5 w-5" aria-hidden />
              </span>
              {t('guestPanel.call')}
            </a>
          </div>
        </Sheet>
      )}
      {viewing && viewed.length > 0 && <PhotoViewer photos={viewed} at={viewing.at} onAt={(at) => setViewing({ ...viewing, at })} onClose={() => setViewing(null)} onRefresh={onRefresh} />}
    </main>
  )
}

/** A check-in photo or video, small: a tap opens it on the whole screen, in the page itself. */
function MediaThumb({ item, label, className, onOpen }: { item: GuestMedia; label: string; className: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} aria-label={item.kind === 'video' ? label : undefined} className={`relative block overflow-hidden bg-[#F3F3F6] ${className}`}>
      {item.kind === 'video' ? (
        <>
          {/* The first frame as the picture: the phone loads only the start of the file. */}
          <video src={`${item.url}#t=0.1`} muted playsInline preload="metadata" className="h-full w-full object-cover" aria-hidden />
          <span className="absolute inset-0 flex items-center justify-center" aria-hidden>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white">
              <Play className="h-4 w-4 fill-current" />
            </span>
          </span>
        </>
      ) : (
        <img src={item.url} alt={label} loading="lazy" className="h-full w-full object-cover" />
      )}
    </button>
  )
}

/** The lock's video, or how to use the things in the flat: a tile each, the owner's words under it. */
function MediaGrid({ title, items, testId, onOpen }: { title: string; items: GuestMedia[]; testId: string; onOpen: (at: number) => void }) {
  return (
    <section aria-label={title} data-testid={testId} className={CARD}>
      <h2 className={`${H2} mb-4`}>{title}</h2>
      {/* One alone stands beside its words: under them half the card was empty. */}
      <ul className={items.length === 1 ? '' : 'grid grid-cols-2 gap-2 @2xl/guest:grid-cols-3'}>
        {items.map((item, n) => (
          <li key={n} className={items.length === 1 ? 'flex items-center gap-4' : 'flex min-w-0 flex-col gap-2'}>
            <MediaThumb item={item} label={item.caption ?? title} className={`aspect-[3/4] rounded-[20px] ${items.length === 1 ? 'w-28 shrink-0' : 'w-full'}`} onOpen={() => onOpen(n)} />
            {item.caption && <p dir="auto" className={`min-w-0 hyphens-auto whitespace-pre-line font-semibold leading-snug [overflow-wrap:anywhere] ${items.length === 1 ? 'text-base' : 'text-sm'}`}>{item.caption}</p>}
          </li>
        ))}
      </ul>
    </section>
  )
}
