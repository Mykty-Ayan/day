/**
 * "Whom is this for", as the mockup draws its lists ("Who is paying", "Who to
 * extend"): a hint, a search by name or phone, and the stays as cards, the
 * nearest arrival first. A tap opens the job for that guest; back from the job
 * comes here.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Booking } from '../../types/booking'
import { stayWhen } from './format'
import { Page } from './miniapp-ui'
import { searchStays } from './stay-search'
import StayRow from './StayRow'

export default function StayPick({
  title,
  hint,
  stays,
  failed,
  onPick,
  onBack,
}: {
  title: string
  /** Who is listed, when the title does not say it. */
  hint?: string
  /** Undefined while they load. */
  stays: Booking[] | undefined
  failed: boolean
  onPick: (booking: Booking) => void
  onBack: () => void
}) {
  const { t, i18n } = useTranslation()
  const [query, setQuery] = useState('')
  const listed = searchStays(stays ?? [], query)

  return (
    <Page title={title} onBack={onBack}>
      {hint && <p className="tg-hint text-sm">{hint}</p>}
      <label className="block shrink-0">
        <span className="sr-only">{t('miniapp.bookings.search')}</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('miniapp.bookings.search')}
          className="tg-surface tg-line h-11 w-full rounded-xl border px-3.5 text-[15px] outline-none"
        />
      </label>
      {failed ? (
        <p role="alert" className="tg-surface rounded-[14px] px-3.5 py-3 text-sm">
          {t('miniapp.loadFailed')}
        </p>
      ) : (
        !stays && <p className="tg-hint text-sm">{t('miniapp.loading')}</p>
      )}
      {stays && listed.length === 0 && (
        <p className="tg-surface tg-hint rounded-[14px] px-3.5 py-3 text-sm">{t('miniapp.bookings.nobody')}</p>
      )}
      {listed.map((booking) => (
        <StayRow key={booking.id} booking={booking} meta={stayWhen(booking, i18n.language)} onOpen={() => onPick(booking)} />
      ))}
    </Page>
  )
}
