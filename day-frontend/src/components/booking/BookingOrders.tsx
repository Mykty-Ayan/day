import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { listGuestOrders } from '../../api/guest-orders'
import LoadError from '../ui/LoadError'
import GuestOrderRow from './GuestOrderRow'

/** What the guest ordered for this stay, services and the minibar, whichever way it is paid.
 *  Most bookings have no orders: then nothing at all. */
export default function BookingOrders({ bookingId }: { bookingId: string }) {
  const { t } = useTranslation()
  const { data: orders = [], isError, refetch } = useQuery({
    queryKey: ['guest-orders', 'booking', bookingId],
    queryFn: () => listGuestOrders(bookingId),
    // A guest orders while the page is closed: asked again on each opening.
    refetchOnMount: 'always',
  })
  if (orders.length === 0)
    return isError ? <LoadError message={t('inventory.orders.loadFailed')} onRetry={() => refetch()} /> : null
  return (
    <section aria-labelledby="booking-orders" className="rounded-2xl border border-line bg-surface-card p-5">
      <h2 id="booking-orders" className="mb-3 text-sm font-bold text-ink">{t('bookings.card.minibar')}</h2>
      <ul className="divide-y divide-line">
        {orders.map((o) => (
          <li key={o.id} className="py-3 first:pt-0 last:pb-0">
            <GuestOrderRow order={o} onBooking />
          </li>
        ))}
      </ul>
    </section>
  )
}
