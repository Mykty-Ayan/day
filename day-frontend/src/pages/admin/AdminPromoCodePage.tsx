import { isAxiosError } from 'axios'
import { ChevronLeft } from 'lucide-react'
import { Link, useParams } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { DayPromoCodeDetail } from '../../api/day'
import { DayCodeState } from '../../components/admin/DayCodeState'
import { TwoFactorRequired } from '../../components/admin/StaffAccess'
import LoadError from '../../components/ui/LoadError'
import Spinner from '../../components/ui/Spinner'
import { showToast } from '../../components/ui/Toast'
import { useDayPromoCode, useSetDayPromoCodeActive } from '../../hooks/useDayPromoCodes'
import { useMoney } from '../../hooks/useMoney'
import { dayCodeState, dayLabel, dayToday, noParticipantsKey, totalLine } from '../../lib/day-promo-codes'
import { guestLink, sitePath } from '../../lib/guest-links'
import { discountLabel } from '../../lib/promo-codes'
import { accessCode, STAFF_BUTTON, STAFF_PRIMARY } from '../../lib/staff-access'

const SECONDARY = `${STAFF_BUTTON} border border-line bg-surface-card text-ink hover:bg-surface-page`

/** One Day code: its conditions as text, the switch, and the hosts that took part with the number of their bookings. */
export default function AdminPromoCodePage() {
  const { t } = useTranslation()
  const { promoId } = useParams({ strict: false }) as { promoId: string }
  const query = useDayPromoCode(promoId)
  const denied = query.isError ? accessCode(query.error) : null
  const missing = query.isError && isAxiosError(query.error) && query.error.response?.status === 404

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-4 sm:px-6 sm:py-6">
      <Link to="/admin/promo-codes" className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-accent-ink">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        {t('admin.promo.title')}
      </Link>

      {query.isLoading ? (
        <Spinner />
      ) : denied === 'two_factor_required' ? (
        <TwoFactorRequired />
      ) : denied ? (
        <p role="alert" className="rounded-2xl border border-line bg-surface-card px-5 py-10 text-center text-sm text-ink">
          {t('admin.notAllowed')}
        </p>
      ) : missing ? (
        <p role="alert" className="rounded-2xl border border-line bg-surface-card px-5 py-10 text-center text-sm text-ink">
          {t('admin.promo.missing')}
        </p>
      ) : query.isError || !query.data ? (
        <LoadError message={t('admin.promo.loadFailed')} onRetry={() => query.refetch()} />
      ) : (
        <Code code={query.data} />
      )}
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="shrink-0 whitespace-nowrap text-right font-bold text-ink">{value}</dd>
    </div>
  )
}

function Code({ code }: { code: DayPromoCodeDetail }) {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const setActive = useSetDayPromoCodeActive()
  const state = dayCodeState(code, dayToday())
  const full = (iso: string) => dayLabel(iso, i18n.language, true)
  // «−10 %» without its minus: the row says «10 % на ночи».
  const amount = code.discount_percent !== null ? discountLabel(code, money, i18n.language).slice(1) : money(code.discount_fixed ?? '0')

  const nights = code.stay_from && code.stay_until
    ? t('admin.promo.nightsBetween', { from: full(code.stay_from), to: full(code.stay_until) })
    : code.stay_from
      ? t('admin.promo.nightsFrom', { date: full(code.stay_from) })
      : code.stay_until
        ? t('admin.promo.nightsUntil', { date: full(code.stay_until) })
        : t('admin.promo.nightsAny')

  function toggle() {
    setActive.mutate(
      { id: code.id, isActive: !code.is_active },
      { onError: () => showToast('error', t('admin.promo.failed')) },
    )
  }

  const emptyKey = noParticipantsKey(code.participants.length, code.uses)
  return (
    <>
      <h1 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xl font-bold text-ink">
        <span className="break-all">{code.code}</span>
        <span className="whitespace-nowrap tabular-nums">{discountLabel(code, money, i18n.language)}</span>
        <DayCodeState state={state} />
      </h1>
      <p className="mt-1.5 text-sm text-ink-muted">
        {t('admin.promo.totalLabelFull')} <b className="text-ink">{totalLine(code, (key, values) => t(key, values))}</b>
        {' · '}
        {t('admin.promo.hostsLabel')}: <b className="text-ink">{code.hosts}</b>
      </p>

      <section aria-labelledby="promo-terms" className="mt-5 rounded-2xl border border-line bg-surface-card p-5">
        <h2 id="promo-terms" className="mb-2 text-sm font-bold text-ink">{t('admin.promo.terms')}</h2>
        <dl className="divide-y divide-line/60">
          <Row
            label={t('promoCodes.kind')}
            value={t(code.discount_percent !== null ? 'admin.promo.discountPercent' : 'admin.promo.discountFixed', { value: amount })}
          />
          <Row label={t('promoCodes.bookUntil')} value={code.book_until ? full(code.book_until) : t('admin.promo.noDeadline')} />
          <Row label={t('admin.promo.nights')} value={nights} />
          <Row label={t('promoCodes.calendarNights')} value={t(code.calendar_nights ? 'admin.promo.calendarYes' : 'admin.promo.calendarNo')} />
          <Row label={t('promoCodes.minNights')} value={String(code.min_nights)} />
          <Row label={t('promoCodes.maxUses')} value={code.max_uses === null ? t('admin.promo.noLimit') : String(code.max_uses)} />
          <Row label={t('admin.promo.oncePerNumber')} value={t(code.once_per_guest ? 'admin.promo.onceYes' : 'admin.promo.onceNo')} />
        </dl>
        <p className="mt-3 text-xs text-ink-muted">{t('admin.promo.termsFixed')}</p>
        <button
          type="button"
          onClick={toggle}
          disabled={setActive.isPending}
          className={`mt-4 ${code.is_active ? SECONDARY : STAFF_PRIMARY}`}
        >
          {t(code.is_active ? 'promoCodes.stop' : 'promoCodes.resume')}
        </button>
        <p className="mt-2 text-xs text-ink-muted">{t(code.is_active ? 'admin.promo.stopHint' : 'admin.promo.resumeHint')}</p>
      </section>

      <section aria-labelledby="promo-hosts" className="mt-6">
        <h2 id="promo-hosts" className="mb-2 text-sm font-semibold text-ink-muted">
          {t('admin.promo.participants')} <span className="tabular-nums">{code.participants.length}</span>
        </h2>
        {emptyKey ? (
          <p className="rounded-2xl border border-dashed border-line px-5 py-6 text-center text-sm text-ink-muted">
            {t(emptyKey)}
          </p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-card">
            {code.participants.map((host) => (
              <li key={host.company_id} className="flex items-center justify-between gap-4 px-4 py-3 sm:px-5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-ink">{host.company_name}</p>
                  {host.site_slug && (
                    <p className="truncate text-xs text-ink-muted">{guestLink(sitePath(host.site_slug)).replace(/^https?:\/\//, '')}</p>
                  )}
                </div>
                <span className="shrink-0 whitespace-nowrap text-sm tabular-nums text-ink">{t('promoCodes.uses', { count: host.uses })}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 px-1 text-xs text-ink-muted">{t('admin.promo.participantsNote')}</p>
      </section>
    </>
  )
}
