import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { listBookingServices, listGuestOrders } from '../../api/guest-orders'
import { Plus } from 'lucide-react'
import AddServiceDialog from './AddServiceDialog'
import LoadError from '../ui/LoadError'
import GuestOrderRow from './GuestOrderRow'

// The look of the page's other section actions: «Создать залог», «Загрузить».
const ACTION = 'inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-line px-3 py-2 text-xs font-bold transition-colors hover:bg-surface-page disabled:opacity-50'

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
  // Empty: nothing to add to this booking (closed, from Airbnb, or the company has no services).
  const { data: offers = [] } = useQuery({
    queryKey: ['guest-orders', 'services', bookingId],
    queryFn: () => listBookingServices(bookingId),
  })
  const [adding, setAdding] = useState(false)
  if (orders.length === 0 && offers.length === 0)
    return isError ? <LoadError message={t('inventory.orders.loadFailed')} onRetry={() => refetch()} /> : null
  return (
    <section aria-labelledby="booking-orders" className="rounded-2xl border border-line bg-surface-card p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="booking-orders" className="text-sm font-bold text-ink">{t('bookings.card.minibar')}</h2>
        {offers.length > 0 && (
          <button type="button" onClick={() => setAdding(true)} className={`${ACTION} text-ink`}>
            <Plus className="h-3 w-3" aria-hidden="true" /> {t('bookings.card.services.add')}
          </button>
        )}
      </div>
      <ul className="divide-y divide-line">
        {orders.map((o) => (
          <li key={o.id} className="py-3 first:pt-0 last:pb-0">
            <GuestOrderRow order={o} onBooking />
          </li>
        ))}
      </ul>
      {adding && <AddServiceDialog bookingId={bookingId} offers={offers} onClose={() => setAdding(false)} />}
    </section>
  )
}
