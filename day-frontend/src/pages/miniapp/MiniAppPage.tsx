/**
 * The operator's phone.
 *
 * Three tabs in the bottom bar: home with the daily jobs and today's guests,
 * every booking, and the flats. Selling and money open from home. Every row is
 * a tap target that ends in an action.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, KeyRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { getMe } from '../../api/auth'
import { getBooking } from '../../api/bookings'
import { onSessionStored, storeSession } from '../../api/client'
import { onIdentityChange, roleFromToken, sessionIdentity } from '../../lib/token'
import { telegramMiniAppLogin } from '../../api/miniapp'
import { getInitData, initTelegram, isInsideTelegram, tapFeedback } from '../../lib/telegram'
import type { Booking } from '../../types/booking'
import AskScreen from './AskScreen'
import BookingCard from './BookingCard'
import CleanerScreen from './CleanerScreen'
import OfferScreen from './OfferScreen'
import UnitSheet from './UnitSheet'
import UnitsScreen from './UnitsScreen'
import { cardRead, linkedBookingId } from './card-state'
import { errorText } from './errors'
import { intlLocale } from './format'
import { ActionButton, Screen, TabBar } from './miniapp-ui'
import BookingsScreen from './BookingsScreen'
import HomeScreen from './HomeScreen'
import MoneyScreen from './MoneyScreen'
import NewBooking from './NewBooking'
import OrdersScreen from './OrdersScreen'
import EditScreen from './EditScreen'
import ExtendScreen from './ExtendScreen'
import PayPick from './PayPick'
import PayScreen from './PayScreen'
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
  // "Record payment" over everything; back returns to where it was opened.
  const [paying, setPaying] = useState<Booking | null>(null)
  // "Who is paying" from the home tile: the payment screen opens over it.
  const [picking, setPicking] = useState(false)
  const [extending, setExtending] = useState<Booking | null>(null)
  const [editing, setEditing] = useState<Booking | null>(null)
  const [unitId, setUnitId] = useState<string | null>(null)
  // A bot notice's "Open booking" button lands here with ?booking=<id>.
  const [linkedId, setLinkedId] = useState(() => linkedBookingId(window.location.search))

  const today = useMemo(() => new Date(), [])

  // The bottom bars pad by env(safe-area-inset-bottom), which is 0 on an iPhone unless the page
  // covers the screen's edges. Only the Mini App asks for it: the cabinet does not pad for a notch.
  useEffect(() => {
    const meta = document.querySelector('meta[name="viewport"]')
    const was = meta?.getAttribute('content')
    if (!meta || !was || was.includes('viewport-fit')) return
    meta.setAttribute('content', `${was}, viewport-fit=cover`)
    return () => meta.setAttribute('content', was)
  }, [])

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
  // The header names the company. Orders and Ask left the header; a bot notice's link still opens them.
  const meQuery = useQuery({ queryKey: ['miniapp', 'me'], queryFn: getMe, enabled, staleTime: Infinity })

  const linked = useQuery({
    // The card's own read: the same cache entry, cancelled the same way.
    ...cardRead(['miniapp', 'booking', linkedId], (signal) => getBooking(linkedId!, signal)),
    enabled: enabled && Boolean(linkedId),
    retry: false,
  })
  const opened = booking ?? (linkedId ? (linked.data?.booking ?? null) : null)
  const closeCard = () => {
    setBooking(null)
    setLinkedId(null)
  }
  // Home starts afresh after a job: a list it had open ("Who to extend") is closed too.
  const [homeVisit, setHomeVisit] = useState(0)
  const goHome = () => {
    setPaying(null)
    setPicking(false)
    setExtending(null)
    setEditing(null)
    setUnitId(null)
    setOfferOpen(false)
    closeCard()
    setTab('today')
    setHomeVisit((visit) => visit + 1)
  }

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

  return (
    <div className="tg-root min-h-screen pb-24">
      <header className="tg-root sticky top-0 z-10 flex items-center gap-2 px-4 pb-2.5 pt-3.5">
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
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold first-letter:uppercase">
          {tab === 'today'
            ? today.toLocaleDateString(intlLocale(i18n.language), { weekday: 'short', day: 'numeric', month: 'long' })
            : t(`miniapp.tabs.${tab === 'units' ? 'flats' : tab}`)}
        </h1>
        {meQuery.data?.company_name && (
          <span className="tg-hint max-w-[45%] shrink-0 truncate text-[13px]">{meQuery.data.company_name}</span>
        )}
      </header>
      <main className="flex flex-col gap-3.5 px-4 pb-5 pt-3">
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
            key={homeVisit}
            enabled={enabled}
            today={today}
            onOpen={setBooking}
            onPay={setPaying}
            onPayPick={() => setPicking(true)}
            onExtend={setExtending}
            onEdit={setEditing}
            onNewBooking={() => setTab('sell')}
            onOffer={() => setOfferOpen(true)}
            onDebts={() => setTab('money')}
          />
        )}

        {tab === 'sell' && (
          <NewBooking
            enabled={enabled}
            today={today}
            onBack={() => setTab('today')}
            onPay={(created) => {
              setTab('today')
              setPaying(created)
            }}
          />
        )}

        {tab === 'units' && <UnitsScreen enabled={enabled} today={today} onOpen={setUnitId} />}

        {tab === 'bookings' && (
          <BookingsScreen enabled={enabled} today={today} onOpen={setBooking} onOpenId={setLinkedId} />
        )}

        {tab === 'money' && <MoneyScreen enabled={enabled} today={today} onOpen={setBooking} onHome={goHome} />}

        {tab === 'ask' && <AskScreen />}

        {tab === 'orders' && <OrdersScreen enabled={enabled} linkedId={linkedOrderId(window.location.search)} />}
      </main>

      <TabBar
        active={tab}
        onChange={setTab}
        items={[
          { value: 'today', label: t('miniapp.tabs.home') },
          { value: 'bookings', label: t('miniapp.tabs.bookings') },
          { value: 'units', label: t('miniapp.tabs.flats') },
        ]}
      />

      {offerOpen && <OfferScreen today={today} onBack={() => setOfferOpen(false)} onHome={goHome} />}
      {/* Left while the payment screen is up: both keep the booking's money attempt,
          and the card reads it again from the phone when it comes back. */}
      {!paying && !extending && !editing && (
        <BookingCard
          key={opened?.id ?? 'none'}
          booking={opened}
          today={today}
          onClose={closeCard}
          onPay={setPaying}
          onExtend={setExtending}
          onEdit={setEditing}
          onHome={goHome}
        />
      )}
      {editing && (
        <EditScreen key={editing.id} booking={editing} today={today} onBack={() => setEditing(null)} onHome={goHome} />
      )}
      {extending && (
        <ExtendScreen
          key={extending.id}
          booking={extending}
          onBack={() => setExtending(null)}
          onPay={(extended) => {
            setExtending(null)
            setPaying(extended)
          }}
          onHome={goHome}
        />
      )}
      {picking && <PayPick enabled={enabled} today={today} onPick={setPaying} onBack={() => setPicking(false)} />}
      {paying && (
        <PayScreen
          key={paying.id}
          booking={paying}
          onBack={() => setPaying(null)}
          onOpenCard={(shown) => {
            setPaying(null)
            setPicking(false)
            setBooking(shown)
          }}
          onHome={goHome}
        />
      )}
      <UnitSheet key={`unit-${unitId ?? 'none'}`} unitId={unitId} today={today} onClose={() => setUnitId(null)} onHome={goHome} />
    </div>
  )
}
