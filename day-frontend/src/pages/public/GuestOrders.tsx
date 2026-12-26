import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { cancelOwnOrder, type GuestPanelOrder } from '../../api/public'
import { guestMayCancel, orderStateKey } from '../../lib/minibar-cart'
import { money } from '../../lib/public-stay'
import { H2 } from './look'

/** How the order will be paid, said while it is still ahead: an invoice until it is sent, the tab until it is paid. */
const paysLater = (o: GuestPanelOrder) =>
  o.status !== 'cancelled' && (o.billing === 'booking' ? o.payment_status !== 'paid' : !o.invoiced && (o.status === 'new' || o.status === 'awaiting_payment'))

/** The guest's orders, the minibar's and the services' together, newest first (the
 *  server's order), each with its state; one still waiting may be called off after a yes. */
export function GuestOrders({ code, orders, locale }: { code: string; orders: GuestPanelOrder[]; locale: string }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const callOff = useMutation({
    mutationFn: (number: number) => cancelOwnOrder(code, number),
    // Cancelled, or already past that: the list reads anew either way.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['guest-panel', code] }),
  })
  // The order asked about before it is cancelled, right under its line.
  const [asking, setAsking] = useState<number | null>(null)
  function cancel(number: number) {
    setAsking(null)
    callOff.mutate(number)
  }

  return (
    <section aria-label={t('guestPanel.minibar.yourOrders')} className="space-y-2 rounded-[28px] bg-white p-4 @2xl/guest:p-6">
      <h2 className={`${H2} mb-4`}>{t('guestPanel.minibar.yourOrders')}</h2>
      {callOff.isError && (
        <p role="alert" className="text-sm text-[#8A5A00]">
          {t('guestPanel.minibar.cancelFailed')}
        </p>
      )}
      {orders.map((o) => (
        <div key={o.number} data-testid="guest-order" className="flex justify-between gap-3 border-t border-[#F0F0F3] pt-2 text-base first-of-type:border-0">
          <div className="min-w-0">
            <p dir="auto" className="text-[#111114]">{o.lines.join(', ')}</p>
            {paysLater(o) && <p className="text-sm text-[#6B6B74]">{t(`guestPanel.minibar.way.${o.billing}`)}</p>}
            <span
              className={`mt-1 inline-block rounded-full px-2 py-1 text-xs font-semibold ${
                o.status === 'awaiting_payment' && o.invoiced ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[#F3F3F6] text-[#2A2A30]'
              }`}
            >
              {t(orderStateKey(o))}
            </span>
            {guestMayCancel(o) && asking !== o.number && (
              <button
                type="button"
                onClick={() => setAsking(o.number)}
                disabled={callOff.isPending}
                className="ms-1 min-h-11 px-2 text-sm font-semibold text-[#6B6B74] underline disabled:opacity-50"
              >
                {t('guestPanel.minibar.cancel')}
              </button>
            )}
            {guestMayCancel(o) && asking === o.number && (
              <div role="group" aria-label={t('guestPanel.minibar.cancelAsk', { number: o.number })} className="mt-2 space-y-2">
                <p className="text-base font-semibold text-[#111114]">{t('guestPanel.minibar.cancelAsk', { number: o.number })}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => cancel(o.number)} className="h-11 rounded-full bg-[var(--accent-soft)] px-4 text-sm font-semibold text-[var(--accent)]">
                    {t('guestPanel.minibar.cancelYes')}
                  </button>
                  <button type="button" onClick={() => setAsking(null)} className="h-11 rounded-full bg-[#F3F3F6] px-4 text-sm font-semibold text-[#111114]">
                    {t('guestPanel.minibar.cancelKeep')}
                  </button>
                </div>
              </div>
            )}
          </div>
          <span className="shrink-0 font-semibold tabular-nums">{money(o.total, locale)}</span>
        </div>
      ))}
    </section>
  )
}
