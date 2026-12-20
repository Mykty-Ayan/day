import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format, parseISO } from 'date-fns'
import { ChevronRight, Plus } from 'lucide-react'
import { DayCodesBlock } from '../../components/promo/DayCodesBlock'
import { PromoFields } from '../../components/promo/PromoFields'
import Button from '../../components/ui/Button'
import LoadError from '../../components/ui/LoadError'
import Spinner from '../../components/ui/Spinner'
import { Badge } from '../../components/ui/badge'
import { Sheet } from '../../components/ui/sheet'
import { showToast } from '../../components/ui/Toast'
import { useCurrentUser } from '../../hooks/useAuth'
import { useMoney } from '../../hooks/useMoney'
import { revealField, revealFirstWrong, usePromoForm } from '../../hooks/usePromoForm'
import { useCreatePromoCode, usePromoCodes, useUpdatePromoCode } from '../../hooks/usePromoCodes'
import { useSettings } from '../../hooks/useSettings'
import { dateLocale } from '../../lib/date-locale'
import {
  conditionsLine,
  discountLabel,
  emptyPromoForm,
  isExpired,
  isUsedUp,
  promoBody,
  promoFormErrors,
  promoFormOf,
  savedStatus,
  type PromoCode,
  usesLine,
} from '../../lib/promo-codes'
import { wallClock } from '../../lib/property-overview'

const ADD =
  'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-card px-3.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-page'

/** The company's own day, "YYYY-MM-DD"; null until its time zone is read. */
function useCompanyToday(): string | null {
  const settings = useSettings()
  return settings.data ? wallClock(new Date(), settings.data.time_zone ?? 'Asia/Almaty').slice(0, 10) : null
}

/** The host's discounts: what each takes off and when it holds, made and changed in a panel. */
export default function PromoCodesPage() {
  const { t } = useTranslation()
  const { data: user } = useCurrentUser()
  // Owner and manager set the prices, so they set the codes too; a cleaner has no business here.
  const allowed = user?.role === 'owner' || user?.role === 'manager'
  const { data: codes = [], isLoading, isError, refetch } = usePromoCodes(allowed)
  const today = useCompanyToday()
  const [open, setOpen] = useState<PromoCode | 'new' | null>(null)

  if (!allowed) return <p className="p-6 text-sm text-ink-muted">{t('promoCodes.notAllowed')}</p>

  const working = codes.filter((c) => c.is_active)
  const stopped = codes.filter((c) => !c.is_active)
  // The panel keeps the code it opened with fresh: a switch on or off changes it under the panel.
  const shown = open && open !== 'new' ? (codes.find((c) => c.id === open.id) ?? open) : open

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-4 sm:px-6 sm:py-6">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-ink">
          {t('promoCodes.title')}
          {!isError && working.length > 0 && <span className="ml-2 font-semibold tabular-nums text-ink-muted">{working.length}</span>}
        </h1>
        <button type="button" onClick={() => setOpen('new')} className={ADD}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('promoCodes.addButton')}
        </button>
      </div>
      <p className="mb-5 max-w-2xl text-sm text-ink-muted">{t('promoCodes.hint')}</p>

      {isLoading ? (
        <Spinner />
      ) : isError ? (
        <LoadError message={t('promoCodes.loadFailed')} onRetry={() => refetch()} />
      ) : codes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-5 py-10 text-center">
          <p className="text-sm text-ink-muted">{t('promoCodes.empty')}</p>
        </div>
      ) : (
        <>
          {working.length > 0 && (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-card">
              {working.map((code) => (
                <li key={code.id}>
                  <PromoRow promo={code} today={today} onOpen={() => setOpen(code)} />
                </li>
              ))}
            </ul>
          )}
          {stopped.length > 0 && (
            <section aria-label={t('promoCodes.stoppedTitle')} className="mt-6">
              <h2 className="mb-2 text-sm font-semibold text-ink-muted">
                {t('promoCodes.stoppedTitle')} <span className="tabular-nums">{stopped.length}</span>
              </h2>
              <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-card">
                {stopped.map((code) => (
                  <li key={code.id}>
                    <PromoRow promo={code} today={today} onOpen={() => setOpen(code)} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <DayCodesBlock isOwner={user?.role === 'owner'} />

      <Sheet open={open !== null} onClose={() => setOpen(null)} title={shown === 'new' ? t('promoCodes.add') : (shown?.code ?? '')}>
        {shown !== null && (
          <PromoPanel key={shown === 'new' ? 'new' : shown.id} promo={shown === 'new' ? null : shown} onDone={() => setOpen(null)} />
        )}
      </Sheet>
    </div>
  )
}

/** A date as the list writes it: no year in the company's own year. */
function useDay(today: string | null) {
  const { i18n } = useTranslation()
  const locale = dateLocale(i18n.language)
  const year = today?.slice(0, 4)
  return (iso: string) => {
    const en = i18n.language === 'en'
    const pattern = en ? 'MMM d' : 'd MMM'
    return format(parseISO(iso), iso.slice(0, 4) === year ? pattern : `${pattern}${en ? ', ' : ' '}yyyy`, { locale })
  }
}

function PromoRow({ promo, today, onOpen }: { promo: PromoCode; today: string | null; onOpen: () => void }) {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const day = useDay(today)
  const conditions = conditionsLine(promo, (key, values) => t(key, values), day)
  const uses = usesLine(promo, (key, values) => t(key, values))
  const off = !promo.is_active
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-[44px] w-full items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-surface-page focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={`break-all text-sm font-semibold tracking-wide ${off ? 'text-ink-muted' : 'text-ink'}`}>{promo.code}</span>
          <span className={`whitespace-nowrap text-sm font-semibold tabular-nums ${off ? 'text-ink-muted' : 'text-ink'}`}>
            {discountLabel(promo, money, i18n.language)}
          </span>
          {isExpired(promo, today) ? (
            <Badge tone="warning">{t('promoCodes.expired')}</Badge>
          ) : (
            isUsedUp(promo) && <Badge tone="warning">{t('promoCodes.usedUp')}</Badge>
          )}
        </span>
        {conditions && <span className="mt-0.5 block text-xs text-ink-muted">{conditions}</span>}
      </span>
      {uses && <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-ink-muted">{uses}</span>}
      <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
    </button>
  )
}

/** A new code, or a code's details and whether it still works. The code itself is not changed. */
function PromoPanel({ promo, onDone }: { promo: PromoCode | null; onDone: () => void }) {
  const { t } = useTranslation()
  const create = useCreatePromoCode()
  const update = useUpdatePromoCode()
  const { form, errors, setErrors, taken, setTaken, set } = usePromoForm(() => (promo ? promoFormOf(promo) : emptyPromoForm()))
  const pending = create.isPending || update.isPending

  async function save() {
    const found = promoFormErrors(form, promo === null)
    setErrors(found)
    if (revealFirstWrong(found)) return
    try {
      if (promo) await update.mutateAsync({ id: promo.id, data: promoBody(form, false) })
      else await create.mutateAsync(promoBody(form, true))
      showToast('success', promo ? t('promoCodes.changed') : t('promoCodes.saved'))
      onDone()
    } catch (error) {
      // The form keeps what was typed. A code already taken is said at its field, anything else in a toast.
      if (promo === null && savedStatus(error) === 409) {
        setTaken(true)
        revealField('code')
      } else showToast('error', t('promoCodes.failed'))
    }
  }

  async function setWorking(isActive: boolean) {
    if (!promo) return
    try {
      await update.mutateAsync({ id: promo.id, data: { is_active: isActive } })
      onDone()
    } catch {
      showToast('error', t('promoCodes.failed'))
    }
  }

  const codeError = taken ? t('promoCodes.taken') : errors.code ? t(errors.code) : null

  return (
    <div className="flex flex-col gap-6">
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <PromoFields form={form} errors={errors} codeError={codeError} codeFixed={promo !== null} set={set} />

        <Button type="submit" disabled={pending} className="mt-2">
          {promo ? t('promoCodes.saveChanges') : t('promoCodes.save')}
        </Button>
      </form>

      {promo && (
        <Button variant="secondary" disabled={pending} onClick={() => setWorking(!promo.is_active)}>
          {promo.is_active ? t('promoCodes.stop') : t('promoCodes.resume')}
        </Button>
      )}
    </div>
  )
}
