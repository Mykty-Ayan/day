/**
 * The home tab: the jobs an operator does every day, one tap away, and today's
 * guests with the next step on each row.
 *
 * The tiles open what already exists — the card extends, the flat's closed
 * nights close dates — until each gets its own short screen; "Record payment"
 * has its own: who is paying, then the payment.
 *
 * "Guests owe" and whom "Who is paying" lists are the money tab's: the month's
 * stays, so the sum here is the one "Who owes" opens on.
 */

import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarPlus, Lock, Pencil, Plus, Receipt, Send, Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { changeBookingStatus, getTodayChecks, listBookings } from '../../api/bookings'
import { listAllProperties } from '../../api/properties'
import { stepAskKeys } from '../../lib/booking-status'
import { confirmAction, tapFeedback } from '../../lib/telegram'
import type { Booking, BookingStatus } from '../../types/booking'
import type { Property } from '../../types/property'
import CheckDone from './CheckDone'
import ExpenseSheet from './ExpenseSheet'
import FlatBlocksSheet from './FlatBlocksSheet'
import { errorText } from './errors'
import { addDays, formatDayShort, formatMoney, formatTime, stayWhen, toISODate } from './format'
import { editCandidates, emptyKeys, extendCandidates, homeSections, rowStep, type HomeSections } from './home'
import { ActionButton, Sheet } from './miniapp-ui'
import { debts } from './money'
import { moneyBookingsQuery } from './money-query'
import StayPick from './StayPick'
import StayRow from './StayRow'

// "Soon" is the coming week.
const UPCOMING_DAYS = 7

type Pick = 'extend' | 'edit' | 'block'

export default function HomeScreen({
  enabled,
  today,
  onOpen,
  onPay,
  onPayPick,
  onExtend,
  onEdit,
  onNewBooking,
  onOffer,
  onDebts,
}: {
  enabled: boolean
  today: Date
  onOpen: (booking: Booking) => void
  /** A row's "Payment": the payment screen for that guest. */
  onPay: (booking: Booking) => void
  /** The "Record payment" tile: who is paying. */
  onPayPick: () => void
  /** A guest picked in "Who to extend": the extend screen opens over the list. */
  onExtend: (booking: Booking) => void
  /** A booking picked in "Which booking to edit": the edit screen opens over the list. */
  onEdit: (booking: Booking) => void
  onNewBooking: () => void
  onOffer: () => void
  onDebts: () => void
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [pick, setPick] = useState<Pick | null>(null)
  const [closing, setClosing] = useState<Property | null>(null)
  const [addingExpense, setAddingExpense] = useState(false)
  // After a row's check-in or check-out: what was recorded, and the cleaning.
  const [done, setDone] = useState<{ kind: 'in' | 'out'; booking: Booking } | null>(null)
  const [error, setError] = useState('')
  const money = (value: number) => `${formatMoney(value, i18n.language)} ₸`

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
      setDone({ kind: status === 'checked_out' ? 'out' : 'in', booking })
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
      cleaning: () => setDone({ kind: 'out', booking }),
      pay: () => onPay(booking),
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
        className="tg-soft tg-accent-text h-11 shrink-0 rounded-xl px-3.5 text-sm font-bold disabled:opacity-40"
      >
        {label}
      </button>
    )
  }

  const time = (value: string) => formatTime(value, i18n.language)
  const dayShort = (value: string) => formatDayShort(value, i18n.language)
  const when = (item: Booking) => stayWhen(item, i18n.language)
  const headings: { section: keyof HomeSections; title: string; meta: (item: Booking) => string }[] = [
    {
      section: 'arrivals',
      title: t('miniapp.home.arrivalsToday'),
      meta: (item) => t('miniapp.home.arrivesAt', { time: time(item.check_in) }),
    },
    {
      section: 'departures',
      title: t('miniapp.home.departuresToday'),
      meta: (item) => t('miniapp.home.leavesAt', { time: time(item.check_out) }),
    },
    {
      section: 'inHouse',
      title: t('miniapp.home.staying'),
      meta: (item) => t('miniapp.home.staysUntil', { day: dayShort(item.check_out) }),
    },
    { section: 'later', title: t('miniapp.home.later'), meta: when },
  ]

  const rows = (items: Booking[], section: keyof HomeSections, meta: (item: Booking) => string) =>
    items.map((item) => (
      <StayRow key={item.id} booking={item} meta={meta(item)} onOpen={() => onOpen(item)} action={rowButton(item, section)} />
    ))
  const empty = emptyKeys(sections).map((key) => t(key))

  const tiles: { label: string; icon: ReactNode; run: () => void }[] = [
    { label: t('miniapp.offer.title'), icon: <Send />, run: onOffer },
    { label: t('miniapp.home.pay'), icon: <Wallet />, run: onPayPick },
    { label: t('miniapp.home.extend'), icon: <CalendarPlus />, run: () => setPick('extend') },
    { label: t('miniapp.edit.title'), icon: <Pencil />, run: () => setPick('edit') },
    { label: t('miniapp.home.block'), icon: <Lock />, run: () => setPick('block') },
    { label: t('miniapp.home.expense'), icon: <Receipt />, run: () => setAddingExpense(true) },
  ]

  const picker: Record<'block', { title: string; hint?: string; empty: string; items: PickItem[] }> = {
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
        className="tg-surface flex min-h-[48px] w-full items-center gap-2 rounded-[14px] px-3.5 py-2 text-left"
      >
        <span className="flex-1 text-[15px]">
          {!owing ? (
            <span className="tg-hint">{owingQuery.isError ? t('miniapp.loadFailed') : t('miniapp.loading')}</span>
          ) : owing.total > 0 ? (
            <>
              {t('miniapp.home.owe')} <b className="tg-bad-text tabular-nums">{money(owing.total)}</b>
            </>
          ) : (
            t('miniapp.moneyTab.noDebts')
          )}
        </span>
        <span className="tg-accent-text text-sm font-semibold">{t('miniapp.home.whoOwes')} ›</span>
      </button>

      <button
        type="button"
        onClick={() => {
          tapFeedback()
          onNewBooking()
        }}
        className="tg-active flex h-16 w-full items-center gap-3 rounded-[14px] px-4 text-[17px] font-bold"
      >
        <Plus className="h-6 w-6" strokeWidth={2.2} />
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
            className="tg-surface flex min-h-[84px] flex-col items-center justify-center gap-1.5 rounded-[14px] px-1.5 py-2 text-center text-[13px] font-bold leading-tight [&_svg]:h-6 [&_svg]:w-6"
          >
            <span className="tg-accent-text">{tile.icon}</span>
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
            <section key={section} aria-label={title} className="flex flex-col gap-1.5">
              <h2 className="tg-hint mx-1 mt-1 text-[13px] font-bold uppercase tracking-wide">
                {title} · {sections[section].length}
              </h2>
              {rows(sections[section], section, meta)}
            </section>
          ))}
      {todayQuery.data && upcomingQuery.data && empty.length > 0 && (
        <p className="tg-hint mx-1 text-sm">{empty.map((sentence) => `${sentence}.`).join(' ')}</p>
      )}

      {pick === 'extend' && (
        <StayPick
          title={t('miniapp.home.pickExtend')}
          hint={t('miniapp.home.pickExtendHint')}
          stays={todayQuery.data && upcomingQuery.data ? extendCandidates(sections) : undefined}
          failed={todayQuery.isError || upcomingQuery.isError}
          onPick={onExtend}
          onBack={() => setPick(null)}
        />
      )}
      {pick === 'edit' && (
        <StayPick
          title={t('miniapp.home.pickEdit')}
          stays={todayQuery.data && upcomingQuery.data ? editCandidates(sections) : undefined}
          failed={todayQuery.isError || upcomingQuery.isError}
          onPick={onEdit}
          onBack={() => setPick(null)}
        />
      )}
      {pick === 'block' && <PickSheet {...picker.block} onClose={() => setPick(null)} />}
      {closing && <FlatBlocksSheet flat={closing} onClose={() => setClosing(null)} />}
      {addingExpense && <ExpenseSheet onClose={() => setAddingExpense(false)} />}
      {done && <CheckDone key={done.booking.id} kind={done.kind} booking={done.booking} onHome={() => setDone(null)} />}
    </>
  )
}

type PickItem = { id: string; title: string; sub: string; run: () => void }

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
          </ActionButton>
        ))}
      </div>
    </Sheet>
  )
}
