import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublicStay } from '../../api/public'
import { bookableStay, money } from '../../lib/public-stay'
import { Sheet } from './Sheet'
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
    <Sheet
      title={t('guestStay.pickDates')}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-3">
          {quote && (
            <span className="min-w-0">
              <span key={quote.total} data-testid="dates-total" className="guest-soft block whitespace-nowrap text-lg font-bold leading-tight">{money(quote.total, locale)}</span>
              <span className="block text-sm text-[#6B6B74]">{t('guest.nights', { count: quote.count })}</span>
            </span>
          )}
          <button
            type="button"
            disabled={!quote}
            onClick={() => onPicked(draft)}
            className={`h-12 rounded-full bg-[var(--accent)] px-6 text-base font-semibold text-[var(--on-accent)] disabled:bg-[#F3F3F6] disabled:text-[#6B6B74] ${quote ? 'shrink-0' : 'flex-1'}`}
          >
            {t('guestStay.next')}
          </button>
        </div>
      }
    >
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
    </Sheet>
  )
}
