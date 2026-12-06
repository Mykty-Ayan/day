/**
 * The home tab: the jobs an operator does every day, one tap away, and today's
 * guests with the next step on each row.
 *
 * The tiles open what already exists — the card takes money and extends, the
 * flat's closed nights close dates — until each gets its own short screen.
 *
 * "Guests owe" and whom the payment picker lists are the money tab's: the
 * month's stays, so the sum here is the one "Who owes" opens on.
 */

import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarPlus, ChevronRight, Lock, Pencil, Plus, Receipt, Send, SprayCan, Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { changeBookingStatus, getTodayChecks, listBookings } from '../../api/bookings'
import { listAllProperties } from '../../api/properties'
import { stepAskKeys } from '../../lib/booking-status'
import { confirmAction, tapFeedback } from '../../lib/telegram'
import type { Booking, BookingStatus } from '../../types/booking'
import type { Property } from '../../types/property'
import ExpenseSheet from './ExpenseSheet'
import FlatBlocksSheet from './FlatBlocksSheet'
import { errorText } from './errors'
import { addDays, formatDay, formatMoney, formatTime, toISODate } from './format'
import { emptyKeys, extendCandidates, homeSections, rowStep, type HomeSections } from './home'
import { ActionButton, BookingRow, Section, Sheet } from './miniapp-ui'
import { debts, owed, rowDebt } from './money'
import { moneyBookingsQuery } from './money-query'

const UPCOMING_DAYS = 14

type Pick = 'pay' | 'extend' | 'block'

export default function HomeScreen({
  enabled,
  today,
  onOpen,
  onNewBooking,
  onOffer,
  onCleaning,
  onDebts,
  onBookings,
}: {
  enabled: boolean
  today: Date
  onOpen: (booking: Booking) => void
  onNewBooking: () => void
  onOffer: () => void
  onCleaning: (booking: Booking) => void
  onDebts: () => void
  onBookings: () => void
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [pick, setPick] = useState<Pick | null>(null)
  const [closing, setClosing] = useState<Property | null>(null)
  const [addingExpense, setAddingExpense] = useState(false)
  const [error, setError] = useState('')
  const money = (value: number) => `${formatMoney(value, i18n.language)} ₸`
  const day = (value: string) => formatDay(value, i18n.language)

  const todayQuery = useQuery({ queryKey: ['miniapp', 'today'], queryFn: getTodayChecks, enabled })
  const upcomingQuery = useQuery({
    queryKey: ['miniapp', 'upcoming'],
    queryFn: () =>
      listBookings({
        date_from: toISODate(today),
        // date_to is a whole day: the window is today and the days after it.
        date_to: toISODate(addDays(today, UPCOMING_DAYS - 1)),
        per_page: 50,
      }),
    enabled,
  })
  const owingQuery = useQuery({ ...moneyBookingsQuery('month', today), enabled })
  const unitsQuery = useQuery({
    queryKey: ['miniapp', 'units'],
    queryFn: () => listAllProperties(),
    enabled: enabled && pick === 'block',
  })

  const sections = homeSections(todayQuery.data, upcomingQuery.data?.items ?? [], new Date())
  const owing = owingQuery.data ? debts(owingQuery.data) : null

  const step = useMutation({
    mutationFn: ({ booking, status }: { booking: Booking; status: BookingStatus }) =>
      changeBookingStatus(booking.id, status),
    onSuccess: (_answer, { booking, status }) => {
      queryClient.invalidateQueries({ queryKey: ['miniapp'] })
      // The flat turns over next: the cleaning is the question after a check-out.
      if (status === 'checked_out') onCleaning(booking)
    },
    onError: (failure) => setError(errorText(failure, t('miniapp.loadFailed'), t)),
  })

  async function askStep(booking: Booking, status: BookingStatus) {
    setError('')
    const question = `${t(stepAskKeys[status] ?? '')} ${t('bookings.steps.noUndo')}`
    if (await confirmAction(question)) step.mutate({ booking, status })
  }

  function rowButton(booking: Booking, section: keyof HomeSections) {
    const kind = rowStep(booking, section)
    if (!kind) return null
    const label = {
      checkIn: t('miniapp.booking.checkIn'),
      checkOut: t('miniapp.booking.checkOut'),
      cleaning: t('miniapp.cleaning.short'),
      pay: t('miniapp.booking.payment'),
    }[kind]
    const run = {
      checkIn: () => askStep(booking, 'checked_in'),
      checkOut: () => askStep(booking, 'checked_out'),
      cleaning: () => onCleaning(booking),
      pay: () => onOpen(booking),
    }[kind]
    return (
      <button
        type="button"
        disabled={step.isPending}
        onClick={(event) => {
          event.stopPropagation()
          tapFeedback()
          run()
        }}
        className="tg-active flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-bold disabled:opacity-40"
      >
        {kind === 'cleaning' && <SprayCan className="h-3.5 w-3.5" />}
        {label}
      </button>
    )
  }

  const rows = (items: Booking[], section: keyof HomeSections, meta: (item: Booking) => string) =>
    items.map((item) => (
      <BookingRow
        key={item.id}
        booking={item}
        meta={meta(item)}
        onOpen={() => onOpen(item)}
        extra={
          <>
            <DebtTag booking={item} />
            {rowButton(item, section)}
          </>
        }
      />
    ))

  const headings: { section: keyof HomeSections; title: string; meta: (item: Booking) => string }[] = [
    { section: 'arrivals', title: t('miniapp.arrivals'), meta: (item) => formatTime(item.check_in, i18n.language) },
    { section: 'departures', title: t('miniapp.departures'), meta: (item) => formatTime(item.check_out, i18n.language) },
    { section: 'inHouse', title: t('miniapp.inHouse'), meta: (item) => `${t('miniapp.until')} ${day(item.check_out)}` },
    { section: 'later', title: t('miniapp.home.later'), meta: (item) => `${day(item.check_in)} → ${day(item.check_out)}` },
  ]
  const empty = emptyKeys(sections).map((key) => t(key))

  const tiles: { label: string; icon: ReactNode; run: () => void }[] = [
    { label: t('miniapp.offer.title'), icon: <Send />, run: onOffer },
    { label: t('miniapp.home.pay'), icon: <Wallet />, run: () => setPick('pay') },
    { label: t('miniapp.home.extend'), icon: <CalendarPlus />, run: () => setPick('extend') },
    { label: t('miniapp.edit.title'), icon: <Pencil />, run: onBookings },
    { label: t('miniapp.home.block'), icon: <Lock />, run: () => setPick('block') },
    { label: t('miniapp.home.expense'), icon: <Receipt />, run: () => setAddingExpense(true) },
  ]

  const stayItem = (item: Booking, meta = '') => ({
    id: item.id,
    title: item.guest_name || '—',
    sub: `${item.property_name || '—'} · ${day(item.check_in)} → ${day(item.check_out)}`,
    meta,
    run: () => {
      setPick(null)
      onOpen(item)
    },
  })
  const picker: Record<Pick, { title: string; hint?: string; empty: string; items: PickItem[] }> = {
    pay: {
      title: t('miniapp.home.pickPay'),
      empty: owing ? t('miniapp.moneyTab.noDebts') : t('miniapp.loading'),
      items: (owing?.items ?? []).map((item) => stayItem(item, money(owed(item)))),
    },
    extend: {
      title: t('miniapp.home.pickExtend'),
      hint: t('miniapp.home.pickExtendHint'),
      empty: t('miniapp.home.noInHouse'),
      items: extendCandidates(sections).map((item) => stayItem(item)),
    },
    block: {
      title: t('miniapp.home.pickBlock'),
      empty: unitsQuery.isLoading ? t('miniapp.loading') : t('miniapp.empty'),
      items: (unitsQuery.data?.items ?? [])
        .filter((property) => property.status !== 'archived')
        .map((property) => ({
          id: property.id,
          title: property.name || property.internal_name,
          sub: property.internal_name,
          run: () => {
            setPick(null)
            setClosing(property)
          },
        })),
    },
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          tapFeedback()
          onDebts()
        }}
        className="tg-surface flex min-h-[48px] w-full items-center gap-2 rounded-xl px-3 text-left text-sm"
      >
        <span className="flex-1">
          {!owing ? (
            <span className="tg-hint">{owingQuery.isError ? t('miniapp.loadFailed') : t('miniapp.loading')}</span>
          ) : owing.total > 0 ? (
            <>
              {t('miniapp.home.owe')} <b className="tabular-nums text-red-500">{money(owing.total)}</b>
            </>
          ) : (
            t('miniapp.moneyTab.noDebts')
          )}
        </span>
        <span className="tg-accent-text flex items-center text-xs font-bold">
          {t('miniapp.home.whoOwes')}
          <ChevronRight className="h-4 w-4" />
        </span>
      </button>

      <button
        type="button"
        onClick={() => {
          tapFeedback()
          onNewBooking()
        }}
        className="tg-active flex h-16 w-full items-center gap-3 rounded-xl px-4 text-base font-bold"
      >
        <Plus className="h-6 w-6" />
        {t('miniapp.home.newBooking')}
      </button>

      <div className="grid grid-cols-3 gap-2">
        {tiles.map((tile) => (
          <button
            key={tile.label}
            type="button"
            onClick={() => {
              tapFeedback()
              tile.run()
            }}
            className="tg-surface flex min-h-[84px] flex-col items-center justify-center gap-1.5 rounded-xl px-1.5 py-2 text-center text-xs font-bold leading-tight [&_svg]:h-6 [&_svg]:w-6"
          >
            {tile.icon}
            {tile.label}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="tg-surface rounded-xl px-3 py-2 text-sm">
          {error}
        </p>
      )}
      {(todayQuery.isLoading || upcomingQuery.isLoading) && <p className="tg-hint text-sm">{t('miniapp.loading')}</p>}
      {(todayQuery.isError || upcomingQuery.isError) && <p className="text-sm">{t('miniapp.loadFailed')}</p>}

      {todayQuery.data &&
        upcomingQuery.data &&
        headings
          .filter(({ section }) => sections[section].length > 0)
          .map(({ section, title, meta }) => (
            <Section key={section} title={title} count={sections[section].length}>
              {rows(sections[section], section, meta)}
            </Section>
          ))}
      {todayQuery.data && upcomingQuery.data && empty.length > 0 && (
        <p className="tg-hint px-1 text-sm">{empty.map((sentence) => `${sentence}.`).join(' ')}</p>
      )}

      {pick && <PickSheet {...picker[pick]} onClose={() => setPick(null)} />}
      {closing && <FlatBlocksSheet flat={closing} onClose={() => setClosing(null)} />}
      {addingExpense && <ExpenseSheet onClose={() => setAddingExpense(false)} />}
    </>
  )
}

type PickItem = { id: string; title: string; sub: string; meta?: string; run: () => void }

/** "Whom is this for": a short list, a tap opens the one chosen. */
function PickSheet({
  title,
  hint,
  empty,
  items,
  onClose,
}: {
  title: string
  hint?: string
  empty: string
  items: PickItem[]
  onClose: () => void
}) {
  return (
    <Sheet open title={title} onClose={onClose}>
      {hint && <p className="tg-hint text-sm">{hint}</p>}
      {items.length === 0 && <p className="tg-hint text-sm">{empty}</p>}
      <div className="space-y-2">
        {items.map((item) => (
          <ActionButton key={item.id} onClick={item.run}>
            <span className="min-w-0 flex-1 py-2 text-left">
              <span className="block truncate">{item.title}</span>
              <span className="tg-hint block truncate text-xs font-normal">{item.sub}</span>
            </span>
            {item.meta && <span className="shrink-0 tabular-nums text-red-500">{item.meta}</span>}
          </ActionButton>
        ))}
      </div>
    </Sheet>
  )
}

/** What the guest still owes, as the bookings list shows it, and the minibar's part of it. */
function DebtTag({ booking }: { booking: Booking }) {
  const { t, i18n } = useTranslation()
  const debt = rowDebt(booking)
  if (!debt) return null
  const money = (value: number) => `${formatMoney(value, i18n.language)} ₸`
  return (
    <span className="flex shrink-0 flex-col items-end text-right tabular-nums">
      <span className="text-xs font-bold text-red-500">{money(debt.total)}</span>
      {debt.orders > 0 && (
        <span className="tg-hint text-[11px]">{t('miniapp.rowOrders', { amount: money(debt.orders) })}</span>
      )}
    </span>
  )
}
