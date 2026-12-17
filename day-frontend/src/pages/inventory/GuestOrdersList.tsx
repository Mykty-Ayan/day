import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { listGuestOrders, type OrderStatus } from '../../api/inventory'
import GuestOrderRow from '../../components/booking/GuestOrderRow'
import LoadError from '../../components/ui/LoadError'

const STATUSES: OrderStatus[] = ['new', 'awaiting_payment', 'accepted', 'delivered', 'cancelled']

/** Guests' orders of the minibar and of services, newest first, by status. Handled in the Mini App; here the owner reads them. */
export default function GuestOrdersList() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<OrderStatus | ''>('')
  const { data: orders = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['guest-orders', status],
    queryFn: () => listGuestOrders(status || undefined),
    // Another status keeps the list on screen until its own orders come: no blank flash.
    placeholderData: keepPreviousData,
  })

  return (
    <section aria-label={t('inventory.orders.title')}>
      <h2 className="mb-2 text-sm font-semibold text-ink">{t('inventory.orders.title')}</h2>
      <div className="-mx-4 mb-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div role="radiogroup" aria-label={t('inventory.orders.status')} className="flex w-max gap-1.5">
          {(['', ...STATUSES] as const).map((s) => (
            <button
              key={s || 'all'}
              type="button"
              role="radio"
              aria-checked={status === s}
              onClick={() => setStatus(s)}
              className={`min-h-[36px] whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition-colors ${
                status === s ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-surface-card text-ink hover:bg-surface-page'
              }`}
            >
              {s ? t(`inventory.orders.filter.${s}`) : t('inventory.orders.all')}
            </button>
          ))}
        </div>
      </div>
      {isLoading ? null : isError ? (
        <LoadError message={t('inventory.orders.loadFailed')} onRetry={() => refetch()} />
      ) : orders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-5 py-8 text-center">
          <p className="text-sm text-ink-muted">{t('inventory.orders.empty')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-card">
          {orders.map((o) => (
            <li key={o.id} data-testid="guest-order" className="px-4 py-3 sm:px-5">
              <GuestOrderRow order={o} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
