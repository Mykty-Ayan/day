import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { PublicStay } from '../../api/public'
import { Modal } from '../../components/ui/Modal'
import { bookableStay, money } from '../../lib/public-stay'
import { StayCalendar, type Range } from './StayCalendar'

/** The free dates in a window of their own, on the way to the booking. The page's calendar may
 *  be far up the page, or right by the button (a laptop), where scrolling to it moves nothing.
 *  The dates are taken on «Продолжить»; closed before that, the stay picked stays as it was. */
export function DatesSheet({
  stay,
  locale,
  today,
  range,
  onClose,
  onPicked,
}: {
  stay: PublicStay
  locale: string
  today: string
  range: Range
  onClose: () => void
  onPicked: (range: Range) => void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(range)
  const quote = bookableStay(stay, draft.checkIn, draft.checkOut)

  return (
    <div className="guest-veil fixed inset-0 z-overlay flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <Modal
        label={t('guestStay.pickDates')}
        onClose={onClose}
        onClick={(e) => e.stopPropagation()}
        className="guest-sheet flex max-h-[92vh] w-full max-w-[480px] flex-col rounded-t-3xl bg-white sm:rounded-3xl"
      >
        <div className="flex items-center justify-between gap-3 px-5 pb-1 pt-4">
          <h2 className="text-xl font-bold">{t('guestStay.pickDates')}</h2>
          <button type="button" onClick={onClose} aria-label={t('guest.close')} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 pb-3">
          <StayCalendar
            inSheet
            nights={stay.nights}
            today={today}
            locale={locale}
            range={draft}
            onRange={setDraft}
            minNights={stay.min_nights}
            deposit={stay.prices.deposit}
            checkInHour={stay.check_in_hour}
            checkOutHour={stay.check_out_hour}
            byNight
          />
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-[#EEEEF2] px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          {quote && (
            <span className="min-w-0">
              <span key={quote.total} data-testid="dates-total" className="guest-soft block whitespace-nowrap text-lg font-bold leading-tight">{money(quote.total, locale)}</span>
              <span className="block text-[13px] text-[#6B6B74]">{t('guest.nights', { count: quote.count })}</span>
            </span>
          )}
          <button
            type="button"
            disabled={!quote}
            onClick={() => onPicked(draft)}
            className={`h-12 rounded-full bg-[var(--accent)] px-7 text-base font-semibold text-[var(--on-accent)] disabled:bg-[#F3F3F6] disabled:text-[#6B6B74] ${quote ? 'shrink-0' : 'flex-1'}`}
          >
            {t('guestStay.next')}
          </button>
        </div>
      </Modal>
    </div>
  )
}
