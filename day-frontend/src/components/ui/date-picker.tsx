import { useState } from 'react'
import { format, isValid, parseISO } from 'date-fns'
import { Calendar as CalendarIcon } from 'lucide-react'
import type { Matcher } from 'react-day-picker'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/utils'
import { Calendar } from './calendar'
import { Popover, PopoverContent, PopoverTrigger } from './popover'

type DateLike = string | Date | undefined

interface DatePickerProps {
  id?: string
  value?: string
  onChange: (value: string) => void
  minDate?: DateLike
  placeholder?: string
  disabled?: boolean
  className?: string
  invalid?: boolean
  describedBy?: string
}

function normalizeDate(value?: DateLike): Date | undefined {
  if (!value) return undefined
  const parsed =
    typeof value === 'string'
      ? parseISO(value)
      : new Date(value.getFullYear(), value.getMonth(), value.getDate())
  if (!isValid(parsed)) return undefined
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate())
}

export default function DatePicker({
  id,
  value,
  onChange,
  minDate,
  placeholder,
  disabled,
  className,
  invalid,
  describedBy,
}: DatePickerProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const resolvedPlaceholder = placeholder ?? t('common.pickDate')
  const selected = normalizeDate(value)
  const min = normalizeDate(minDate)
  const disabledDays: Matcher | undefined = min ? { before: min } : undefined

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className={cn(
            'flex h-11 w-full items-center justify-between rounded-xl border border-line-field bg-surface-card px-3 py-2 text-sm text-ink',
            'focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
            !value && 'text-ink-muted',
            className,
          )}
        >
          <span className="truncate">{selected ? format(selected, 'dd.MM.yyyy') : resolvedPlaceholder}</span>
          <CalendarIcon className="h-4 w-4 text-ink-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="z-popover w-auto rounded-2xl border border-line bg-surface-card p-2 shadow-xl"
        align="start"
        sideOffset={8}
      >
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected ?? min ?? new Date()}
          fixedWeeks
          onSelect={(date) => {
            onChange(date ? format(date, 'yyyy-MM-dd') : '')
            if (date) setOpen(false)
          }}
          disabled={disabledDays}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  )
}
