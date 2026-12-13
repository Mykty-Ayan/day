import { useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import Button from '../../components/ui/Button'
import LoadError from '../../components/ui/LoadError'
import { showToast } from '../../components/ui/Toast'
import { useSettings, useUpdateSettings, useWeekendSettings } from '../../hooks/useSettings'

// The nights the owner may call the weekend, as the server numbers them (Monday 0),
// with the Date.getDay() of their short names.
const NIGHTS = [
  { server: 4, day: 5 },
  { server: 5, day: 6 },
  { server: 6, day: 0 },
]

/** Which nights are the weekend: the weekend markup and the weekend tariffs go on them,
 *  and the chessboard greys them. Friday and Saturday until the owner picks others. */
export default function WeekendCard() {
  const { t } = useTranslation()
  const { days, known } = useWeekendSettings()
  const { isError, refetch } = useSettings()
  const update = useUpdateSettings()
  const [picked, setPicked] = useState<number[] | null>(null)
  // Locked until the company's own nights are read: a tick on a guessed Friday and
  // Saturday would save them over the real ones and reprice the whole company.
  const saved = NIGHTS.filter(({ day }) => days.includes(day)).map(({ server }) => server)
  const shown = picked ?? saved

  async function save(event: React.FormEvent) {
    event.preventDefault()
    try {
      await update.mutateAsync({ weekend_nights: [...shown].sort() })
      setPicked(null)
      showToast('success', t('settings.saved'))
    } catch {
      showToast('error', t('settings.weekend.failed'))
    }
  }

  return (
    <form onSubmit={save} className="mt-4 space-y-3 rounded-xl border border-line bg-surface-card p-5">
      <div className="flex items-center gap-2">
        <CalendarDays className="h-4 w-4 shrink-0 text-ink-muted" />
        <div>
          <h2 className="text-sm font-bold text-ink">{t('settings.weekend.title')}</h2>
          <p className="text-xs text-ink-muted">{t('settings.weekend.description')}</p>
        </div>
      </div>
      {isError && <LoadError message={t('settings.loadFailed')} onRetry={() => refetch()} />}
      <div className="flex gap-2" role="group" aria-label={t('settings.weekend.title')}>
        {NIGHTS.map(({ server, day }) => {
          const on = shown.includes(server)
          return (
            <label
              key={server}
              className={`flex min-h-[44px] min-w-[64px] cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 text-sm font-semibold ${
                on ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line text-ink'
              }`}
            >
              <input
                type="checkbox"
                disabled={!known}
                checked={on}
                onChange={() => setPicked(on ? shown.filter((n) => n !== server) : [...shown, server])}
                className="h-4 w-4 accent-[var(--color-accent)]"
              />
              {t(`gantt.weekdays.${day}`)}
            </label>
          )
        })}
      </div>
      <Button type="submit" disabled={!known || update.isPending || picked === null}>
        {t('settings.weekend.save')}
      </Button>
    </form>
  )
}
