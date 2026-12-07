/**
 * "Close dates", as the mockup draws it: the object, the nights on a month, the
 * reason, then "Dates closed". A booking over the nights is named and the button
 * waits; the server refuses a block over a booking on its own (409).
 *
 * Below the mockup part, as before: the nights already closed, each with "Open".
 * Nights read from a platform's calendar belong to that calendar and stay.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { listBookings } from '../../api/bookings'
import { createBlock, deleteBlock, listAllProperties, listBlocks } from '../../api/properties'
import { confirmAction, resultFeedback, tapFeedback } from '../../lib/telegram'
import { editClash } from './booking-edit'
import type { Stay } from './calendar'
import { errorText } from './errors'
import { addDays, formatDay, formatDayShort, stayWhen, toISODate } from './format'
import { DoneView, Field, Page } from './miniapp-ui'
import MonthCalendar from './MonthCalendar'
import { nightsBetween } from './sell'

const BLOCKS_AHEAD = 180
const REASONS = ['repair', 'own', 'other'] as const
type Reason = (typeof REASONS)[number]

export default function BlockScreen({
  flatId,
  today,
  onBack,
  onHome,
}: {
  /** The object opened from "Objects"; from home the first one is chosen. */
  flatId?: string
  today: Date
  onBack: () => void
  onHome: () => void
}) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const queryClient = useQueryClient()
  const [chosen, setChosen] = useState(flatId ?? '')
  const [stay, setStay] = useState<Stay>(() => {
    const from = toISODate(addDays(today, 1))
    return { from, to: toISODate(addDays(today, 2)) }
  })
  const [reason, setReason] = useState<Reason>('repair')
  const [ownWords, setOwnWords] = useState('')
  const [error, setError] = useState('')
  const [closed, setClosed] = useState<{ unit: string; when: string; reason: string } | null>(null)

  const units = useQuery({ queryKey: ['miniapp', 'units'], queryFn: () => listAllProperties() })
  const flats = (units.data?.items ?? []).filter((unit) => unit.status !== 'archived')
  const flat = flats.find((unit) => unit.id === chosen) ?? flats[0]

  const neighbours = useQuery({
    queryKey: ['miniapp', 'block-neighbours', flat?.id, stay.from, stay.to],
    queryFn: () => listBookings({ property_id: flat!.id, date_from: stay.from, date_to: stay.to!, per_page: 50 }),
    enabled: Boolean(flat && stay.to),
  })
  const clash = stay.to ? editClash('', stay.from, stay.to, false, neighbours.data?.items ?? []) : null

  const todayIso = toISODate(today)
  const blocks = useQuery({
    queryKey: ['miniapp', 'blocks', flat?.id],
    queryFn: () => listBlocks(flat!.id, todayIso, toISODate(addDays(today, BLOCKS_AHEAD))),
    enabled: Boolean(flat),
  })

  const day = (iso: string) => formatDayShort(`${iso}T12:00:00`, lang)
  const nights = stay.to ? nightsBetween(new Date(`${stay.from}T12:00:00`), new Date(`${stay.to}T12:00:00`)) : 0
  const when = stay.to
    ? t('miniapp.newBooking.whenNights', { from: day(stay.from), to: day(stay.to), nights: t('miniapp.newBooking.nights', { count: nights }) })
    : ''
  const unitLine = flat ? [flat.internal_name, flat.name].filter(Boolean).join(' · ') : ''
  const reasonText = reason === 'other' ? ownWords.trim() || t('miniapp.block.reasons.other') : t(`miniapp.block.reasons.${reason}`)

  const close = useMutation({
    mutationFn: () => createBlock(flat!.id, { start_date: stay.from, end_date: stay.to!, reason: reasonText }),
    onSuccess: () => {
      resultFeedback('success')
      queryClient.invalidateQueries({ queryKey: ['miniapp'] })
      setClosed({ unit: unitLine, when, reason: reasonText })
    },
    onError: (failure) => {
      resultFeedback('error')
      setError(errorText(failure, t('miniapp.loadFailed'), t))
    },
  })
  const reopen = useMutation({
    mutationFn: (id: string) => deleteBlock(flat!.id, id),
    onSuccess: () => {
      resultFeedback('success')
      queryClient.invalidateQueries({ queryKey: ['miniapp'] })
    },
    onError: (failure) => {
      resultFeedback('error')
      setError(errorText(failure, t('miniapp.loadFailed'), t))
    },
  })

  if (closed) {
    return (
      <DoneView
        title={t('miniapp.block.done')}
        text={[closed.unit, closed.when, t('miniapp.block.doneText', { reason: closed.reason })].join('\n')}
        actions={[{ label: t('miniapp.flow.toHome'), onClick: onHome, primary: true }]}
        onBack={onHome}
      />
    )
  }

  const busy = close.isPending || reopen.isPending
  const label = 'tg-hint mb-1.5 text-[13px] font-bold'
  const pill = (key: string, text: string, active: boolean, onClick: () => void) => (
    <button
      key={key}
      type="button"
      aria-pressed={active}
      disabled={busy}
      onClick={() => {
        tapFeedback()
        setError('')
        onClick()
      }}
      className={`h-11 min-w-[52px] whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold disabled:opacity-60 ${
        active ? 'tg-active border-transparent' : 'tg-surface tg-line'
      }`}
    >
      {text}
    </button>
  )
  const longDay = (iso: string) => formatDay(`${iso}T12:00:00`, lang)

  async function open(id: string, from: string, to: string) {
    setError('')
    if (await confirmAction(t('miniapp.flat.reopenAsk', { from, to }))) reopen.mutate(id)
  }

  return (
    <Page
      title={t('miniapp.home.block')}
      onBack={onBack}
      main={{
        label: t('miniapp.home.block'),
        onClick: () => close.mutate(),
        disabled: !flat || !stay.to || busy || Boolean(clash) || neighbours.isLoading,
      }}
    >
      <div className="shrink-0">
        <p className={label}>{t('miniapp.newBooking.rowUnit')}</p>
        {units.isError && <p className="text-sm">{t('miniapp.loadFailed')}</p>}
        {units.isLoading && <p className="tg-hint text-sm">{t('miniapp.loading')}</p>}
        <div className="flex flex-wrap gap-1.5">
          {flats.map((unit) =>
            pill(unit.id, unit.internal_name || unit.name, unit.id === flat?.id, () => setChosen(unit.id)),
          )}
        </div>
      </div>

      <MonthCalendar
        stay={stay}
        today={today}
        hint={stay.to ? { text: when } : { text: t('miniapp.calendar.pickOut'), accent: true }}
        onChange={(next) => {
          setError('')
          setStay(next)
        }}
      />

      <div className="shrink-0">
        <p className={label}>{t('miniapp.deposit.reason')}</p>
        <div className="flex flex-wrap gap-1.5">
          {REASONS.map((value) => pill(value, t(`miniapp.block.reasons.${value}`), reason === value, () => setReason(value)))}
        </div>
      </div>
      {reason === 'other' && <Field label={t('miniapp.block.ownWords')} value={ownWords} onChange={setOwnWords} />}

      {flat && stay.to && (
        <p className="tg-surface shrink-0 rounded-[14px] px-3.5 py-3 text-[15px] font-semibold">{`${unitLine} ${when}`}</p>
      )}

      {clash && (
        <p role="alert" className="tg-bad tg-bad-text shrink-0 rounded-[14px] px-3.5 py-3 text-sm">
          {t('miniapp.block.busy', { guest: clash.guest_name || '—', when: stayWhen(clash, lang) })}
        </p>
      )}
      {error && (
        <p role="alert" className="tg-bad tg-bad-text shrink-0 rounded-[14px] px-3.5 py-3 text-sm">
          {error}
        </p>
      )}

      {flat && (
        <div className="shrink-0">
          <p className={label}>{t('miniapp.flat.blocksTitle')}</p>
          {blocks.isLoading && <p className="tg-hint text-sm">{t('miniapp.loading')}</p>}
          {blocks.isError && <p className="text-sm">{t('miniapp.loadFailed')}</p>}
          {blocks.data && blocks.data.length === 0 && <p className="tg-hint text-sm">{t('miniapp.flat.noBlocks')}</p>}
          {blocks.data && blocks.data.length > 0 && (
            <ul aria-label={t('miniapp.flat.blocksTitle')} className="tg-surface tg-divide-y overflow-hidden rounded-[14px]">
              {blocks.data.map((block) => {
                // end_date is the morning after the last closed night.
                const from = longDay(block.start_date)
                const to = longDay(toISODate(addDays(new Date(`${block.end_date}T12:00:00`), -1)))
                return (
                  <li key={block.id} className="flex min-h-[48px] items-center gap-2 px-3.5 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">{from === to ? from : `${from} – ${to}`}</span>
                      <span className="tg-hint block truncate text-xs">
                        {block.feed_id ? t('miniapp.flat.fromCalendar', { source: block.source ?? '' }) : block.reason || '—'}
                      </span>
                    </span>
                    {!block.feed_id && (
                      <button
                        type="button"
                        aria-label={t('miniapp.flat.reopen')}
                        disabled={busy}
                        onClick={() => void open(block.id, from, to)}
                        className="tg-root flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </Page>
  )
}
