import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { GuestBilling, PlacedOrder } from '../../api/public'
import { money } from '../../lib/public-stay'

/** What the minibar and the services share on the guest's page: the bar that floats over
 *  the page with what is picked, the sheet that sends it, and the word that it went. */

/** The bar with how many and how much; it opens the sheet. Room is left under the last card. */
export function OrderBar({ label, total, locale, onOpen }: { label: string; total: number; locale: string; onOpen: () => void }) {
  return (
    <>
      <div className="h-16" aria-hidden />
      <div className="fixed inset-x-0 bottom-0 z-sticky mx-auto max-w-[480px] px-2.5 pb-[max(10px,env(safe-area-inset-bottom))] motion-safe:animate-[sheet-up_250ms_cubic-bezier(.2,.8,.2,1)]">
        <button type="button" onClick={onOpen} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-full bg-[var(--accent)] px-5 text-[15px] font-semibold text-[var(--on-accent)] shadow-[0_8px_24px_rgb(0_0_0/0.2)]">
          <span>{label}</span>
          <span className="tabular-nums">{money(total, locale)}</span>
        </button>
      </div>
    </>
  )
}

/** The order sent: its number, and WhatsApp again for a guest who came back from it. */
export function OrderPlaced({ placed }: { placed: PlacedOrder }) {
  const { t } = useTranslation()
  return (
    <div role="status" className="mt-3 space-y-1 rounded-2xl bg-emerald-50 p-4 text-[15px] text-emerald-900">
      <p className="font-semibold">{t('guestPanel.minibar.placed', { number: placed.number })}</p>
      {placed.whatsapp_url && (
        <a href={placed.whatsapp_url} className="underline">{t('guestPanel.minibar.openWhatsApp')}</a>
      )}
    </div>
  )
}

/** How the order is paid: a choice of the company's ways, the one way said, or with no way
 *  known (services before the stay) that the host writes how. */
export function PayChoice({
  ways,
  billing,
  onChoose,
  service = false,
}: {
  ways: GuestBilling[]
  billing: GuestBilling | undefined
  onChoose: (way: GuestBilling) => void
  service?: boolean
}) {
  const { t } = useTranslation()
  // A service is not brought: the invoice's words for it leave the delivery out.
  const invoice = service ? 'guestPanel.services.payInvoice' : 'guestPanel.minibar.payInvoice'
  const invoiceHint = service ? 'guestPanel.services.invoiceHint' : 'guestPanel.minibar.invoiceHint'
  if (ways.length === 0) return <p className="text-[13px] text-[#6B6B74]">{t('guestPanel.services.payLater')}</p>
  if (ways.length === 1) {
    return <p className="text-[13px] text-[#6B6B74]">{t(billing === 'booking' ? 'guestPanel.minibar.payBooking' : invoice)}</p>
  }
  return (
    <fieldset className="space-y-2">
      {ways.map((way) => (
        <label
          key={way}
          className={`flex cursor-pointer items-center gap-3 rounded-2xl border-2 p-3 ${
            billing === way ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-transparent bg-[#F3F3F6]'
          }`}
        >
          <input type="radio" name={service ? 'services-billing' : 'minibar-billing'} value={way} checked={billing === way} onChange={() => onChoose(way)} className="h-5 w-5 shrink-0 accent-[var(--accent)]" />
          <span>
            <span className="block text-[15px] font-semibold text-[#111114]">{t(`guestPanel.minibar.${way}`)}</span>
            <span className="block text-[13px] text-[#6B6B74]">{t(way === 'invoice' ? invoiceHint : 'guestPanel.minibar.bookingHint')}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

/** The sheet over the page: the lines, the total, a note for the host, how to pay, and the button. */
export function OrderSheet({
  onClose,
  children,
  total,
  locale,
  note,
  onNote,
  noteHint,
  payment,
  notice,
  onSend,
  disabled,
}: {
  onClose: () => void
  children: ReactNode
  total: number
  locale: string
  note: string
  onNote: (note: string) => void
  noteHint: string
  payment: ReactNode
  /** Below the payment: why it cannot go now, or why it did not. */
  notice?: ReactNode
  onSend: () => void
  disabled: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="fixed inset-0 z-overlay flex items-end justify-center bg-black/40" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t('guestPanel.minibar.yourOrder')} onClick={(e) => e.stopPropagation()} className="max-h-[85vh] w-full max-w-[640px] space-y-3 overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] motion-safe:animate-[sheet-up_250ms_cubic-bezier(.2,.8,.2,1)]">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">{t('guestPanel.minibar.yourOrder')}</h2>
          <button type="button" onClick={onClose} aria-label={t('guest.close')} className="flex h-11 w-11 items-center justify-center rounded-lg">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {children}
        <p className="flex justify-between border-t border-[#E7E7ED] pt-3 text-base font-bold">
          <span>{t('guestPanel.minibar.total')}</span>
          <span data-testid="cart-total">{money(total, locale)}</span>
        </p>
        <label className="block text-xs font-bold uppercase tracking-wider text-[#6B6B74]">
          {t('guestPanel.minibar.note')}
          <textarea value={note} maxLength={500} rows={2} onChange={(e) => onNote(e.target.value)} placeholder={noteHint} className="mt-1.5 w-full rounded-2xl border border-[#E7E7ED] p-3 text-sm normal-case tracking-normal text-[#111114]" />
        </label>
        {payment}
        {notice}
        <button type="button" onClick={onSend} disabled={disabled} className="flex min-h-12 w-full items-center justify-center rounded-full bg-[var(--accent)] text-[15px] font-semibold text-[var(--on-accent)] disabled:opacity-50">
          {t('guestPanel.minibar.send')}
        </button>
      </div>
    </div>
  )
}
