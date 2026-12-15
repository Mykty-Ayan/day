/**
 * A stay as a card, as the mockup draws it on home and in "Bookings": the
 * guest, the property and when, and what is still owed. A row may carry one
 * button on its right (home's "Check in", "Check out").
 */

import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { tapFeedback } from '../../lib/telegram'
import type { Booking } from '../../types/booking'
import { formatMoney } from './format'
import { rowTag } from './home'
import { Tag } from './miniapp-ui'

export default function StayRow({
  booking,
  meta,
  onOpen,
  action,
}: {
  booking: Booking
  /** When, as the list needs it: "check-in from 14:00", "Fri, 4 Dec → Sun, 6 Dec". */
  meta: string
  onOpen: () => void
  action?: ReactNode
}) {
  return (
    <div className="tg-surface flex items-center gap-2 rounded-[14px] py-1.5 pr-1.5">
      <button
        type="button"
        onClick={() => {
          tapFeedback()
          onOpen()
        }}
        className="flex min-w-0 flex-1 flex-col gap-0.5 py-1 pl-3.5 text-left leading-tight"
      >
        <span className="text-[15px] font-bold">{booking.guest_name || '—'}</span>
        <span className="tg-hint text-[13px]">
          {[...new Set([booking.property_internal_name, booking.property_name]), meta].filter(Boolean).join(' · ')}
        </span>
        <RowTag booking={booking} />
      </button>
      {action}
    </div>
  )
}

/** "owes 34 000 ₸ · deposit not received", "deposit not received" or "paid". */
function RowTag({ booking }: { booking: Booking }) {
  const { t, i18n } = useTranslation()
  const tag = rowTag(booking)
  if (!tag) return null
  const parts = [
    tag.debt > 0 ? t('miniapp.home.tagDebt', { amount: `${formatMoney(tag.debt, i18n.language)} ₸` }) : null,
    tag.depositMissing ? t('miniapp.home.tagNoDeposit') : null,
  ].filter(Boolean)
  return <Tag tone={tag.tone}>{parts.length ? parts.join(' · ') : t('miniapp.home.tagPaid')}</Tag>
}
