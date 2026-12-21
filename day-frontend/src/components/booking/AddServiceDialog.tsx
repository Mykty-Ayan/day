import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { addBookingServices, type BookingServiceOffer, type OrderBilling } from '../../api/guest-orders'
import { useMoney } from '../../hooks/useMoney'
import { useSettings } from '../../hooks/useSettings'
import { pickedServices, servicesTotal } from '../../lib/booking-services'
import { serviceRefusal, toggleChoice } from '../../lib/guest-services'
import ConfirmDialog from '../ui/ConfirmDialog'
import { Checkbox } from '../ui/checkbox'
import { showToast } from '../ui/Toast'

/** The manager picks the services of the company for this booking. The order is confirmed at once;
 *  the guest is not told. The ways to pay are the minibar's. */
export default function AddServiceDialog({
  bookingId,
  offers,
  onClose,
}: {
  bookingId: string
  offers: BookingServiceOffer[]
  onClose: () => void
}) {
  const { t } = useTranslation()
  const money = useMoney()
  const queryClient = useQueryClient()
  const { data: settings } = useSettings()
  const ways: OrderBilling[] = [
    ...(settings?.minibar_invoice ? (['invoice'] as const) : []),
    ...(settings?.minibar_on_booking ? (['booking'] as const) : []),
  ]
  const [chosen, setChosen] = useState<string[]>([])
  const [way, setWay] = useState<OrderBilling | null>(null)
  const billing = way && ways.includes(way) ? way : ways[0]
  const picked = pickedServices(offers, chosen)

  const add = useMutation({
    mutationFn: () =>
      addBookingServices(bookingId, picked.map((o) => o.product_id), ways.length > 1 ? billing : undefined),
    onSuccess: (order) => {
      showToast('success', t('bookings.card.services.added', { number: order.number }))
      onClose()
    },
    // One service was taken meanwhile: the offers are asked again below and the row says why; the dialog stays.
    onError: (error) => {
      if (!serviceRefusal(error)) showToast('error', t('bookings.card.services.failed'))
    },
    // Whatever happened, the orders, the offers and the booking (its debt and history) are asked again.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['guest-orders'] })
      void queryClient.invalidateQueries({ queryKey: ['booking', bookingId] })
    },
  })

  const priceLine = (o: BookingServiceOffer) =>
    t(o.per_night ? 'inventory.services.priceNight' : 'inventory.services.priceOnce', { price: money(o.price) })

  return (
    <ConfirmDialog
      open
      title={t('bookings.card.services.add')}
      message=""
      confirmLabel={t('common.add')}
      loading={add.isPending}
      onConfirm={() => picked.length > 0 && add.mutate()}
      onCancel={onClose}
    >
      <ul className="mb-4 divide-y divide-line">
        {offers.map((o) => (
          <li key={o.product_id}>
            <label className={`flex min-h-[44px] items-start gap-3 py-2.5 text-sm ${o.available ? 'cursor-pointer' : 'opacity-60'}`}>
              <Checkbox
                className="mt-0.5"
                disabled={!o.available}
                checked={o.available && chosen.includes(o.product_id)}
                onCheckedChange={() => setChosen((was) => toggleChoice(was, o.product_id))}
              />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-ink [overflow-wrap:anywhere]">{o.name}</span>
                <span className="block text-ink-muted">{priceLine(o)}</span>
              </span>
              <span className="shrink-0 text-right text-xs text-ink-muted">
                {o.reason
                  ? t(`bookings.card.services.${o.reason === 'too_late' ? 'tooLate' : o.reason}`)
                  : o.per_night && t('bookings.card.services.forStay', { count: o.nights, total: money(o.total) })}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {ways.length > 1 && (
        <fieldset className="mb-4">
          <legend className="mb-1.5 text-xs font-bold text-ink-muted">{t('bookings.card.services.payment')}</legend>
          <div className="flex flex-col gap-1">
            {ways.map((w) => (
              <label key={w} className="flex min-h-[44px] items-center gap-2 text-sm text-ink">
                <input type="radio" name="service-billing" checked={billing === w} onChange={() => setWay(w)} />
                {t(`bookings.card.services.billing.${w}`)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <p className="mb-4 flex justify-between text-sm font-bold text-ink">
        <span>{t('bookings.card.services.total')}</span>
        <span data-testid="services-total" className="tabular-nums">{money(servicesTotal(picked))}</span>
      </p>
    </ConfirmDialog>
  )
}
