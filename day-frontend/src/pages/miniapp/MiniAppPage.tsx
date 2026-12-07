/**
 * The operator's phone.
 *
 * Three tabs in the bottom bar: home with the daily jobs and today's guests,
 * every booking, and the flats. Selling and money open from home. Every row is
 * a tap target that ends in an action.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Building2, ChevronLeft, House, KeyRound, List, MessageCircle, ShoppingBag, Wifi } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { getBooking } from '../../api/bookings'
import { listGuestOrders } from '../../api/guest-orders'
import { onSessionStored, storeSession } from '../../api/client'
import { onIdentityChange, roleFromToken, sessionIdentity } from '../../lib/token'
import { telegramMiniAppLogin, type AvailableProperty } from '../../api/miniapp'
import { listAllProperties } from '../../api/properties'
import { copyText, getInitData, initTelegram, isInsideTelegram, tapFeedback } from '../../lib/telegram'
import type { Booking } from '../../types/booking'
import type { Property } from '../../types/property'
import AskScreen from './AskScreen'
import BookSheet from './BookSheet'
import { attemptSheet, companyFromToken, loadBookingAttempt, phoneStorage } from './book-attempt'
import BookingSheet from './BookingSheet'
import CleanerScreen from './CleanerScreen'
import CleaningSheet from './CleaningSheet'
import OfferSheet from './OfferSheet'
import SellScreen from './SellScreen'
import UnitSheet from './UnitSheet'
import type { SellRange } from './sell'
import { cardRead, linkedBookingId } from './card-state'
import { errorText } from './errors'
import { intlLocale } from './format'
import { ActionButton, Screen, Section, TabBar } from './miniapp-ui'
import BookingsScreen from './BookingsScreen'
import HomeScreen from './HomeScreen'
import MoneyScreen from './MoneyScreen'
import OrdersScreen from './OrdersScreen'
import { linkedOrderId } from './orders'
import { BAR_TABS, searchWithTab, tabFromSearch, type Tab } from './tabs'

export default function MiniAppPage() {
  const { t, i18n } = useTranslation()
  const [tab, setTabState] = useState<Tab>(() => tabFromSearch(window.location.search))
  // Replaced, not pushed: Telegram's back arrow closes sheets, and a history of
  // tab switches would make the Android back gesture walk through them instead.
  const setTab = (next: Tab) => {
    setTabState(next)
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${searchWithTab(window.location.search, next)}`)
  }
  const [authState, setAuthState] = useState<'pending' | 'ready' | 'failed'>('pending')
  const [authError, setAuthError] = useState('')
  const [attempt, setAttempt] = useState(0)
  // A cleaner's chat gets their own cleanings, never bookings or money.
  const [role, setRole] = useState<string | null>(null)
  // Who the screen was built for. The app signs itself in again when a session
  // cannot be refreshed; if the chat was relinked meanwhile, that is another
  // user, company or role, and nothing on screen or in the cache belongs to it.
  const shownFor = useRef<string | null>(null)
  // Another window signed in to another account: this one stops until a person
  // chooses to continue here (reloading by itself would ping-pong with that window).
  const [paused, setPaused] = useState(false)
  useEffect(
    () =>
      onSessionStored((fromOtherWindow) => {
        const action = onIdentityChange(
          shownFor.current,
          sessionIdentity(localStorage.getItem('access_token')),
          fromOtherWindow,
        )
        if (action === 'reload') window.location.reload()
        if (action === 'pause') setPaused(true)
      }),
    [],
  )

  const [offerOpen, setOfferOpen] = useState(false)
  const [booking, setBooking] = useState<Booking | null>(null)
  const [toBook, setToBook] = useState<{ unit: AvailableProperty; range: SellRange } | null>(null)
  // A new booking's steps 1–2; steps 3–4 are the book sheet over them.
  const [sellStep, setSellStep] = useState<1 | 2>(1)
  // A booking whose answer was lost, kept on the phone until it is settled. Read on
  // every render of the sell tab: the book sheet saves and clears it.
  const stuck =
    tab === 'sell'
      ? loadBookingAttempt(phoneStorage(), companyFromToken(phoneStorage()?.getItem('access_token') ?? null) ?? 'unknown')
      : null
  const [cleaningFor, setCleaningFor] = useState<Booking | null>(null)
  const [unitId, setUnitId] = useState<string | null>(null)
  // A bot notice's "Open booking" button lands here with ?booking=<id>.
  const [linkedId, setLinkedId] = useState(() => linkedBookingId(window.location.search))

  const today = useMemo(() => new Date(), [])

  useEffect(() => {
    initTelegram()

    // No login screen: Telegram vouches for the user and the linked chat decides
    // which company they see.
    async function authenticate() {
      if (!isInsideTelegram()) {
        setAuthState('failed')
        setAuthError(t('miniapp.openInTelegram'))
        return
      }
      try {
        const session = await telegramMiniAppLogin(getInitData())
        shownFor.current = sessionIdentity(session.access_token)
        storeSession(session)
        setRole(roleFromToken(session.access_token))
        setAuthState('ready')
      } catch (error) {
        setAuthState('failed')
        setAuthError(errorText(error, t('miniapp.authFailed'), t))
      }
    }

    authenticate()
  }, [t, attempt])

  // The booking screens' reads; a cleaner would only get 403s from them.
  const enabled = authState === 'ready' && role !== 'cleaner' && !paused
  // New guests' orders, for the header's badge; the orders screen shares the answer.
  const ordersQuery = useQuery({ queryKey: ['miniapp', 'orders'], queryFn: listGuestOrders, enabled, refetchInterval: 30_000 })
  const newOrders = (ordersQuery.data ?? []).filter((order) => order.status === 'new').length

  const linked = useQuery({
    // The card's own read: the same cache entry, cancelled the same way.
    ...cardRead(['miniapp', 'booking', linkedId], (signal) => getBooking(linkedId!, signal)),
    enabled: enabled && Boolean(linkedId),
    retry: false,
  })
  const opened = booking ?? (linkedId ? (linked.data?.booking ?? null) : null)

  const unitsQuery = useQuery({
    queryKey: ['miniapp', 'units'],
    queryFn: () => listAllProperties(),
    enabled: enabled && tab === 'units',
  })

  if (authState === 'pending') {
    return (
      <Screen>
        <p className="tg-hint text-sm">{t('miniapp.loading')}</p>
      </Screen>
    )
  }

  if (authState === 'failed') {
    return (
      <Screen>
        <KeyRound className="mb-3 h-8 w-8 opacity-40" />
        <p className="text-sm">{authError}</p>
        <p className="tg-hint mt-2 text-xs">{t('miniapp.connectHint')}</p>
        {isInsideTelegram() && (
          <div className="mt-4 w-full max-w-xs">
            <ActionButton
              onClick={() => {
                setAuthState('pending')
                setAttempt((value) => value + 1)
              }}
            >
              {t('miniapp.retry')}
            </ActionButton>
          </div>
        )}
      </Screen>
    )
  }

  if (paused) {
    return (
      <Screen>
        <KeyRound className="mb-3 h-8 w-8 opacity-40" />
        <p className="text-sm">{t('miniapp.otherSession')}</p>
        <div className="mt-4 w-full max-w-xs">
          <ActionButton
            tone="primary"
            // A fresh page signs this window in again (the other window pauses then)
            // and drops whatever the other account's session left in memory; the
            // chat may even have been relinked meanwhile.
            onClick={() => window.location.reload()}
          >
            {t('miniapp.continueHere')}
          </ActionButton>
        </div>
      </Screen>
    )
  }

  if (role === 'cleaner') return <CleanerScreen />

  // An archived flat is not sold or cleaned any more; it only clutters the list.
  const workingUnits = (unitsQuery.data?.items ?? []).filter((property) => property.status !== 'archived')

  return (
    <div className="tg-root min-h-screen pb-24">
      <header className="tg-root sticky top-0 z-10 flex items-center gap-2 px-3 pt-3">
        {!(BAR_TABS as readonly string[]).includes(tab) && (
          <button
            type="button"
            aria-label={t('common.back')}
            onClick={() => {
              tapFeedback()
              setTab('today')
            }}
            className="tg-surface flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        <h1 className="flex-1 truncate text-base font-bold first-letter:uppercase">
          {tab === 'today'
            ? today.toLocaleDateString(intlLocale(i18n.language), { weekday: 'short', day: 'numeric', month: 'long' })
            : t(`miniapp.tabs.${tab === 'units' ? 'flats' : tab}`)}
        </h1>
        <button
          type="button"
          aria-label={newOrders ? `${t('miniapp.tabs.orders')}: ${newOrders}` : t('miniapp.tabs.orders')}
          aria-current={tab === 'orders' ? 'page' : undefined}
          onClick={() => {
            tapFeedback()
            setTab('orders')
          }}
          className={`flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-bold ${tab === 'orders' ? 'tg-active' : 'tg-surface'}`}
        >
          <ShoppingBag className="h-4 w-4" />
          <span className="hidden min-[360px]:inline">{t('miniapp.tabs.orders')}</span>
          {newOrders > 0 && (
            <span className="rounded-full bg-red-600 px-1.5 text-[11px] leading-5 text-white">{newOrders}</span>
          )}
        </button>
        <button
          type="button"
          aria-label={t('miniapp.tabs.ask')}
          aria-current={tab === 'ask' ? 'page' : undefined}
          onClick={() => {
            tapFeedback()
            setTab('ask')
          }}
          className={`flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-bold ${tab === 'ask' ? 'tg-active' : 'tg-surface'}`}
        >
          <MessageCircle className="h-4 w-4" />
          <span className="hidden min-[360px]:inline">{t('miniapp.tabs.ask')}</span>
        </button>
      </header>
      <main className="space-y-4 p-3">
        {/* A booking opened by its id (a notice, the two-week chart) that could not be read. */}
        {linkedId && linked.isError && (
          <button
            type="button"
            role="alert"
            onClick={() => setLinkedId(null)}
            className="tg-surface w-full rounded-xl px-3 py-2 text-left text-sm"
          >
            {errorText(linked.error, t('miniapp.linkedFailed'), t)}
            <span className="tg-hint block text-xs">{t('miniapp.tapToHide')}</span>
          </button>
        )}

        {tab === 'today' && (
          <HomeScreen
            enabled={enabled}
            today={today}
            onOpen={setBooking}
            onNewBooking={() => {
              setSellStep(1)
              setTab('sell')
            }}
            onOffer={() => setOfferOpen(true)}
            onCleaning={setCleaningFor}
            onDebts={() => setTab('money')}
            onBookings={() => setTab('bookings')}
          />
        )}

        {tab === 'sell' && (
          <>
            {stuck && !toBook && (
              // Here, not only in a flat's sheet: the lost answer may be the booking
              // that took the last free flat, and then no flat is left to open.
              <div role="alert" className="tg-surface space-y-2 rounded-xl px-3 py-3">
                <p className="text-sm">{t('miniapp.book.pending', { unit: stuck.unit, guest: stuck.body.guest_name })}</p>
                <ActionButton tone="primary" onClick={() => setToBook(attemptSheet(stuck))}>
                  {t('miniapp.book.settle')}
                </ActionButton>
              </div>
            )}
            <SellScreen
              enabled={enabled}
              today={today}
              step={sellStep}
              onStep={setSellStep}
              onPick={(unit, range) => setToBook({ unit, range })}
            />
          </>
        )}

        {tab === 'units' && (
          <>
            {unitsQuery.isLoading && <p className="tg-hint text-sm">{t('miniapp.loading')}</p>}
            {unitsQuery.isError && <p className="text-sm">{t('miniapp.loadFailed')}</p>}
            {unitsQuery.data && (
              <Section
                icon={<Building2 className="h-4 w-4" />}
                title={t('miniapp.flats')}
                count={workingUnits.length}
                emptyLabel={t('miniapp.empty')}
              >
                {workingUnits.map((property) => (
                  <UnitRow key={property.id} property={property} onOpen={() => setUnitId(property.id)} />
                ))}
              </Section>
            )}
          </>
        )}

        {tab === 'bookings' && (
          <BookingsScreen enabled={enabled} today={today} onOpen={setBooking} onOpenId={setLinkedId} />
        )}

        {tab === 'money' && <MoneyScreen enabled={enabled} today={today} onOpen={setBooking} />}

        {tab === 'ask' && <AskScreen />}

        {tab === 'orders' && <OrdersScreen enabled={enabled} linkedId={linkedOrderId(window.location.search)} />}
      </main>

      <TabBar
        active={tab}
        onChange={setTab}
        items={[
          { value: 'today', label: t('miniapp.tabs.home'), icon: <House className="h-5 w-5" /> },
          { value: 'bookings', label: t('miniapp.tabs.bookings'), icon: <List className="h-5 w-5" /> },
          { value: 'units', label: t('miniapp.tabs.flats'), icon: <Building2 className="h-5 w-5" /> },
        ]}
      />

      <OfferSheet key={offerOpen ? 'open' : 'closed'} open={offerOpen} onClose={() => setOfferOpen(false)} />
      <BookingSheet
        key={opened?.id ?? 'none'}
        booking={opened}
        onClose={() => {
          setBooking(null)
          setLinkedId(null)
        }}
      />
      <CleaningSheet key={cleaningFor?.id ?? 'none'} booking={cleaningFor} onClose={() => setCleaningFor(null)} />
      <UnitSheet key={unitId ?? 'none'} unitId={unitId} onClose={() => setUnitId(null)} />
      <BookSheet
        key={toBook ? `${toBook.unit.property_id}-${toBook.range.checkIn}-${toBook.range.checkOut}` : 'none'}
        unit={toBook?.unit ?? null}
        range={toBook?.range ?? null}
        onClose={() => setToBook(null)}
        onChangeDates={() => {
          setToBook(null)
          setSellStep(1)
        }}
        onBooked={(created) => {
          // Straight to the new booking: the prepayment is the next thing to take.
          setToBook(null)
          setBooking(created)
        }}
      />
    </div>
  )
}

function UnitRow({ property, onOpen }: { property: Property; onOpen: () => void }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  const credentials = [property.wifi_name, property.wifi_password].filter(Boolean).join(' / ')
  const location = [
    property.address_full,
    property.floor ? `${property.floor} ${t('miniapp.floor')}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="px-3 py-2.5">
      <button
        type="button"
        onClick={() => {
          tapFeedback()
          onOpen()
        }}
        className="block w-full text-left"
      >
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold">{property.name || property.internal_name}</span>
          {property.status !== 'active' && (
            <span className="tg-root shrink-0 rounded px-1.5 text-[10px] font-bold">{t(`miniapp.unit.status.${property.status}`)}</span>
          )}
        </span>
        <span className="tg-hint block truncate text-xs">
          {[property.internal_name, location].filter(Boolean).join(' · ')}
        </span>
      </button>
      <button
        type="button"
        disabled={!credentials}
        onClick={async () => {
          if (!credentials) return
          tapFeedback()
          const ok = await copyText(credentials)
          setCopied(ok)
          window.setTimeout(() => setCopied(false), 1500)
        }}
        className="tg-surface mt-1.5 flex min-h-[36px] w-full items-center gap-2 rounded-lg px-2 text-left text-xs disabled:opacity-50"
      >
        <Wifi className="h-3.5 w-3.5 shrink-0" />
        <span className="flex-1 truncate font-semibold">{credentials || t('miniapp.noWifi')}</span>
        {copied && <span className="tg-hint shrink-0">{t('miniapp.copied')}</span>}
      </button>
    </div>
  )
}
