import { useState } from 'react'
import { isAxiosError } from 'axios'
import { Link } from '@tanstack/react-router'
import { format, parseISO } from 'date-fns'
import { ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { DayHost } from '../../api/day'
import LoadError from '../../components/ui/LoadError'
import Spinner from '../../components/ui/Spinner'
import { Badge } from '../../components/ui/badge'
import { showToast } from '../../components/ui/Toast'
import { useApproveDayHost, useDayHosts, useRefuseDayHost } from '../../hooks/useDayHosts'
import { dateLocale } from '../../lib/date-locale'
import { guestLink, sitePath } from '../../lib/guest-links'

const GROUPS = [
  ['pending', 'groupPending'],
  ['approved', 'groupApproved'],
  ['refused', 'groupRefused'],
] as const

const BUTTON = 'inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold transition-colors disabled:opacity-50'
const PRIMARY = `${BUTTON} bg-accent text-white hover:bg-accent-hover`
const DANGER_OUTLINE = `${BUTTON} border border-danger/30 bg-surface-card text-danger hover:bg-danger-soft`
const DANGER = `${BUTTON} bg-danger text-white hover:opacity-90`
const SECONDARY = `${BUTTON} border border-line bg-surface-card text-ink hover:bg-surface-page`

/** The server's refusal to open the area, read from the answer: a code the page can act on. */
function accessCode(error: unknown): 'two_factor_required' | 'forbidden' | null {
  if (!isAxiosError(error) || error.response?.status !== 403) return null
  const detail = (error.response.data as { detail?: unknown } | undefined)?.detail
  return typeof detail === 'object' && detail !== null && (detail as { code?: string }).code === 'two_factor_required'
    ? 'two_factor_required'
    : 'forbidden'
}

/** Day's staff decide which hosts are in the common catalogue. They see a company's site and its
 *  flats, and nothing of its bookings, money or guests: the server sends no more. */
export default function AdminHostsPage() {
  const { t } = useTranslation()
  const hosts = useDayHosts()
  const list = hosts.data ?? []
  const denied = hosts.isError ? accessCode(hosts.error) : null

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:px-6 sm:py-6">
      <h1 className="text-xl font-bold text-ink">
        {t('admin.hosts.title')}
        {hosts.isSuccess && list.length > 0 && <span className="ml-2 font-semibold tabular-nums text-ink-muted">{list.length}</span>}
      </h1>
      <p className="mb-5 mt-1 max-w-2xl text-sm text-ink-muted">{t('admin.hosts.hint')}</p>

      {hosts.isLoading ? (
        <Spinner />
      ) : denied === 'two_factor_required' ? (
        <TwoFactorRequired />
      ) : denied ? (
        <p role="alert" className="rounded-2xl border border-line bg-surface-card px-5 py-10 text-center text-sm text-ink">
          {t('admin.hosts.notAllowed')}
        </p>
      ) : hosts.isError ? (
        <LoadError message={t('admin.hosts.loadFailed')} onRetry={() => hosts.refetch()} />
      ) : list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-5 py-10 text-center">
          <p className="text-sm text-ink-muted">{t('admin.hosts.empty')}</p>
        </div>
      ) : (
        GROUPS.map(([state, title]) => {
          const rows = list.filter((h) => h.state === state)
          if (rows.length === 0) return null
          return (
            <section key={state} aria-labelledby={`hosts-${state}`} className="mt-6 first:mt-0">
              <h2 id={`hosts-${state}`} className="mb-2 text-sm font-semibold text-ink-muted">
                {t(`admin.hosts.${title}`)} · <span className="tabular-nums">{rows.length}</span>
              </h2>
              <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-card">
                {rows.map((host) => (
                  <li key={host.company_id}>
                    <HostRow host={host} />
                  </li>
                ))}
              </ul>
            </section>
          )
        })
      )}
    </div>
  )
}

function TwoFactorRequired() {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-2xl border border-line bg-surface-card p-5">
      <h2 className="text-sm font-bold text-ink">{t('admin.hosts.twoFactorTitle')}</h2>
      <p className="max-w-xl text-sm text-ink-muted">{t('admin.hosts.twoFactorText')}</p>
      <Link to="/settings" className={PRIMARY}>
        {t('admin.hosts.twoFactorLink')}
      </Link>
    </div>
  )
}

function useDay() {
  const { i18n } = useTranslation()
  const locale = dateLocale(i18n.language)
  const year = new Date().getFullYear()
  return (iso: string | null) => {
    if (!iso) return ''
    const date = parseISO(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`)
    return format(date, date.getFullYear() === year ? 'd MMM' : 'd MMM yyyy', { locale })
  }
}

const TONES = { pending: 'warning', approved: 'success', refused: 'danger' } as const
const STATE_LABELS = { pending: 'statePending', approved: 'stateApproved', refused: 'stateRefused' } as const

function HostRow({ host }: { host: DayHost }) {
  const { t } = useTranslation()
  const day = useDay()
  const approve = useApproveDayHost()
  const refuse = useRefuseDayHost()
  // The reason's field opens in the row, to refuse a request or to hide an approved host.
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const link = guestLink(sitePath(host.site_slug))
  const busy = approve.isPending || refuse.isPending

  function failed(error: unknown) {
    // A colleague decided first: the list is read again by the hook, and the row shows the new state.
    const conflict = isAxiosError(error) && error.response?.status === 409
    showToast('error', t(conflict ? 'admin.hosts.changed' : 'admin.hosts.failed'))
  }

  function onApprove() {
    approve.mutate(host.company_id, {
      onSuccess: () => showToast('success', t('admin.hosts.approved')),
      onError: failed,
    })
  }

  function onRefuse() {
    if (!note.trim()) return
    refuse.mutate(
      { companyId: host.company_id, note: note.trim() },
      {
        onSuccess: () => {
          showToast('success', t('admin.hosts.refused'))
          setAsking(false)
          setNote('')
        },
        onError: failed,
      },
    )
  }

  // An approved host is hidden, a waiting one refused: the same reason, another word on the button.
  const hiding = host.state === 'approved'
  const canApprove = host.state !== 'approved'
  const canRefuse = host.state !== 'refused'
  const askLabel = hiding ? t('admin.hosts.hide') : t('admin.hosts.refuse')
  const fieldId = `refuse-${host.company_id}`

  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto] md:px-5">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-ink">{host.company_name}</p>
          <p className="truncate text-xs text-ink-muted">{link.replace(/^https?:\/\//, '')}</p>
          {host.state === 'refused' && host.note && (
            <p className="mt-0.5 text-xs text-danger">{t('admin.hosts.why', { note: host.note })}</p>
          )}
        </div>
        <Badge tone={TONES[host.state]} className="justify-self-end md:order-3">
          {t(`admin.hosts.${STATE_LABELS[host.state]}`)}
        </Badge>
        <span className="text-sm text-ink md:order-1">{t('admin.hosts.flats', { count: host.flats })}</span>
        <span className="text-sm tabular-nums text-ink md:order-2">{day(host.at)}</span>
        <div className="col-span-2 flex items-center justify-end gap-2 md:order-4 md:col-span-1">
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('admin.hosts.viewSite')}
            title={t('admin.hosts.viewSite')}
            className={`${SECONDARY} w-11 px-0`}
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
          {canApprove && (
            <button type="button" onClick={onApprove} disabled={busy} className={PRIMARY}>
              {t('admin.hosts.approve')}
            </button>
          )}
          {canRefuse && (
            <button type="button" onClick={() => setAsking(true)} disabled={busy || asking} className={DANGER_OUTLINE}>
              {askLabel}
            </button>
          )}
        </div>
      </div>

      {asking && (
        <div className="space-y-2 bg-surface-page/60 px-4 pb-4 pt-2 md:px-5">
          <label htmlFor={fieldId} className="block text-xs font-semibold text-ink">
            {t(hiding ? 'admin.hosts.hideReason' : 'admin.hosts.refuseReason')}
          </label>
          <textarea
            id={fieldId}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            rows={3}
            autoFocus
            aria-describedby={`${fieldId}-hint`}
            className="w-full resize-none rounded-xl border border-line-field bg-surface-card p-3 text-sm text-ink outline-none focus:border-accent"
          />
          <p id={`${fieldId}-hint`} className="text-xs text-ink-muted">
            {t(hiding ? 'admin.hosts.hideHint' : 'admin.hosts.reasonHint')}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onRefuse} disabled={busy || !note.trim()} className={DANGER}>
              {askLabel}
            </button>
            <button
              type="button"
              onClick={() => {
                setAsking(false)
                setNote('')
              }}
              className={SECONDARY}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
