import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { STAFF_PRIMARY } from '../../lib/staff-access'

/** Day's staff area opens only with the code sign-in; every page of it shows this when the server says so. */
export function TwoFactorRequired() {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-2xl border border-line bg-surface-card p-5">
      <h2 className="text-sm font-bold text-ink">{t('admin.twoFactorTitle')}</h2>
      <p className="max-w-xl text-sm text-ink-muted">{t('admin.twoFactorText')}</p>
      <Link to="/settings" className={STAFF_PRIMARY}>
        {t('admin.twoFactorLink')}
      </Link>
    </div>
  )
}
