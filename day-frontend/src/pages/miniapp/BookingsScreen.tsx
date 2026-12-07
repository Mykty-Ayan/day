/**
 * Every booking, not only the next two weeks: find a guest by name or phone,
 * look back at who stayed, see what was cancelled, or see two weeks flat by
 * flat. As the mockup: the search on top and the stays as cards with what is
 * owed; the filters stay under the search. The card opens on a tap.
 */

import { useEffect, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { listBookings } from '../../api/bookings'
import { listAllProperties } from '../../api/properties'
import type { Booking } from '../../types/booking'
import { stayWhen } from './format'
import { tapFeedback } from '../../lib/telegram'
import { ActionButton } from './miniapp-ui'
import OccupancyList from './OccupancyList'
import StayRow from './StayRow'
import { readAllPages, segmentFilters, segmentItems, UPCOMING_WINDOW_DAYS, type BookingSegment } from './tabs'

const SEARCH_DELAY_MS = 300

export default function BookingsScreen({
  enabled,
  today,
  onOpen,
  onOpenId,
}: {
  enabled: boolean
  today: Date
  onOpen: (booking: Booking) => void
  /** The chart's rows are not whole bookings: the card reads this one first. */
  onOpenId: (bookingId: string) => void
}) {
  const { t, i18n } = useTranslation()
  const [view, setView] = useState<BookingSegment | 'occupancy'>('upcoming')
  const segment: BookingSegment = view === 'occupancy' ? 'upcoming' : view
  const [propertyId, setPropertyId] = useState('')
  const [typed, setTyped] = useState('')
  const [search, setSearch] = useState('')
  const [unpaidOnly, setUnpaidOnly] = useState(false)

  // A request per keystroke would race; the last one typed is the one that counts.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(typed), SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [typed])

  // The same cache entry as the flats tab.
  const flats = useQuery({
    queryKey: ['miniapp', 'units'],
    queryFn: () => listAllProperties(),
    enabled,
  })

  const upcoming = useQuery({
    // Its own key: the paged lists below cache pages under theirs, never in this shape.
    queryKey: ['miniapp', 'bookings', 'window', search, propertyId],
    queryFn: () => readAllPages((page) => listBookings(segmentFilters('upcoming', today, search, page, propertyId))),
    enabled: enabled && view === 'upcoming',
  })

  const paged = useInfiniteQuery({
    queryKey: ['miniapp', 'bookings', 'paged', segment, search, propertyId],
    queryFn: ({ pageParam }) => listBookings(segmentFilters(segment, today, search, pageParam, propertyId)),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.pages ? last.page + 1 : undefined),
    enabled: enabled && view !== 'upcoming' && view !== 'occupancy',
  })

  const loaded = segment === 'upcoming' ? (upcoming.data ?? []) : (paged.data?.pages.flatMap((page) => page.items) ?? [])
  const items = segmentItems(segment, loaded, new Date(), unpaidOnly)
  const isLoading = segment === 'upcoming' ? upcoming.isLoading : paged.isLoading
  const isError = segment === 'upcoming' ? upcoming.isError : paged.isError

  const searchField = (
    <label className="block">
      <span className="sr-only">{t('miniapp.bookings.search')}</span>
      <input
        type="search"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        placeholder={t('miniapp.bookings.search')}
        className="tg-surface tg-line h-11 w-full rounded-xl border px-3.5 text-[15px] outline-none"
      />
    </label>
  )
  // The mockup's chips: 44 px, a pill each, in one row that scrolls rather than wraps.
  const chip = (label: string, active: boolean, onClick: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={active}
      onClick={() => {
        tapFeedback()
        onClick()
      }}
      className={`h-11 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold ${
        active ? 'tg-active border-transparent' : 'tg-surface tg-line'
      }`}
    >
      {label}
    </button>
  )
  const views = (
    <>
      <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4">
        {(['upcoming', 'past', 'cancelled', 'occupancy'] as const).map((value) =>
          chip(t(`miniapp.bookings.${value}`), view === value, () => setView(value)),
        )}
        {view !== 'cancelled' &&
          view !== 'occupancy' &&
          chip(t('miniapp.bookings.unpaid'), unpaidOnly, () => setUnpaidOnly((on) => !on))}
      </div>
      <select
        aria-label={t('miniapp.bookings.flat')}
        value={propertyId}
        onChange={(event) => setPropertyId(event.target.value)}
        className="tg-surface tg-line h-11 w-full rounded-xl border px-3 text-[15px] outline-none"
      >
        <option value="">{t('miniapp.bookings.allFlats')}</option>
        {(flats.data?.items ?? [])
          .filter((flat) => flat.status !== 'archived')
          .map((flat) => (
            <option key={flat.id} value={flat.id}>
              {flat.name || flat.internal_name}
            </option>
          ))}
      </select>
    </>
  )

  if (view === 'occupancy') {
    return (
      <div className="flex flex-col gap-2">
        {views}
        <OccupancyList enabled={enabled} today={today} propertyId={propertyId} onOpen={onOpenId} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      {searchField}
      {views}

      {isLoading && <p className="tg-hint text-sm">{t('miniapp.loading')}</p>}
      {isError && <p className="text-sm">{t('miniapp.loadFailed')}</p>}
      {!isLoading && !isError && items.length === 0 && (
        <p className="tg-surface tg-hint rounded-[14px] px-3.5 py-3 text-sm">{t('miniapp.bookings.nobody')}</p>
      )}
      {!isLoading &&
        !isError &&
        items.map((item) => (
          <StayRow key={item.id} booking={item} meta={stayWhen(item, i18n.language)} onOpen={() => onOpen(item)} />
        ))}

      {segment === 'upcoming' && upcoming.data && !search.trim() && (
        <p className="tg-hint px-1 text-xs">{t('miniapp.bookings.window', { days: UPCOMING_WINDOW_DAYS })}</p>
      )}
      {segment !== 'upcoming' && paged.hasNextPage && (
        <ActionButton disabled={paged.isFetchingNextPage} onClick={() => paged.fetchNextPage()}>
          {paged.isFetchingNextPage ? t('miniapp.loading') : t('miniapp.bookings.more')}
        </ActionButton>
      )}
    </div>
  )
}
