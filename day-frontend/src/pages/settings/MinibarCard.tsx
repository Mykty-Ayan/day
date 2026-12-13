import { useState } from 'react'
import { Wine } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import Button from '../../components/ui/Button'
import LoadError from '../../components/ui/LoadError'
import { showToast } from '../../components/ui/Toast'
import { useSettings, useUpdateSettings } from '../../hooks/useSettings'
import { minibarSettings, type MinibarDraft } from './minibar'
import TimePicker from '../../components/ui/time-picker'

/** How a guest may pay for a minibar order and when ordering is open. The owner's,
 *  as the settings are. */
export default function MinibarCard() {
  const { t } = useTranslation()
  // Locked until the company's own ways and hours are read: guessed ones would be saved over them.
  const { data: settings, isSuccess: known, isError, refetch } = useSettings()
  const update = useUpdateSettings()
  const [edit, setEdit] = useState<Partial<MinibarDraft>>({})
  const draft: MinibarDraft = {
    invoice: edit.invoice ?? settings?.minibar_invoice ?? true,
    onBooking: edit.onBooking ?? settings?.minibar_on_booking ?? false,
    allDay: edit.allDay ?? !settings?.minibar_opens,
    opens: edit.opens ?? settings?.minibar_opens?.slice(0, 5) ?? '10:00',
    closes: edit.closes ?? settings?.minibar_closes?.slice(0, 5) ?? '22:00',
  }
  const change = (part: Partial<MinibarDraft>) => setEdit((was) => ({ ...was, ...part }))

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!known) return
    const body = minibarSettings(draft)
    if (!body) {
      showToast('error', !draft.invoice && !draft.onBooking ? t('settings.minibar.oneWay') : t('settings.minibar.hoursInvalid'))
      return
    }
    try {
      await update.mutateAsync(body)
      setEdit({})
      showToast('success', t('settings.saved'))
    } catch {
      showToast('error', t('settings.minibar.failed'))
    }
  }

  const box = 'mt-0.5 h-4 w-4 shrink-0 accent-black'
  return (
    <form onSubmit={save} className="mt-4 space-y-3 rounded-xl border border-line bg-surface-card p-5">
      <div className="flex items-center gap-2">
        <Wine className="h-4 w-4 shrink-0 text-ink-muted" />
        <div>
          <h2 className="text-sm font-bold text-ink">{t('settings.minibar.title')}</h2>
          <p className="text-xs text-ink-muted">{t('settings.minibar.description')}</p>
        </div>
      </div>
      {isError && <LoadError message={t('settings.loadFailed')} onRetry={() => refetch()} />}
      <fieldset className="space-y-2" disabled={!known}>
        <legend className="text-xs font-semibold text-ink-muted">{t('settings.minibar.ways')}</legend>
        <label className="flex gap-3 text-sm">
          <input id="minibar-invoice" type="checkbox" checked={draft.invoice} onChange={(e) => change({ invoice: e.target.checked })} className={box} />
 <span>
            <span className="block font-semibold text-ink">{t('settings.minibar.invoice')}</span>
            <span className="block text-xs text-ink-muted">{t('settings.minibar.invoiceHint')}</span>
          </span>
        </label>
        <label className="flex gap-3 text-sm">
          <input id="minibar-on-booking" type="checkbox" checked={draft.onBooking} onChange={(e) => change({ onBooking: e.target.checked })} className={box} />
 <span>
            <span className="block font-semibold text-ink">{t('settings.minibar.onBooking')}</span>
            <span className="block text-xs text-ink-muted">{t('settings.minibar.onBookingHint')}</span>
          </span>
        </label>
      </fieldset>
      <label className="flex items-center gap-3 text-sm font-semibold text-ink">
        <input id="minibar-all-day" type="checkbox" disabled={!known} checked={draft.allDay} onChange={(e) => change({ allDay: e.target.checked })} className={box} />
 {t('settings.minibar.allDay')}
      </label>
      {/* The shared 24-hour picker: a phone's own time field said «10:00 AM» and was cut at 320px. */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="minibar-opens" className="text-xs font-semibold text-ink-muted">
            {t('settings.minibar.opens')}
          </label>
          <TimePicker id="minibar-opens" disabled={!known || draft.allDay} value={draft.opens} onChange={(opens) => change({ opens })} className="mt-1.5" />
        </div>
        <div>
          <label htmlFor="minibar-closes" className="text-xs font-semibold text-ink-muted">
            {t('settings.minibar.closes')}
          </label>
          <TimePicker id="minibar-closes" disabled={!known || draft.allDay} value={draft.closes} onChange={(closes) => change({ closes })} className="mt-1.5" />
        </div>
      </div>
      <Button type="submit" disabled={!known || update.isPending}>
        {t('settings.minibar.save')}
      </Button>
    </form>
  )
}
