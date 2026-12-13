/**
 * Shared pieces of the Mini App shell.
 *
 * Everything here assumes a thumb, not a cursor: 44px minimum targets, one
 * column, and a sheet that slides from the bottom where the desktop app would
 * open a dialog.
 */

import { useEffect, useRef, type ReactNode } from 'react'
import i18next from 'i18next'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronLeft, X } from 'lucide-react'
import { formatPhone, typedPhone } from '../../lib/phone'
import { showBackButton, tapFeedback } from '../../lib/telegram'
import type { Booking } from '../../types/booking'
import { Modal } from '../../components/ui/Modal'

export function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="tg-root flex min-h-screen flex-col items-center justify-center px-6 text-center">
      {children}
    </div>
  )
}

export function Section({
  icon,
  title,
  count,
  action,
  children,
  emptyLabel,
}: {
  icon?: ReactNode
  title: string
  count?: number
  action?: ReactNode
  children: ReactNode
  emptyLabel?: string
}) {
  const isEmpty = count === 0
  return (
    <section className="tg-surface overflow-hidden rounded-xl">
      <header className="flex items-center gap-2 px-3 py-2.5">
        {icon}
        <h2 className="flex-1 truncate text-sm font-bold">{title}</h2>
        {count !== undefined && <span className="tg-hint text-xs font-semibold">{count}</span>}
        {action}
      </header>
      {isEmpty && emptyLabel ? (
        <p className="tg-hint px-3 pb-3 text-sm">{emptyLabel}</p>
      ) : (
        <div className="tg-divide-y">{children}</div>
      )}
    </section>
  )
}

/** A full-width tap target. `tone` carries meaning, not decoration. */
export function ActionButton({
  children,
  onClick,
  tone = 'quiet',
  disabled,
  type = 'button',
  stack,
}: {
  children: ReactNode
  onClick?: () => void
  tone?: 'primary' | 'quiet'
  disabled?: boolean
  type?: 'button' | 'submit'
  /** Three in a row: under 360px the icon goes over the label, which did not fit beside it. */
  stack?: boolean
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={() => {
        if (disabled) return
        tapFeedback()
        onClick?.()
      }}
      className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-opacity disabled:opacity-40 ${
        stack ? 'max-[359px]:flex-col max-[359px]:gap-1 max-[359px]:px-1.5 max-[359px]:py-2' : ''
      } ${tone === 'primary' ? 'tg-active' : 'tg-surface'}`}
    >
      {children}
    </button>
  )
}

export function Chip({
  label,
  active,
  onClick,
}: {
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={() => {
        tapFeedback()
        onClick()
      }}
      className={`min-h-[40px] flex-1 rounded-lg px-2 text-xs font-bold ${
        active ? 'tg-active' : 'tg-surface tg-hint'
      }`}
    >
      {label}
    </button>
  )
}

export function Field({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  inputMode,
  min,
  disabled,
  phone,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  type?: string
  inputMode?: 'text' | 'tel' | 'numeric' | 'decimal'
  min?: string
  disabled?: boolean
  /** A phone number: spaced while typed, written out whole when left. */
  phone?: boolean
}) {
  return (
    <label className="block">
      <span className="tg-hint mb-1 block text-xs font-bold uppercase tracking-wide">{label}</span>
      <input
        type={type}
        inputMode={inputMode}
        value={value}
        min={min}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(event) => onChange(phone ? typedPhone(event) : event.target.value)}
        onBlur={phone ? () => onChange(formatPhone(value)) : undefined}
        className="tg-surface min-h-[44px] w-full rounded-xl px-3 text-sm disabled:opacity-60"
      />
    </label>
  )
}

/**
 * A read that failed, and the way out. «Повторить» asks again for every read on the screen
 * that failed, so a screen with two reads needs no wiring of its own.
 */
export function LoadFailed() {
  const client = useQueryClient()
  return (
    <div role="alert" className="tg-surface flex items-center gap-3 rounded-xl py-1 pl-3.5 pr-1 text-sm">
      <span className="min-w-0 flex-1">{i18next.t('miniapp.loadFailed')}</span>
      <button
        type="button"
        onClick={() => {
          tapFeedback()
          void client.refetchQueries({ type: 'active', predicate: (query) => query.state.status === 'error' })
        }}
        className="tg-accent-text min-h-[44px] shrink-0 px-2.5 font-bold"
      >
        {i18next.t('miniapp.retry')}
      </button>
    </div>
  )
}

/**
 * Bottom sheet. Radix (through `Modal`) keeps the focus inside it, locks the page behind it
 * so a long list cannot steal the scroll, and closes it on Escape.
 */
export function Sheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
}) {
  // Telegram's back arrow and Android's back gesture close the sheet, not the app.
  const latestClose = useRef(onClose)
  useEffect(() => {
    latestClose.current = onClose
  })
  useEffect(() => {
    if (!open) return
    return showBackButton(() => latestClose.current())
  }, [open])

  if (!open) return null

  return (
    <Modal label={title} onClose={onClose} className="fixed inset-0 z-50 flex items-end">
      {/* The backdrop dismisses the sheet; the header's close button is the labelled control. */}
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div className="tg-root relative max-h-[88vh] w-full overflow-y-auto rounded-t-2xl pb-6">
        <header className="tg-root sticky top-0 z-10 flex items-center gap-2 px-4 py-3">
          <h2 className="flex-1 truncate text-base font-bold">{title}</h2>
          <button
            type="button"
            onClick={() => {
              tapFeedback()
              onClose()
            }}
            aria-label={i18next.t('common.close')}
            className="tg-surface flex h-9 w-9 items-center justify-center rounded-full"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="space-y-4 px-4">{children}</div>
      </div>
    </Modal>
  )
}

export function BookingRow({
  booking,
  meta,
  onOpen,
  extra,
}: {
  booking: Booking
  meta: string
  onOpen: () => void
  extra?: ReactNode
}) {
  return (
    <div className="flex items-center gap-2 pr-3">
      <button
        type="button"
        onClick={() => {
          tapFeedback()
          onOpen()
        }}
        className="flex min-h-[52px] min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">
            {booking.property_name || '—'}
          </span>
          <span className="tg-hint block truncate text-xs">{booking.guest_name || '—'}</span>
        </span>
        <span className="shrink-0 text-xs font-semibold">{meta}</span>
      </button>
      {extra}
    </div>
  )
}

/** Gives Telegram's back arrow to an overlay. */
function useBackArrow(onBack: () => void) {
  const latestBack = useRef(onBack)
  useEffect(() => {
    latestBack.current = onBack
  })
  useEffect(() => showBackButton(() => latestBack.current()), [])
}

export type MainButton = { label: string; onClick: () => void; disabled?: boolean }

/**
 * A step of a job over the whole screen: a back arrow and the title on top, where
 * the job stands under it, and the one button that moves it on pinned to the
 * bottom. The tab bar is not there: a job ends on its own "done" screen.
 */
export function Page({
  title,
  label = title,
  step,
  onBack,
  main,
  children,
}: {
  title: string
  /** What a screen reader calls the screen when its title is empty (a done screen). */
  label?: string
  /** Which of how many, and its name: "Step 1 of 4 · when" with four bars under it. */
  step?: { at: number; of: number; name: string }
  onBack: () => void
  main?: MainButton
  children: ReactNode
}) {
  useBackArrow(onBack)
  return (
    <Modal label={label} onClose={onBack} className="tg-root fixed inset-0 z-40 flex flex-col">
      <header className="tg-surface tg-line flex items-center gap-1.5 border-b py-2.5 pl-1 pr-2">
        <button
          type="button"
          aria-label={i18next.t('common.back')}
          onClick={() => {
            tapFeedback()
            onBack()
          }}
          className="tg-accent-text flex h-11 w-11 shrink-0 items-center justify-center"
        >
          <ChevronLeft className="h-[22px] w-[22px]" strokeWidth={2.2} />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[17px] font-bold leading-tight">{title}</h1>
          {step && (
            <>
              <p className="tg-hint text-xs leading-tight">{i18next.t('miniapp.flow.step', { at: step.at, of: step.of, name: step.name })}</p>
              <div aria-hidden="true" className="mt-1.5 flex max-w-[200px] gap-1">
                {Array.from({ length: step.of }, (_, index) => (
                  <span key={index} className={`h-1 flex-1 rounded-sm ${index < step.at ? 'tg-active' : 'tg-hint-fill'}`} />
                ))}
              </div>
            </>
          )}
        </div>
      </header>
      <main className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-4 pb-5 pt-3">{children}</main>
      {main && (
        <footer className="tg-surface tg-line border-t px-4 pb-[calc(20px+env(safe-area-inset-bottom))] pt-2.5">
          <button
            type="button"
            disabled={main.disabled}
            onClick={() => {
              if (main.disabled) return
              tapFeedback()
              main.onClick()
            }}
            className="tg-active h-[52px] w-full rounded-xl text-[17px] font-bold disabled:opacity-40"
          >
            {main.label}
          </button>
        </footer>
      )}
    </Modal>
  )
}

/**
 * The end of a job: what happened, in a big check, and where to go next. The
 * first button is the likely next step; the last one goes home. With `ask` it is
 * the question before a step that cannot be undone: a red mark and a red button.
 */
export function DoneView({
  title,
  text,
  actions,
  error,
  ask = false,
  onBack,
}: {
  title: string
  text: string
  actions: { label: string; onClick: () => void; primary?: boolean; danger?: boolean; disabled?: boolean }[]
  error?: string
  ask?: boolean
  onBack: () => void
}) {
  return (
    <Page title="" label={title} onBack={onBack}>
      <div role={ask ? undefined : 'status'} className="flex flex-col items-center gap-2.5 px-4 pb-2 pt-9 text-center">
        <span className={`${ask ? 'tg-bad' : 'tg-good'} flex h-16 w-16 items-center justify-center rounded-full`}>
          {ask ? (
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round">
              <path d="M12 7v6M12 17h.01" />
            </svg>
          ) : (
            <Check className="h-8 w-8" strokeWidth={2.6} />
          )}
        </span>
        <h2 className="text-[22px] font-bold">{title}</h2>
        <p className="whitespace-pre-line text-[15px] leading-normal opacity-80">{text}</p>
      </div>
      {error && (
        <p role="alert" className="tg-bad rounded-xl px-3 py-2 text-sm">
          {error}
        </p>
      )}
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          disabled={action.disabled}
          onClick={() => {
            tapFeedback()
            action.onClick()
          }}
          className={`h-[52px] shrink-0 rounded-xl text-base font-bold disabled:opacity-40 ${
            action.danger ? 'tg-danger' : action.primary ? 'tg-active' : 'tg-soft tg-accent-text'
          }`}
        >
          {action.label}
        </button>
      ))}
    </Page>
  )
}

/** A short state under a row's name: red for money or a deposit still to come, green when settled. */
export function Tag({ tone, children }: { tone: 'bad' | 'good'; children: ReactNode }) {
  return (
    <span className={`mt-0.5 self-start rounded-lg px-2 py-px text-xs font-semibold ${tone === 'bad' ? 'tg-bad' : 'tg-good'}`}>
      {children}
    </span>
  )
}

/** The bottom bar: where a thumb rests, and where every phone app keeps its sections. */
export function TabBar<T extends string>({
  items,
  active,
  onChange,
}: {
  items: { value: T; label: string }[]
  active: T
  onChange: (value: T) => void
}) {
  return (
    <nav
      aria-label={i18next.t('miniapp.tabs.label')}
      className="tg-surface tg-line fixed inset-x-0 bottom-0 z-10 grid grid-cols-3 border-t px-2 pb-[calc(18px+env(safe-area-inset-bottom))] pt-1.5"
    >
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          aria-current={active === item.value ? 'page' : undefined}
          onClick={() => {
            tapFeedback()
            onChange(item.value)
          }}
          className={`relative h-12 text-[13px] font-bold ${active === item.value ? 'tg-accent-text' : 'tg-hint'}`}
        >
          {/* Where you are, by shape too: the colour alone was 1.1–1.7:1 against the other tabs. */}
          {active === item.value && (
            <span aria-hidden="true" className="absolute inset-x-1/4 top-0 h-[3px] rounded-b-full bg-current" />
          )}
          {item.label}
        </button>
      ))}
    </nav>
  )
}
