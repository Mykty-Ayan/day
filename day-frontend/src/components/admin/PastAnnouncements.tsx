import { useState } from 'react'
import { format } from 'date-fns'
import { useTranslation } from 'react-i18next'
import type { AnnouncementItem } from '../../api/announcements'
import LoadError from '../ui/LoadError'
import Spinner from '../ui/Spinner'
import { Sheet } from '../ui/sheet'
import { Badge, type BadgeTone } from '../ui/badge'
import { useAnnouncement } from '../../hooks/useAnnouncements'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { utcDate } from '../../lib/announcements'
import { dateLocale } from '../../lib/date-locale'
import AnnouncementPreview from './AnnouncementPreview'

const BASE = 'admin.announcements'
const TONES: Record<AnnouncementItem['status'], BadgeTone> = { draft: 'neutral', sending: 'accent', sent: 'success' }
const STATE_KEYS = { draft: 'stateDraft', sending: 'stateSending', sent: 'stateSent' } as const

function useWhen() {
  const { i18n } = useTranslation()
  const locale = dateLocale(i18n.language)
  // A draft has no day yet that matters; a sent one shows when it started in the browser's own time.
  return (a: AnnouncementItem) => (a.status === 'draft' ? '—' : format(utcDate(a.sent_at ?? a.created_at), 'd MMM, HH:mm', { locale }))
}

function State({ a }: { a: AnnouncementItem }) {
  const { t } = useTranslation()
  const share = a.recipients > 0 ? Math.round((a.sent / a.recipients) * 100) : 0
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Badge tone={TONES[a.status]}>{t(`${BASE}.${STATE_KEYS[a.status]}`)}</Badge>
      {a.status === 'sending' && (
        <div role="progressbar" aria-label={t(`${BASE}.stateSending`)} aria-valuenow={share} aria-valuemin={0} aria-valuemax={100} className="h-1.5 w-full max-w-[120px] overflow-hidden rounded-full bg-surface-page">
          <i className="block h-full rounded-full bg-accent" style={{ width: `${share}%` }} />
        </div>
      )}
    </div>
  )
}

/** The announcements sent and being sent, newest first: a table on a wide screen, cards on a phone.
 *  A draft opens in the form above; a sent one opens to read, and cannot be changed. */
export default function PastAnnouncements({
  items,
  onOpenDraft,
}: {
  items: AnnouncementItem[]
  onOpenDraft: (id: string) => void
}) {
  const { t } = useTranslation()
  const wide = useMediaQuery('(min-width: 768px)')
  const when = useWhen()
  const [reading, setReading] = useState<AnnouncementItem | null>(null)

  const open = (a: AnnouncementItem) => (a.status === 'draft' ? onOpenDraft(a.id) : setReading(a))
  const failed = (a: AnnouncementItem) => (a.status === 'draft' ? '—' : a.failed)
  const num = (a: AnnouncementItem, value: number) => (a.status === 'draft' ? '—' : value)
  const title = (a: AnnouncementItem) => (
    <button type="button" onClick={() => open(a)} className="min-h-11 text-left font-semibold text-ink hover:underline md:min-h-0">
      {a.title}
    </button>
  )

  return (
    <section aria-labelledby="past-announcements" className="mt-8">
      <h2 id="past-announcements" className="mb-2.5 text-sm font-bold text-ink">
        {t(`${BASE}.past`)}
      </h2>
      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-5 py-10 text-center">
          <p className="text-sm text-ink-muted">{t(`${BASE}.pastEmpty`)}</p>
        </div>
      ) : wide ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs font-semibold text-ink-muted">
                <th scope="col" className="w-36 px-4 py-3">{t(`${BASE}.colDate`)}</th>
                <th scope="col" className="px-4 py-3">{t(`${BASE}.colAnnouncement`)}</th>
                <th scope="col" className="px-4 py-3 text-right">{t(`${BASE}.colRecipients`)}</th>
                <th scope="col" className="px-4 py-3 text-right">{t(`${BASE}.colSent`)}</th>
                <th scope="col" className="px-4 py-3 text-right">{t(`${BASE}.colWaiting`)}</th>
                <th scope="col" className="px-4 py-3 text-right">{t(`${BASE}.colFailed`)}</th>
                <th scope="col" className="w-44 px-4 py-3">{t(`${BASE}.colState`)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-3 tabular-nums">{when(a)}</td>
                  <td className="px-4 py-3">{title(a)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{num(a, a.recipients)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{num(a, a.sent)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{num(a, a.waiting)}</td>
                  <td className={`px-4 py-3 text-right tabular-nums ${a.failed > 0 ? 'font-semibold text-danger' : ''}`}>{failed(a)}</td>
                  <td className="px-4 py-3"><State a={a} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((a) => (
            <li key={a.id} className="rounded-2xl border border-line bg-surface-card p-4">
              <div className="flex items-start justify-between gap-3">
                <span className="text-xs tabular-nums text-ink-muted">{when(a)}</span>
                <State a={a} />
              </div>
              <div className="mt-1 break-words">{title(a)}</div>
              {a.status !== 'draft' && (
                <dl className="mt-2 grid grid-cols-4 gap-2 text-xs">
                  {([['colRecipients', a.recipients], ['colSent', a.sent], ['colWaiting', a.waiting], ['colFailed', a.failed]] as const).map(([key, value]) => (
                    <div key={key} className="min-w-0">
                      <dt className="break-words text-ink-muted">{t(`${BASE}.${key}`)}</dt>
                      <dd className={`text-sm font-semibold tabular-nums ${key === 'colFailed' && value > 0 ? 'text-danger' : 'text-ink'}`}>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          ))}
        </ul>
      )}
      {items.length > 0 && <p className="mt-2 text-xs text-ink-muted">{t(`${BASE}.pastNote`)}</p>}

      <Sheet open={reading !== null} onClose={() => setReading(null)} title={reading ? t(`${BASE}.viewTitle`, { date: when(reading) }) : ''} wide>
        {reading && <Reading id={reading.id} />}
      </Sheet>
    </section>
  )
}

/** A sent announcement as the guests got it, with its numbers; read, not edited. */
function Reading({ id }: { id: string }) {
  const { t } = useTranslation()
  const one = useAnnouncement(id)
  if (one.isLoading) return <Spinner />
  if (one.isError || !one.data) return <LoadError message={t(`${BASE}.viewLoadFailed`)} onRetry={() => one.refetch()} />
  const a = one.data
  return (
    <div className="space-y-4">
      <AnnouncementPreview text={a.text} photoUrl={a.photo_url} kind={a.button_kind} label={a.button_label ?? ''} />
      <dl className="grid grid-cols-4 gap-2 text-xs">
        {([['colRecipients', a.recipients], ['colSent', a.sent], ['colWaiting', a.waiting], ['colFailed', a.failed]] as const).map(([key, value]) => (
          <div key={key} className="min-w-0">
            <dt className="break-words text-ink-muted">{t(`${BASE}.${key}`)}</dt>
            <dd className="text-base font-semibold tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-ink-muted">{t(`${BASE}.viewNote`)}</p>
    </div>
  )
}
