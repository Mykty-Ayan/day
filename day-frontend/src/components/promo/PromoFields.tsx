import { useTranslation } from 'react-i18next'
import DatePicker from '../ui/date-picker'
import NumberInput from '../ui/number-input'
import { Checkbox } from '../ui/checkbox'
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group'
import { useCurrency } from '../../hooks/useCurrency'
import { type PromoErrors, type PromoField, type PromoForm } from '../../lib/promo-codes'

const INPUT = 'min-h-[44px] w-full min-w-0 rounded-xl border border-line-field bg-surface-card px-3 text-sm text-ink outline-none focus:border-accent'
const INVALID = 'border-danger'
const LABEL = 'text-xs font-semibold text-ink'
const HINT = 'text-xs text-ink-muted'
const CLEAR = 'min-h-[44px] shrink-0 rounded-xl px-3 text-xs font-semibold text-ink-muted transition-colors hover:bg-surface-page hover:text-ink'

/** Translation keys that differ between a host's form and Day's; the host's are the default. */
export interface PromoFieldsHints {
  code: string
  maxUses: string
  calendarNights: string
  /** A line under «one booking per number»; none for a host. */
  oncePerGuest?: string
}

/** The fields of a code, all of them: a host's panel and Day's form say the same things in the same places. */
export function PromoFields({
  form,
  errors,
  codeError,
  codeFixed,
  set,
  hints = { code: 'promoCodes.codeHint', maxUses: 'promoCodes.maxUsesHint', calendarNights: 'promoCodes.calendarNightsHint' },
}: {
  form: PromoForm
  errors: PromoErrors
  codeError: string | null
  /** The code is made already: it is shown, not typed. */
  codeFixed: boolean
  set: <K extends keyof PromoForm>(key: K, value: PromoForm[K]) => void
  hints?: PromoFieldsHints
}) {
  const { t } = useTranslation()
  const { symbol } = useCurrency()
  const percent = form.kind === 'percent'
  const sentence = (field: PromoField) => (errors[field] ? t(errors[field]) : null)

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="promo-code" className={LABEL}>{t('promoCodes.code')}</label>
        <input
          id="promo-code"
          value={form.code}
          maxLength={40}
          readOnly={codeFixed}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={codeError !== null}
          aria-describedby={codeError ? 'promo-code-error' : 'promo-code-hint'}
          onChange={(e) => set('code', e.target.value)}
          className={`${INPUT} uppercase ${codeFixed ? 'bg-surface-page text-ink-muted' : ''} ${codeError ? INVALID : ''}`}
        />
        {!codeError && <p id="promo-code-hint" className={HINT}>{codeFixed ? t('promoCodes.codeFixed') : t(hints.code)}</p>}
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

      <div className="flex flex-col gap-1">
        <label className="flex min-h-[44px] items-center gap-3 text-sm text-ink">
          <Checkbox
            id="promo-calendar"
            checked={form.calendar_nights}
            aria-describedby="promo-calendar-hint"
            onCheckedChange={(checked) => set('calendar_nights', checked === true)}
          />
          {t('promoCodes.calendarNights')}
        </label>
        <p id="promo-calendar-hint" className={`pl-7 ${HINT}`}>{t(hints.calendarNights)}</p>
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
        <p id="promo-max-uses-hint" className={HINT}>{t(hints.maxUses)}</p>
        {errors.max_uses && <p id="promo-max-uses-error" role="alert" className="text-xs text-danger">{sentence('max_uses')}</p>}
      </div>

      <div className="flex flex-col gap-1">
        <label className="flex min-h-[44px] items-center gap-3 text-sm text-ink">
          <Checkbox
            id="promo-once"
            checked={form.once_per_guest}
            aria-describedby={hints.oncePerGuest ? 'promo-once-hint' : undefined}
            onCheckedChange={(checked) => set('once_per_guest', checked === true)}
          />
          {t('promoCodes.oncePerGuest')}
        </label>
        {hints.oncePerGuest && <p id="promo-once-hint" className={`pl-7 ${HINT}`}>{t(hints.oncePerGuest)}</p>}
      </div>
    </>
  )
}
