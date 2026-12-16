/**
 * A new booking's steps 3 and 4: who the guest is, then the whole booking to
 * check, each line with an arrow going back to its step. The phone finds a guest
 * who stayed before and asks the colleagues' blacklist before anything is saved.
 */

import { useState, type ReactNode } from 'react'
import { ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { RecentChat } from '../../api/recentChats'
import { stayRuleText } from '../../lib/booking-errors'
import { formatPhone, typedPhone } from '../../lib/phone'
import { tapFeedback } from '../../lib/telegram'
import type { BookingSource } from '../../types/booking'
import type { BookingAttempt } from './book-attempt'
import ChatList from './ChatList'
import { chatFor } from './chats'
import { SOURCES } from './new-booking'
import type { useBookAttempt } from './useBookAttempt'

export interface GuestForm {
  phone: string
  name: string
  guests: number
  source: BookingSource
}

const label = 'tg-hint text-[13px] font-bold'
const input =
  'tg-surface tg-line h-12 w-full rounded-xl border px-3.5 text-[17px] disabled:opacity-60'

export function GuestStep({
  form,
  onChange,
  known,
  warning,
  maxGuests,
  locked,
  chats,
}: {
  form: GuestForm
  onChange: (next: Partial<GuestForm>) => void
  /** A guest of the company with this phone, and how many bookings they have. */
  known: { name: string; bookings: number } | null
  warning: string | null
  maxGuests: number
  locked: boolean
  /** Who wrote on WhatsApp lately: picked instead of typing the phone. */
  chats: RecentChat[]
}) {
  const { t } = useTranslation()
  const [other, setOther] = useState(false)
  // A number typed before (back from the check step) that is no chat keeps its field.
  const typing = chats.length === 0 || other || (form.phone.trim() !== '' && !chatFor(chats, form.phone))
  const step = (delta: number) => {
    tapFeedback()
    onChange({ guests: Math.min(maxGuests, Math.max(1, form.guests + delta)) })
  }
  return (
    <>
      {chats.length > 0 && (
        <ChatList
          chats={chats}
          phone={form.phone}
          other={typing}
          clip
          locked={locked}
          onPick={(chat) => {
            setOther(false)
            onChange({ phone: formatPhone(chat.phone), name: chat.name?.trim() ?? '' })
          }}
          onOther={() => {
            setOther(true)
            onChange({ phone: '', name: '' })
          }}
        />
      )}
      {typing && (
        <label className="flex flex-col gap-1.5">
          <span className={label}>{t('miniapp.newBooking.phone')}</span>
          <input
            type="tel"
            inputMode="tel"
            value={form.phone}
            disabled={locked}
            placeholder="+7 ___ ___ __ __"
            onChange={(event) => onChange({ phone: typedPhone(event) })}
            onBlur={() => onChange({ phone: formatPhone(form.phone) })}
            className={input}
          />
        </label>
      )}
      {warning && (
        <p role="alert" className="tg-bad flex gap-2 rounded-[14px] px-3.5 py-3 text-sm font-semibold">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          {warning}
        </p>
      )}
      {known ? (
        <p className="tg-good rounded-[14px] px-3.5 py-3 text-sm">
          {t('miniapp.newBooking.known', {
            name: known.name,
            bookings: t('miniapp.newBooking.bookings', { count: known.bookings }),
          })}
        </p>
      ) : (
        <label className="flex flex-col gap-1.5">
          <span className={label}>{t('miniapp.book.guestName')}</span>
          <input
            value={form.name}
            disabled={locked}
            placeholder={t('miniapp.book.namePlaceholder')}
            onChange={(event) => onChange({ name: event.target.value })}
            className={input}
          />
        </label>
      )}
      <div className="tg-surface flex items-center justify-between rounded-[14px] py-2 pl-3.5 pr-2">
        <span className="text-[15px] font-semibold">{t('miniapp.newBooking.guests')}</span>
        <span className="flex items-center gap-3">
          <button
            type="button"
            aria-label={t('miniapp.newBooking.fewer')}
            disabled={locked || form.guests <= 1}
            onClick={() => step(-1)}
            className="tg-root tg-accent-text h-11 w-11 rounded-xl text-[22px] disabled:opacity-40"
          >
            −
          </button>
          <span className="min-w-6 text-center text-lg font-bold">{form.guests}</span>
          <button
            type="button"
            aria-label={t('miniapp.newBooking.more')}
            disabled={locked || form.guests >= maxGuests}
            onClick={() => step(1)}
            className="tg-root tg-accent-text h-11 w-11 rounded-xl text-[22px] disabled:opacity-40"
          >
            +
          </button>
        </span>
      </div>
      <div>
        <p className={`${label} mb-1.5`}>{t('miniapp.newBooking.source')}</p>
        <div className="flex flex-wrap gap-1.5">
          {SOURCES.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={form.source === value}
              disabled={locked}
              onClick={() => {
                tapFeedback()
                onChange({ source: value })
              }}
              className={`h-11 rounded-full border px-3.5 text-sm font-semibold ${
                form.source === value ? 'tg-active border-transparent' : 'tg-surface tg-line'
              }`}
            >
              {t(`bookings.sources.${value}`)}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

/** The promo code the guest named, with why it is refused or a word that is no mistake. */
export function PromoField({
  value,
  onChange,
  locked,
  error,
  note,
}: {
  value: string
  onChange: (value: string) => void
  locked: boolean
  error?: string
  note?: string
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="miniapp-promo-code" className={label}>
        {t('bookings.promo.field')}
      </label>
      <input
        id="miniapp-promo-code"
        value={value}
        disabled={locked}
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={Boolean(error)}
        aria-describedby={error || note ? 'miniapp-promo-code-note' : undefined}
        placeholder={t('bookings.promo.placeholder')}
        onChange={(event) => onChange(event.target.value)}
        className={input}
      />
      {error ? (
        <p id="miniapp-promo-code-note" role="alert" className="tg-bad-text text-[13px] font-semibold leading-tight">
          {error}
        </p>
      ) : (
        note && (
          <p id="miniapp-promo-code-note" className="tg-hint text-[13px] leading-tight">
            {note}
          </p>
        )
      )}
    </div>
  )
}

export interface CheckRow {
  label: string
  value: string
  /** The step it goes back to, and what a screen reader calls that. */
  go?: () => void
  aria?: string
}

export function CheckStep({
  rows,
  locked,
  breaches,
  onBookAnyway,
  children,
}: {
  rows: CheckRow[]
  locked: boolean
  breaches: ReturnType<ReturnType<typeof useBookAttempt>['breachesFor']>
  onBookAnyway: () => void
  /** Typed under the booking's lines, by its price: the promo code. */
  children?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <>
      <div className="tg-surface flex shrink-0 flex-col overflow-hidden rounded-[14px] leading-tight">
        {rows.map((row) =>
          row.go ? (
            <button
              key={row.label}
              type="button"
              aria-label={row.aria}
              disabled={locked}
              onClick={() => {
                tapFeedback()
                row.go!()
              }}
              className="tg-line flex items-center justify-between gap-3 border-b px-3.5 py-3 text-left text-[15px]"
            >
              <span className="tg-hint">{row.label}</span>
              <span className="flex-1 text-right font-semibold">{row.value}</span>
              <span aria-hidden="true" className="tg-accent-text text-xl leading-6">
                ›
              </span>
            </button>
          ) : (
            <div key={row.label} className="tg-line flex justify-between gap-3 border-b px-3.5 py-3 text-[15px] last:border-b-0">
              <span className="tg-hint">{row.label}</span>
              <span className="text-right font-semibold">{row.value}</span>
            </div>
          ),
        )}
      </div>
      {children}
      <p className="tg-hint text-[13px] leading-tight">{t('miniapp.newBooking.checkHint')}</p>
      {breaches && (
        <div role="alert" className="tg-surface flex flex-col gap-2 rounded-[14px] px-3.5 py-3">
          <p className="text-sm font-semibold">{t('bookings.stayRules.title')}</p>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {breaches.map((breach) => (
              <li key={breach.rule}>{stayRuleText(breach, t)}</li>
            ))}
          </ul>
          <button
            type="button"
            disabled={locked}
            onClick={onBookAnyway}
            className="tg-soft tg-accent-text h-11 rounded-xl text-[15px] font-bold disabled:opacity-40"
          >
            {t('bookings.stayRules.bookAnyway')}
          </button>
        </div>
      )}
    </>
  )
}

/** A booking whose answer was lost: no other one starts until it is retried or checked on the server. */
export function PendingBanner({ attempt, pending }: { attempt: ReturnType<typeof useBookAttempt>; pending: BookingAttempt }) {
  const { t } = useTranslation()
  const busy = attempt.sending || attempt.verifying
  return (
    <div role="alert" className="tg-surface flex flex-col gap-2 rounded-[14px] px-3.5 py-3">
      <p className="text-sm">{t('miniapp.book.pending', { unit: pending.unit, guest: pending.body.guest_name })}</p>
      {attempt.error && <p className="text-sm font-semibold">{attempt.error}</p>}
      <button
        type="button"
        disabled={busy}
        onClick={() => attempt.retry(pending)}
        className="tg-active h-11 rounded-xl text-[15px] font-bold disabled:opacity-40"
      >
        {attempt.sending ? t('miniapp.book.saving') : t('miniapp.book.retry')}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => attempt.checkAttempt(pending)}
        className="tg-soft tg-accent-text h-11 rounded-xl text-[15px] font-bold disabled:opacity-40"
      >
        {attempt.verifying ? t('miniapp.loading') : t('miniapp.book.check')}
      </button>
    </div>
  )
}
