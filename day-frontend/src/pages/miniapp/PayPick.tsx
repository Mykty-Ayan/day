/**
 * "Who is paying", as the mockup draws it: everyone who owes or whose deposit has
 * not come, a search by name or phone, and the stays as cards. A tap opens the
 * payment screen for that guest; back from it comes here.
 *
 * The month's stays, as "Guests owe" on home counts them: one read serves both.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { Booking } from '../../types/booking'
import { stayWhen } from './format'
import { Page } from './miniapp-ui'
import { moneyBookingsQuery } from './money-query'
import { payCandidates } from './pay'
import StayRow from './StayRow'

export default function PayPick({
  enabled,
  today,
  onPick,
  onBack,
}: {
  enabled: boolean
  today: Date
  onPick: (booking: Booking) => void
  onBack: () => void
}) {
  const { t, i18n } = useTranslation()
  const [query, setQuery] = useState('')
  const stays = useQuery({ ...moneyBookingsQuery('month', today), enabled })
  const listed = payCandidates(stays.data ?? [], query)

  return (
    <Page title={t('miniapp.home.pickPay')} onBack={onBack}>
      <p className="tg-hint text-sm">{t('miniapp.home.pickPayHint')}</p>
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
      {stays.isLoading && <p className="tg-hint text-sm">{t('miniapp.loading')}</p>}
      {stays.isError && (
        <p role="alert" className="tg-surface rounded-[14px] px-3.5 py-3 text-sm">
          {t('miniapp.loadFailed')}
        </p>
      )}
      {stays.data && listed.length === 0 && (
        <p className="tg-surface tg-hint rounded-[14px] px-3.5 py-3 text-sm">{t('miniapp.bookings.nobody')}</p>
      )}
      {listed.map((booking) => (
        <StayRow key={booking.id} booking={booking} meta={stayWhen(booking, i18n.language)} onOpen={() => onPick(booking)} />
      ))}
    </Page>
  )
}
