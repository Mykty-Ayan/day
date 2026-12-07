/**
 * A payment or a "received" whose answer never came: it may be recorded already.
 * Retried with the same key, or checked on the server; no other payment starts
 * on the booking meanwhile. The card and the payment screen show the same block.
 */

import { Wallet } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatMoney } from './format'
import { ActionButton } from './miniapp-ui'
import type { usePaymentAttempt } from './usePaymentAttempt'

export default function UnsettledPayment({
  attempt,
  locked,
}: {
  attempt: ReturnType<typeof usePaymentAttempt>
  /** The screen has not reread the booking yet. */
  locked: boolean
}) {
  const { t, i18n } = useTranslation()
  const { unsettled, checking, sending } = attempt
  if (!unsettled) return null
  const amount = `${formatMoney(unsettled.amount, i18n.language)} ₸`
  return (
    <div role="alert" className="space-y-2">
      <p className="text-xs">
        {t(unsettled.kind === 'payment' ? 'miniapp.booking.unsettled' : 'miniapp.booking.unsettledReceive', { amount })}
      </p>
      <ActionButton tone="primary" disabled={locked || checking || sending} onClick={() => attempt.send(unsettled)}>
        <Wallet className="h-4 w-4" />
        {t('miniapp.booking.retryPayment', { amount })}
      </ActionButton>
      <ActionButton disabled={checking || sending} onClick={() => attempt.checkAttempt(unsettled)}>
        {checking ? t('miniapp.loading') : t('miniapp.booking.checkAttempt')}
      </ActionButton>
    </div>
  )
}
