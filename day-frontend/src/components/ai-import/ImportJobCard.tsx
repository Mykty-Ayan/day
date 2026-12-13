import { motion } from 'framer-motion'
import { useEffect, useMemo, useState } from 'react'
import { Loader2, CheckCircle2, XCircle, Clock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ImportJob, ImportJobStatus, ImportSourceType } from '../../types/ai-import'
import { parseApiDateTime } from '../../utils/date-time'
import { importErrorText } from '../../lib/ai-import'

interface Props {
  job: ImportJob
  index: number
  onClick: (job: ImportJob) => void
}

const statusIcons: Record<ImportJobStatus, { icon: typeof Clock; className: string }> = {
  pending: { icon: Clock, className: 'text-ink-muted' },
  processing: { icon: Loader2, className: 'text-accent animate-spin' },
  completed: { icon: CheckCircle2, className: 'text-success' },
  failed: { icon: XCircle, className: 'text-danger' },
}

const sourceStyles: Record<string, string> = {
  booking: 'bg-accent-soft text-accent-ink',
  airbnb: 'bg-danger-soft text-danger',
  krisha: 'bg-warning-soft text-warning',
  other: 'bg-surface-page text-ink-muted',
}

const sourceLabels: Record<string, string> = {
  booking: 'Booking.com',
  airbnb: 'Airbnb',
  krisha: 'Krisha.kz',
}

function detectSourceFromUrl(url: string): ImportSourceType {
  const lower = url.toLowerCase()
  if (lower.includes('booking.com')) return 'booking'
  if (lower.includes('airbnb')) return 'airbnb'
  if (lower.includes('krisha.kz')) return 'krisha'
  return 'other'
}

function formatUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const path = parsed.pathname.length > 30
      ? parsed.pathname.slice(0, 30) + '...'
      : parsed.pathname
    return parsed.hostname + path
  } catch {
    return url.length > 50 ? url.slice(0, 50) + '...' : url
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function pickTitle(obj: Record<string, unknown>): string | null {
  const candidates = ['name', 'title', 'listing_title', 'property_name', 'internal_name']
  for (const key of candidates) {
    const value = obj[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return null
}

function extractListingTitle(payload: unknown): string | null {
  if (!isRecord(payload)) return null

  const directTitle = pickTitle(payload)
  if (directTitle) return directTitle

  const nested = payload.property_data
  if (isRecord(nested)) {
    return pickTitle(nested)
  }

  return null
}

export default function ImportJobCard({ job, index, onClick }: Props) {
  const { t } = useTranslation()
  const [nowMs, setNowMs] = useState(0)

  useEffect(() => {
    const updateNow = () => setNowMs(Date.now())
    updateNow()
    const intervalId = window.setInterval(updateNow, 60_000)
    return () => window.clearInterval(intervalId)
  }, [])

  const statusLabels: Record<ImportJobStatus, string> = useMemo(() => ({
    pending: t('common.pending'),
    processing: t('aiImport.processing'),
    completed: t('common.completed'),
    failed: t('aiImport.failed'),
  }), [t])

  function formatTime(dateStr: string): string {
    const date = parseApiDateTime(dateStr)
    if (Number.isNaN(date.getTime())) return '-'

    const diffMs = Math.max(0, nowMs - date.getTime())
    const diffMin = Math.floor(diffMs / 60000)

    if (diffMin < 1) return t('aiImport.justNow')
    if (diffMin < 60) return t('aiImport.minutesAgo', { count: diffMin })
    const diffHr = Math.floor(diffMin / 60)
    if (diffHr < 24) return t('aiImport.hoursAgo', { count: diffHr })
    const diffDays = Math.floor(diffHr / 24)
    return t('aiImport.daysAgo', { count: diffDays })
  }

  const iconConfig = statusIcons[job.status]
  const StatusIcon = iconConfig.icon
  const statusLabel = statusLabels[job.status]
  const sourceType = job.source_type || detectSourceFromUrl(job.source_url)
  const isClickable = job.status === 'completed'
  const listingTitle = extractListingTitle(job.mapped_property) ?? extractListingTitle(job.extracted_data)
  const titleText = listingTitle || formatUrl(job.source_url)

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: index * 0.05 }}
      whileHover={isClickable ? { y: -2 } : undefined}
      onClick={() => onClick(job)}
      role={isClickable ? 'button' : undefined}
      tabIndex={isClickable ? 0 : undefined}
      onKeyDown={(e) => {
        if (isClickable && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onClick(job)
        }
      }}
      aria-label={t('aiImport.jobLabel', { title: titleText, status: statusLabel })}
      className={`bg-surface-card border border-line rounded-xl p-4 transition-shadow ${
        isClickable ? 'cursor-pointer hover:shadow-md' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <StatusIcon className={`w-4 h-4 shrink-0 ${iconConfig.className}`} />
          <span className="text-xs font-bold text-ink-muted">{statusLabel}</span>
        </div>
        <span className="text-[10px] text-ink-muted shrink-0">{formatTime(job.created_at)}</span>
      </div>

      <p
        className="text-sm text-ink mt-2 line-clamp-2 leading-5 min-h-[40px]"
        title={listingTitle || job.source_url}
      >
        {titleText}
      </p>

      <div className="flex items-center gap-2 mt-3">
        <span
          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
            sourceStyles[sourceType] || sourceStyles.other
          }`}
        >
          {sourceLabels[sourceType] || t('aiImport.sourceOther')}
        </span>
      </div>

      {job.error_message && (
        <p className="text-xs text-danger mt-2 line-clamp-2">{importErrorText(job.error_message, t)}</p>
      )}
    </motion.div>
  )
}
