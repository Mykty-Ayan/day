import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HostDayCode } from '../../api/promo-codes'
import { useDayCodes, useSetDayCodeJoined } from '../../hooks/usePromoCodes'
import { useMoney } from '../../hooks/useMoney'
import {
  dayLabel,
  discountWords,
  hostDayControl,
  hostDayState,
  joinFailure,
  type JoinFailure,
} from '../../lib/day-promo-codes'
import { conditionsLine, discountLabel } from '../../lib/promo-codes'
import ConfirmDialog from '../ui/ConfirmDialog'
import LoadError from '../ui/LoadError'
import { Badge } from '../ui/badge'

/** The codes Day made, under the host's own: one switch each, for the owner alone. Nothing is shown when there is none to decide on. */
export function DayCodesBlock({ isOwner }: { isOwner: boolean }) {
  const { t } = useTranslation()
  const codes = useDayCodes()
  const join = useSetDayCodeJoined()
  const [confirming, setConfirming] = useState<HostDayCode | null>(null)
  const [failure, setFailure] = useState<JoinFailure | null>(null)

  if (codes.isLoading || (codes.isSuccess && codes.data.length === 0)) return null

  async function change(code: HostDayCode, joined: boolean) {
    setFailure(null)
    setConfirming(null)
    try {
      await join.mutateAsync({ id: code.id, joined })
    } catch (error) {
      setFailure(joinFailure(error))
    }
  }

  return (
    <section aria-labelledby="day-codes-title" className="mt-8">
      <h2 id="day-codes-title" className="text-base font-bold text-ink">
        {t('promoCodes.day.title')}
      </h2>
      <p className="mb-4 mt-1 max-w-2xl text-sm text-ink-muted">{t(isOwner ? 'promoCodes.day.lead' : 'promoCodes.day.leadManager')}</p>

      {codes.isError ? (
        <LoadError message={t('promoCodes.day.loadFailed')} onRetry={() => codes.refetch()} />
      ) : (
        <>
          {failure && (
            <p role="alert" className="mb-3 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm text-danger">
              {t(`promoCodes.day.failure.${failure}`)}
            </p>
          )}
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-card">
            {codes.data?.map((code) => (
              <li key={code.id}>
                <DayCodeRow
                  code={code}
                  isOwner={isOwner}
                  busy={join.isPending && join.variables?.id === code.id}
                  onSwitch={() => (code.joined ? change(code, false) : setConfirming(code))}
                />
              </li>
            ))}
          </ul>
          <p className="mt-2 px-1 text-xs text-ink-muted">{t('promoCodes.day.footnote')}</p>
        </>
      )}

      {confirming && <Confirm code={confirming} onConfirm={() => change(confirming, true)} onCancel={() => setConfirming(null)} />}
    </section>
  )
}

function useCodeWords(code: HostDayCode) {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  return {
    discount: discountLabel(code, money, i18n.language),
    conditions: conditionsLine(code, (key, values) => t(key, values), (iso) => dayLabel(iso, i18n.language)),
  }
}

function DayCodeRow({ code, isOwner, busy, onSwitch }: { code: HostDayCode; isOwner: boolean; busy: boolean; onSwitch: () => void }) {
  const { t } = useTranslation()
  const { discount, conditions } = useCodeWords(code)
  const state = hostDayState(code)
  const control = hostDayControl(code, isOwner)
  const muted = state !== 'working'
  const labelId = `day-code-${code.id}`
  const mark = code.joined ? (
    <Badge tone="success">{t('promoCodes.day.joined')}</Badge>
  ) : control === 'owner' ? (
    <Badge>{t('promoCodes.day.notJoined')}</Badge>
  ) : null

  return (
    <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:gap-6 sm:px-5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={`break-all text-sm font-bold tracking-wide ${muted ? 'text-ink-muted' : 'text-ink'}`}>{code.code}</span>
          <span className={`whitespace-nowrap text-sm font-semibold tabular-nums ${muted ? 'text-ink-muted' : 'text-ink'}`}>{discount}</span>
          {state !== 'working' && <Badge tone={state === 'expired' ? 'warning' : 'neutral'}>{t(`promoCodes.day.state.${state}`)}</Badge>}
          {control !== 'owner' && mark}
        </div>
        {conditions && <p className="mt-0.5 text-xs text-ink-muted">{conditions}</p>}
        <p className="mt-2 text-xs font-bold text-ink">{t('promoCodes.day.youPay')}</p>
        <p className="text-xs text-ink-muted">
          {t('promoCodes.day.yourBookings')} <b className="tabular-nums text-ink">{code.uses}</b>
        </p>
      </div>

      {control === 'owner' ? (
        <div className="flex items-center justify-between gap-4 border-t border-line pt-3 sm:flex-col sm:items-end sm:gap-1 sm:border-t-0 sm:pt-0">
          {mark}
          <span className="text-xs text-ink-muted">{t('promoCodes.day.ownerDecides')}</span>
        </div>
      ) : (
        <div className="border-t border-line pt-1 sm:border-t-0 sm:pt-0">
          <div className="flex items-center justify-between gap-4 sm:justify-end">
            <span id={labelId} className="text-sm font-bold text-ink">
              {t('promoCodes.day.join')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={code.joined}
              aria-labelledby={labelId}
              disabled={busy || control === 'blocked'}
              onClick={onSwitch}
              className="flex h-11 w-[52px] shrink-0 items-center disabled:opacity-50"
            >
              <span className={`relative h-8 w-[52px] rounded-2xl transition-colors ${code.joined ? 'bg-accent' : 'bg-ink-muted/70'}`}>
                <span
                  aria-hidden="true"
                  className={`absolute top-[3px] h-[26px] w-[26px] rounded-full bg-surface-card shadow transition-[inset-inline-start] ${code.joined ? 'start-[23px]' : 'start-[3px]'}`}
                />
              </span>
            </button>
          </div>
          {control === 'blocked' && (
            <p className="text-xs text-ink-muted sm:text-end">{t(`promoCodes.day.cannotJoin.${state}`)}</p>
          )}
        </div>
      )}
    </div>
  )
}

/** Joining means paying the discount: the code, the discount and the terms are named first, and leaving is said to be free. */
function Confirm({ code, onConfirm, onCancel }: { code: HostDayCode; onConfirm: () => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const { discount, conditions } = useCodeWords(code)
  const rows: [string, string][] = [
    [t('promoCodes.day.confirm.code'), code.code],
    [t('promoCodes.day.confirm.discount'), t('promoCodes.day.confirm.discountValue', { discount })],
    ...(conditions ? ([[t('promoCodes.day.confirm.conditions'), conditions]] as [string, string][]) : []),
    [t('promoCodes.day.confirm.pays'), t('promoCodes.day.confirm.you')],
  ]
  return (
    <ConfirmDialog
      open
      title={t('promoCodes.day.confirm.title', { code: code.code })}
      message={t('promoCodes.day.confirm.message', { code: code.code, discount: discountWords(discount) })}
      confirmLabel={t('promoCodes.day.join')}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <dl className="mb-3 flex flex-col gap-2 rounded-xl bg-surface-page px-3.5 py-3 text-xs">
        {rows.map(([name, value]) => (
          <div key={name} className="flex justify-between gap-4">
            <dt className="shrink-0 text-ink-muted">{name}</dt>
            <dd className="text-right font-bold text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mb-4 text-xs text-ink-muted">{t('promoCodes.day.confirm.leave')}</p>
    </ConfirmDialog>
  )
}
