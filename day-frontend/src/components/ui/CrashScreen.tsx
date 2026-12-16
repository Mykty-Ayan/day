import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

/** What the router shows when a page throws, in the cabinet and on guest pages alike (the Mini
 *  App has its own). Neutral on purpose: a guest page has its own colours and shapes, and this
 *  stands in for any of them. A chunk gone after a deploy lands here too: a reload cures it. */
export default function CrashScreen({ error }: { error: unknown }) {
  const { t } = useTranslation()
  useEffect(() => {
    console.error(error)
  }, [error])
  return (
    <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-2 bg-surface-page px-6 text-center text-ink">
      <h1 className="text-lg font-bold">{t('crash.title')}</h1>
      <p className="max-w-xs text-sm text-ink-muted">{t('crash.text')}</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="mt-3 min-h-[44px] rounded-xl bg-accent px-6 text-sm font-semibold text-white hover:bg-accent-hover"
      >
        {t('crash.reload')}
      </button>
    </div>
  )
}
