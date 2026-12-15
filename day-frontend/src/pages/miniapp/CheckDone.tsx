/**
 * After "Check in" or "Check out" on a home row: what was recorded, and after a
 * check-out the cleaning. The check-out already put a cleaning on the flat
 * (the server does it); "Schedule cleaning" gives it to the maid. With one maid
 * that is one tap; with several, one button each.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { assignCleaner, createCleaningTask, listCleaningTasks } from '../../api/cleaning'
import { listCleaners } from '../../api/team'
import { resultFeedback } from '../../lib/telegram'
import type { Booking } from '../../types/booking'
import { errorText } from './errors'
import { formatDayShort, toISODate } from './format'
import { cleaningOf } from './home'
import { DoneView } from './miniapp-ui'

export default function CheckDone({
  kind,
  booking,
  onHome,
}: {
  kind: 'in' | 'out'
  booking: Booking
  onHome: () => void
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [error, setError] = useState('')
  const unit = booking.property_internal_name || booking.property_name || '—'
  const guest = booking.guest_name || '—'
  const day = (value: string) =>
    value.slice(0, 10) === toISODate(new Date()) ? t('miniapp.done.today') : formatDayShort(value, i18n.language)
  const home = { label: t('miniapp.flow.toHome'), onClick: onHome }

  const cleaners = useQuery({ queryKey: ['miniapp', 'cleaners'], queryFn: listCleaners, enabled: kind === 'out' })
  const clean = useMutation({
    mutationFn: async (cleanerId: string | null) => {
      const date = booking.check_out.slice(0, 10)
      const listed = await listCleaningTasks({ property_id: booking.property_id, date_from: date, date_to: date, per_page: 50 })
      const task =
        cleaningOf(listed.items, booking.id) ??
        (await createCleaningTask({
          property_id: booking.property_id,
          booking_id: booking.id,
          type: 'post_checkout',
          scheduled_date: date,
          scheduled_time: booking.check_out.slice(11, 16),
        }))
      if (cleanerId && task.cleaner_id !== cleanerId) await assignCleaner(task.id, cleanerId)
      return {
        time: (task.scheduled_time ?? booking.check_out.slice(11, 16)).slice(0, 5),
        assigned: Boolean(cleanerId || task.cleaner_id),
      }
    },
    onSuccess: () => {
      resultFeedback('success')
      queryClient.invalidateQueries({ queryKey: ['miniapp'] })
    },
    onError: (failure) => {
      resultFeedback('error')
      setError(errorText(failure, t('miniapp.cleaning.failed'), t))
    },
  })

  if (kind === 'in') {
    return (
      <DoneView
        title={t('miniapp.done.checkedIn')}
        text={t('miniapp.done.checkedInText', { guest, unit, day: formatDayShort(booking.check_out, i18n.language) })}
        actions={[{ ...home, primary: true }]}
        onBack={onHome}
      />
    )
  }

  if (clean.data) {
    const lines = [
      t('miniapp.done.cleanedText', { unit, day: day(booking.check_out), time: clean.data.time }),
      clean.data.assigned ? t('miniapp.done.cleanedSeen') : t('miniapp.done.cleanedNobody'),
    ]
    return (
      <DoneView title={t('miniapp.done.cleaned')} text={lines.join('\n')} actions={[{ ...home, primary: true }]} onBack={onHome} />
    )
  }

  const team = cleaners.data ?? []
  const busy = clean.isPending || cleaners.isLoading
  const cleaning =
    team.length > 1
      ? team.map((cleaner) => ({
          label: t('miniapp.done.cleaningFor', { name: cleaner.full_name || cleaner.email }),
          onClick: () => clean.mutate(cleaner.id),
          primary: true,
          disabled: busy,
        }))
      : [{ label: t('miniapp.cleaning.schedule'), onClick: () => clean.mutate(team[0]?.id ?? null), primary: true, disabled: busy }]
  return (
    <DoneView
      title={t('miniapp.done.checkedOut')}
      text={t('miniapp.done.checkedOutText', { guest, unit })}
      actions={[...cleaning, home]}
      error={error}
      onBack={onHome}
    />
  )
}
