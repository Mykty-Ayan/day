/**
 * "Who is paying", as the mockup draws it: everyone who owes for the stay or
 * whose deposit has not come. A tap opens the payment screen for that guest.
 *
 * The month's stays, as "Guests owe" on home counts them: one read serves both.
 */

import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { Booking } from '../../types/booking'
import { moneyBookingsQuery } from './money-query'
import { payCandidates } from './pay'
import StayPick from './StayPick'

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
  const { t } = useTranslation()
  const stays = useQuery({ ...moneyBookingsQuery('month', today), enabled })
  return (
    <StayPick
      title={t('miniapp.home.pickPay')}
      hint={t('miniapp.home.pickPayHint')}
      stays={stays.data && payCandidates(stays.data)}
      failed={stays.isError}
      onPick={onPick}
      onBack={onBack}
    />
  )
}
