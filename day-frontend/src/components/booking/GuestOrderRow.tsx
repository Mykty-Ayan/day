import { useTranslation } from 'react-i18next'
import type { GuestOrder, OrderStatus } from '../../api/inventory'
import { useMoney } from '../../hooks/useMoney'
import { intlLocale } from '../../pages/miniapp/format'

const TONE: Record<OrderStatus, string> = {
  new: 'bg-accent-soft text-accent-ink',
  awaiting_payment: 'bg-warning-soft text-warning',
  accepted: 'bg-accent-soft text-accent-ink',
  delivered: 'bg-success-soft text-success',
  cancelled: 'bg-surface-page text-ink-muted',
}

/** One order of a guest. Among all orders it starts with whose it is; on the booking's own
 *  page (`onBooking`) the flat and the guest are known, so it starts with what was ordered. */
export default function GuestOrderRow({ order: o, onBooking = false }: { order: GuestOrder; onBooking?: boolean }) {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const number = t('inventory.orders.number', { number: o.number })
  const items = o.items.map((i) => i.label).join(', ')
  return (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">
          {onBooking ? items : `${number} · ${o.property_name ?? '—'}`}
          {!onBooking && o.guest_name && <span className="font-normal text-ink-muted"> · {o.guest_name}</span>}
        </span>
        <span className="shrink-0 font-semibold tabular-nums text-ink">{money(o.total)}</span>
      </div>
      {!onBooking && <p className="text-ink">{items}</p>}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
        <span className={`inline-block rounded-full px-2 py-0.5 font-semibold first-letter:uppercase ${TONE[o.status]}`}>{t(`inventory.orders.statuses.${o.status}`, { context: o.kind === 'service' ? 'service' : undefined })}</span>
        {[
          onBooking ? number : null,
          // The server keeps UTC without a zone: shown on this device's clock.
          o.created_at ? new Date(`${o.created_at}Z`).toLocaleString(intlLocale(i18n.language), { dateStyle: 'short', timeStyle: 'short' }) : null,
          t(`inventory.orders.billing.${o.billing}`),
          o.payment_status === 'on_booking' ? t('inventory.orders.onTab') : null,
          o.payment_method ? t(`inventory.orders.payments.${o.payment_method}`) : null,
        ]
          .filter(Boolean)
          .map((part) => (
            <span key={part}>{part}</span>
          ))}
      </div>
      {o.guest_note && <p className="text-xs italic text-ink-muted">«{o.guest_note}»</p>}
    </div>
  )
}
