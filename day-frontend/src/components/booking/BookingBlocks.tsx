import { useState } from 'react'
import { differenceInCalendarDays, format } from 'date-fns'
import { Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAgents } from '../../hooks/useAgents'
import { useCurrentUser } from '../../hooks/useAuth'
import { useCurrency } from '../../hooks/useCurrency'
import { editableBlocks, mayHandDoorCodes, type EditBlock } from '../../lib/booking-edit'
import { MASK } from '../../lib/clarity'
import { dateLocale } from '../../lib/date-locale'
import { promoBill, promoBillWords } from '../../lib/promo-booking'
import type { Booking } from '../../types/booking'
import BookingEditSheet from './BookingEditSheet'

/** The booking's blocks, each changed where it is shown: a press opens that block's panel. */
export default function BookingBlocks({
  booking,
  editable = true,
  hide = [],
}: {
  booking: Booking
  editable?: boolean
  /** Blocks shown and changed elsewhere on the screen (the booking screen's dates). */
  hide?: EditBlock[]
}) {
  const { t, i18n } = useTranslation()
  const { data: agents = [] } = useAgents()
  const { format: money } = useCurrency()
  const [editing, setEditing] = useState<EditBlock | null>(null)
  // The server leaves the code out (null) for whoever may not see it; the grid's copy has no such field at all.
  const { data: user } = useCurrentUser()
  const secrets = mayHandDoorCodes(user?.role) && booking.door_code !== undefined
  const openBlocks = editableBlocks(booking.status, secrets)
  const locale = dateLocale(i18n.language)
  const day = (value: string) => format(new Date(value), i18n.language === 'en' ? 'MMM d' : 'd MMM', { locale })
  const time = (value: string) => value.slice(11, 16)
  const hourly = booking.rental_mode === 'hourly'
  const length = hourly
    ? t('bookings.hours', {
        count: Math.ceil((new Date(booking.check_out).getTime() - new Date(booking.check_in).getTime()) / 3_600_000),
      })
    : t('bookings.nights', { count: differenceInCalendarDays(new Date(booking.check_out), new Date(booking.check_in)) })
  const agent = agents.find((a) => a.id === booking.agent_id)
  const bill = promoBill(booking)
  const promo = bill ? promoBillWords(bill, t, money).sentence : ''

  const rows: { block: EditBlock; label: string; value: string; detail?: string; muted?: boolean; mask?: boolean }[] = [
    {
      block: 'dates',
      label: t('bookings.editBlock.dates'),
      value: hourly
        ? `${day(booking.check_in)} · ${length}`
        : `${day(booking.check_in)} → ${day(booking.check_out)} · ${length}`,
      // The flat goes with the dates: one panel changes both.
      detail: `${booking.property_internal_name || booking.property_name} · ${time(booking.check_in)} → ${time(booking.check_out)}`,
    },
    {
      block: 'guests',
      label: t('bookings.editBlock.guests'),
      value: [
        t('bookings.adultsCount', { count: booking.adults_count }),
        booking.children_count > 0 ? t('bookings.childrenCount', { count: booking.children_count }) : '',
      ]
        .filter(Boolean)
        .join(', '),
    },
    {
      block: 'price',
      label: t('bookings.editBlock.price'),
      value: money(Number(booking.total_price)),
      // NaN on the grid's copy, which has no calculated price: no note there.
      detail:
        [
          Math.abs(Number(booking.total_price) - Number(booking.calculated_price)) >= 1 ? t('bookings.card.priceManual') : '',
          promo,
        ]
          .filter(Boolean)
          .join(' · ') || undefined,
    },
    {
      block: 'source',
      label: t('bookings.editBlock.source'),
      value: t(`bookings.sources.${booking.source}`),
      detail: booking.agent_id ? (agent?.name ?? '…') : t('agents.nobody'),
    },
    ...(secrets && booking.status !== 'cancelled' && booking.status !== 'completed'
      ? [
          {
            block: 'door' as const,
            label: t('bookings.editBlock.door'),
            value: booking.door_code || t('bookings.noDoorCode'),
            muted: !booking.door_code,
            mask: Boolean(booking.door_code),
          },
        ]
      : []),
    {
      block: 'notes',
      label: t('bookings.editBlock.notes'),
      value: booking.notes || t('bookings.noNotes'),
      muted: !booking.notes,
    },
  ]

  return (
    <>
      <div className="flex flex-col divide-y divide-line">
        {rows.filter((row) => !hide.includes(row.block)).map((row) => {
          const open = editable && openBlocks.includes(row.block)
          const body = (
            <>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-ink-muted">{row.label}</p>
                <p
                  {...(row.mask ? MASK : {})}
                  className={`mt-0.5 whitespace-pre-line text-sm ${row.muted ? 'text-ink-muted' : 'font-semibold text-ink'}`}
                >
                  {row.value}
                </p>
                {row.detail && <p className="text-xs text-ink-muted">{row.detail}</p>}
              </div>
              {open && (
                <>
                  <Pencil className="mt-1 h-3.5 w-3.5 shrink-0 text-ink-muted transition-colors group-hover:text-accent-ink" aria-hidden="true" />
                  <span className="sr-only">{t('common.edit')}</span>
                </>
              )}
            </>
          )
          return open ? (
            <button
              key={row.block}
              type="button"
              onClick={() => setEditing(row.block)}
              className="group flex items-start gap-3 py-2.5 text-left"
            >
              {body}
            </button>
          ) : (
            <div key={row.block} className="flex items-start gap-3 py-2.5">
              {body}
            </div>
          )
        })}
      </div>
      <BookingEditSheet booking={booking} block={editing} onClose={() => setEditing(null)} />
    </>
  )
}
