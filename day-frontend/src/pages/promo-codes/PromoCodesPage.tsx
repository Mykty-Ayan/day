import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format, parseISO } from 'date-fns'
import { ChevronRight, Plus } from 'lucide-react'
import Button from '../../components/ui/Button'
import DatePicker from '../../components/ui/date-picker'
import LoadError from '../../components/ui/LoadError'
import NumberInput from '../../components/ui/number-input'
import Spinner from '../../components/ui/Spinner'
import { Badge } from '../../components/ui/badge'
import { Checkbox } from '../../components/ui/checkbox'
import { Sheet } from '../../components/ui/sheet'
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group'
import { showToast } from '../../components/ui/Toast'
import { useCurrentUser } from '../../hooks/useAuth'
import { useCurrency } from '../../hooks/useCurrency'
import { useMoney } from '../../hooks/useMoney'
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
  type PromoErrors,
  type PromoField,
  type PromoForm,
  usesLine,
} from '../../lib/promo-codes'
import { wallClock } from '../../lib/property-overview'

const ADD =
  'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-card px-3.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-page'
const INPUT = 'min-h-[44px] w-full min-w-0 rounded-xl border border-line-field bg-surface-card px-3 text-sm text-ink outline-none focus:border-accent'
const INVALID = 'border-danger'
const LABEL = 'text-xs font-semibold text-ink'
const HINT = 'text-xs text-ink-muted'
const CLEAR = 'min-h-[44px] shrink-0 rounded-xl px-3 text-xs font-semibold text-ink-muted transition-colors hover:bg-surface-page hover:text-ink'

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
  const { symbol } = useCurrency()
  const create = useCreatePromoCode()
  const update = useUpdatePromoCode()
  const [form, setForm] = useState<PromoForm>(() => (promo ? promoFormOf(promo) : emptyPromoForm()))
  const [errors, setErrors] = useState<PromoErrors>({})
  const [taken, setTaken] = useState(false)
  const pending = create.isPending || update.isPending

  function set<K extends keyof PromoForm>(key: K, value: PromoForm[K]) {
    // 10 % must not turn into 10 ₸: the other kind of discount starts empty.
    setForm((f) => ({ ...f, [key]: value, ...(key === 'kind' && value !== f.kind ? { value: '' } : {}) }))
    // What was wrong in a field is not said again once it is typed over.
    const fields: PromoField[] = key === 'kind' ? ['value'] : key === 'stay_from' ? ['stay_until'] : [key as PromoField]
    setErrors((e) => {
      const next = { ...e }
      for (const field of fields) delete next[field]
      return next
    })
    if (key === 'code') setTaken(false)
  }

  async function save() {
    const found = promoFormErrors(form, promo === null)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    try {
      if (promo) await update.mutateAsync({ id: promo.id, data: promoBody(form, false) })
      else await create.mutateAsync(promoBody(form, true))
      showToast('success', promo ? t('promoCodes.changed') : t('promoCodes.saved'))
      onDone()
    } catch (error) {
      // The form keeps what was typed. A code already taken is said at its field, anything else in a toast.
      if (promo === null && savedStatus(error) === 409) setTaken(true)
      else showToast('error', t('promoCodes.failed'))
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
  const percent = form.kind === 'percent'
  const sentence = (field: PromoField) => (errors[field] ? t(errors[field]) : null)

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
        <div className="flex flex-col gap-1.5">
          <label htmlFor="promo-code" className={LABEL}>{t('promoCodes.code')}</label>
          <input
            id="promo-code"
            value={form.code}
            maxLength={40}
            readOnly={promo !== null}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={codeError !== null}
            aria-describedby={codeError ? 'promo-code-error' : 'promo-code-hint'}
            onChange={(e) => set('code', e.target.value)}
            className={`${INPUT} uppercase ${promo ? 'bg-surface-page text-ink-muted' : ''} ${codeError ? INVALID : ''}`}
          />
          {!codeError && <p id="promo-code-hint" className={HINT}>{promo ? t('promoCodes.codeFixed') : t('promoCodes.codeHint')}</p>}
          {codeError && <p id="promo-code-error" role="alert" className="text-xs text-danger">{codeError}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <span id="promo-kind" className={LABEL}>{t('promoCodes.kind')}</span>
          <ToggleGroup
            type="single"
            aria-labelledby="promo-kind"
            value={form.kind}
            onValueChange={(kind) => kind && set('kind', kind as PromoForm['kind'])}
            className="self-start"
          >
            <ToggleGroupItem value="percent">{t('promoCodes.kindPercent')}</ToggleGroupItem>
            <ToggleGroupItem value="fixed">{t('promoCodes.kindFixed')}</ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="promo-value" className={LABEL}>{percent ? t('promoCodes.percentLabel') : t('promoCodes.sumLabel')}</label>
          <div className="relative">
            <input
              id="promo-value"
              inputMode="decimal"
              autoComplete="off"
              value={form.value}
              aria-invalid={errors.value !== undefined}
              aria-describedby={errors.value ? 'promo-value-error' : 'promo-value-hint'}
              onChange={(e) => set('value', e.target.value)}
              className={`${INPUT} pr-10 ${errors.value ? INVALID : ''}`}
            />
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-ink-muted">
              {percent ? '%' : symbol}
            </span>
          </div>
          {!errors.value && <p id="promo-value-hint" className={HINT}>{percent ? t('promoCodes.percentHint') : t('promoCodes.sumHint')}</p>}
          {errors.value && <p id="promo-value-error" role="alert" className="text-xs text-danger">{sentence('value')}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="promo-book-until" className={LABEL}>{t('promoCodes.bookUntil')}</label>
          <div className="flex items-center gap-2">
            <DatePicker id="promo-book-until" value={form.book_until} onChange={(v) => set('book_until', v)} />
            {form.book_until && (
              <button type="button" onClick={() => set('book_until', '')} aria-label={`${t('promoCodes.clear')}: ${t('promoCodes.bookUntil')}`} className={CLEAR}>
                {t('promoCodes.clear')}
              </button>
            )}
          </div>
          <p className={HINT}>{t('promoCodes.bookUntilHint')}</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="promo-stay-from" className={LABEL}>{t('promoCodes.stayFrom')}</label>
          <div className="flex items-center gap-2">
            <DatePicker id="promo-stay-from" value={form.stay_from} onChange={(v) => set('stay_from', v)} />
            {form.stay_from && (
              <button type="button" onClick={() => set('stay_from', '')} aria-label={`${t('promoCodes.clear')}: ${t('promoCodes.stayFrom')}`} className={CLEAR}>
                {t('promoCodes.clear')}
              </button>
            )}
          </div>
          <label htmlFor="promo-stay-until" className={`mt-1 ${LABEL}`}>{t('promoCodes.stayUntil')}</label>
          <div className="flex items-center gap-2">
            <DatePicker
              id="promo-stay-until"
              value={form.stay_until}
              minDate={form.stay_from || undefined}
              invalid={errors.stay_until !== undefined}
              describedBy={errors.stay_until ? 'promo-stay-error' : undefined}
              onChange={(v) => set('stay_until', v)}
            />
            {form.stay_until && (
              <button type="button" onClick={() => set('stay_until', '')} aria-label={`${t('promoCodes.clear')}: ${t('promoCodes.stayUntil')}`} className={CLEAR}>
                {t('promoCodes.clear')}
              </button>
            )}
          </div>
          <p className={HINT}>{t('promoCodes.stayHint')}</p>
          {errors.stay_until && <p id="promo-stay-error" role="alert" className="text-xs text-danger">{sentence('stay_until')}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="promo-min-nights" className={LABEL}>{t('promoCodes.minNights')}</label>
          <NumberInput
            id="promo-min-nights"
            value={form.min_nights}
            min={1}
            max={365}
            invalid={errors.min_nights !== undefined}
            describedBy={errors.min_nights ? 'promo-min-nights-error' : undefined}
            inputClassName={`min-h-[44px] bg-surface-card ${errors.min_nights ? INVALID : ''}`}
            onChange={(v) => set('min_nights', v)}
          />
          {errors.min_nights && <p id="promo-min-nights-error" role="alert" className="text-xs text-danger">{sentence('min_nights')}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="promo-max-uses" className={LABEL}>{t('promoCodes.maxUses')}</label>
          <NumberInput
            id="promo-max-uses"
            value={form.max_uses}
            min={1}
            invalid={errors.max_uses !== undefined}
            describedBy={errors.max_uses ? 'promo-max-uses-error' : 'promo-max-uses-hint'}
            inputClassName={`min-h-[44px] bg-surface-card ${errors.max_uses ? INVALID : ''}`}
            onChange={(v) => set('max_uses', v)}
          />
          <p id="promo-max-uses-hint" className={HINT}>{t('promoCodes.maxUsesHint')}</p>
          {errors.max_uses && <p id="promo-max-uses-error" role="alert" className="text-xs text-danger">{sentence('max_uses')}</p>}
        </div>

        <label className="flex min-h-[44px] items-center gap-3 text-sm text-ink">
          <Checkbox id="promo-once" checked={form.once_per_guest} onCheckedChange={(checked) => set('once_per_guest', checked === true)} />
          {t('promoCodes.oncePerGuest')}
        </label>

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
