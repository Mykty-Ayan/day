import { useState } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import type { DayPromoCode } from '../../api/day'
import { DayCodeState } from '../../components/admin/DayCodeState'
import { TwoFactorRequired } from '../../components/admin/StaffAccess'
import { PromoFields } from '../../components/promo/PromoFields'
import Button from '../../components/ui/Button'
import LoadError from '../../components/ui/LoadError'
import Spinner from '../../components/ui/Spinner'
import { Sheet } from '../../components/ui/sheet'
import { showToast } from '../../components/ui/Toast'
import { useCreateDayPromoCode, useDayPromoCodes } from '../../hooks/useDayPromoCodes'
import { useMoney } from '../../hooks/useMoney'
import { revealField, revealFirstWrong, usePromoForm } from '../../hooks/usePromoForm'
import { dayCodeState, dayLabel, dayToday, totalLine, type DayCodeState as CodeState } from '../../lib/day-promo-codes'
import { conditionsLine, discountLabel, emptyPromoForm, promoBody, promoFormErrors, savedStatus } from '../../lib/promo-codes'
import { accessCode } from '../../lib/staff-access'

const ADD =
  'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-card px-3.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-page'

/** Day's codes: made here, they hold at every host that agreed. Their conditions never change; a code is switched off and on. */
export default function AdminPromoCodesPage() {
  const { t } = useTranslation()
  const codes = useDayPromoCodes()
  const list = codes.data ?? []
  const denied = codes.isError ? accessCode(codes.error) : null
  const today = dayToday()
  const [adding, setAdding] = useState(false)

  const working = list.filter((c) => dayCodeState(c, today) === 'working')
  const finished = list.filter((c) => dayCodeState(c, today) !== 'working')

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:px-6 sm:py-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-ink">
          {t('admin.promo.title')}
          {codes.isSuccess && working.length > 0 && <span className="ml-2 font-semibold tabular-nums text-ink-muted">{working.length}</span>}
        </h1>
        {!denied && (
          <button type="button" onClick={() => setAdding(true)} className={ADD}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('admin.promo.add')}
          </button>
        )}
      </div>
      <p className="mb-5 max-w-2xl text-sm text-ink-muted">{t('admin.promo.hint')}</p>

      {codes.isLoading ? (
        <Spinner />
      ) : denied === 'two_factor_required' ? (
        <TwoFactorRequired />
      ) : denied ? (
        <p role="alert" className="rounded-2xl border border-line bg-surface-card px-5 py-10 text-center text-sm text-ink">
          {t('admin.notAllowed')}
        </p>
      ) : codes.isError ? (
        <LoadError message={t('admin.promo.loadFailed')} onRetry={() => codes.refetch()} />
      ) : list.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line px-5 py-10 text-center">
          <p className="max-w-md text-sm text-ink-muted">{t('admin.promo.empty')}</p>
          <button type="button" onClick={() => setAdding(true)} className={ADD}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('admin.promo.add')}
          </button>
        </div>
      ) : (
        <>
          {working.length > 0 && <CodeList codes={working} today={today} />}
          {finished.length > 0 && (
            <section aria-labelledby="promo-finished" className={working.length > 0 ? 'mt-6' : ''}>
              <h2 id="promo-finished" className="mb-2 text-sm font-semibold text-ink-muted">
                {t('admin.promo.finished')} <span className="tabular-nums">{finished.length}</span>
              </h2>
              <CodeList codes={finished} today={today} />
            </section>
          )}
        </>
      )}

      <Sheet open={adding} onClose={() => setAdding(false)} title={t('admin.promo.new')}>
        {adding && <NewCode onDone={() => setAdding(false)} />}
      </Sheet>
    </div>
  )
}

function CodeList({ codes, today }: { codes: DayPromoCode[]; today: string }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-card">
      {codes.map((code) => (
        <li key={code.id}>
          <CodeRow code={code} state={dayCodeState(code, today)} />
        </li>
      ))}
    </ul>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  // On a phone «label: value» sits in one line; from `sm` the figure stands over its label, at the right.
  return (
    <span className="flex items-baseline gap-1.5 sm:flex-col-reverse sm:items-end sm:gap-0">
      <span className="text-xs text-ink-muted after:content-[':'] sm:after:content-none">{label}</span>
      <span className="whitespace-nowrap text-sm font-bold tabular-nums text-ink">{value}</span>
    </span>
  )
}

function CodeRow({ code, state }: { code: DayPromoCode; state: CodeState }) {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const conditions = conditionsLine(code, (key, values) => t(key, values), (iso) => dayLabel(iso, i18n.language))
  const muted = state !== 'working'
  return (
    <Link
      to="/admin/promo-codes/$promoId"
      params={{ promoId: code.id }}
      className="relative flex flex-col gap-2 py-3.5 ps-4 pe-10 transition-colors hover:bg-surface-page focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:flex-row sm:items-center sm:gap-4 sm:ps-5 sm:pe-5"
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={`break-all text-sm font-bold tracking-wide ${muted ? 'text-ink-muted' : 'text-ink'}`}>{code.code}</span>
          <span className={`whitespace-nowrap text-sm font-semibold tabular-nums ${muted ? 'text-ink-muted' : 'text-ink'}`}>
            {discountLabel(code, money, i18n.language)}
          </span>
          <DayCodeState state={state} />
        </span>
        {conditions && <span className="mt-0.5 block text-xs text-ink-muted">{conditions}</span>}
      </span>
      <span className="flex gap-x-4 sm:gap-x-6">
        <Stat label={t('admin.promo.totalLabel')} value={totalLine(code, (key, values) => t(key, values))} />
        <Stat label={t('admin.promo.hostsLabel')} value={String(code.hosts)} />
      </span>
      {/* On a phone the row is a column: the arrow stands at its end, centred; from `sm` it is the row's last cell. */}
      <ChevronRight className="absolute end-4 top-1/2 h-4 w-4 shrink-0 -translate-y-1/2 text-ink-muted sm:static sm:translate-y-0" aria-hidden="true" />
    </Link>
  )
}

const HINTS = {
  code: 'admin.promo.codeHint',
  maxUses: 'admin.promo.maxUsesHint',
  calendarNights: 'admin.promo.calendarNightsHint',
  oncePerGuest: 'admin.promo.oncePerGuestHint',
}

/** A new code. The server refuses a name a host's code, another Day code or a guest's personal code has. */
function NewCode({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation()
  const create = useCreateDayPromoCode()
  const { form, errors, setErrors, taken, setTaken, set } = usePromoForm(emptyPromoForm)

  async function save() {
    const found = promoFormErrors(form, true)
    setErrors(found)
    if (revealFirstWrong(found)) return
    try {
      await create.mutateAsync(promoBody(form, true))
      showToast('success', t('admin.promo.saved'))
      onDone()
    } catch (error) {
      // The form keeps what was typed. A taken name is said at its field, anything else in a toast.
      if (savedStatus(error) === 409) {
        setTaken(true)
        revealField('code')
      } else showToast('error', t('admin.promo.failed'))
    }
  }

  const codeError = taken ? t('admin.promo.taken') : errors.code ? t(errors.code) : null

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <div role="note" className="rounded-xl bg-warning-soft px-3.5 py-3 text-xs text-warning">
        <p className="font-bold">{t('admin.promo.fixedTitle')}</p>
        <p className="mt-0.5">{t('admin.promo.fixedText')}</p>
      </div>
      <PromoFields form={form} errors={errors} codeError={codeError} codeFixed={false} set={set} hints={HINTS} />
      <Button type="submit" disabled={create.isPending} className="mt-2">
        {t('promoCodes.save')}
      </Button>
    </form>
  )
}
