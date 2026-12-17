import * as DialogPrimitive from '@radix-ui/react-dialog'
import { AlertTriangle, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

interface Props {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  variant?: 'danger' | 'default'
  onConfirm: () => void
  onCancel: () => void
  loading?: boolean
  /** More than the message says, between it and the buttons: a warning, a number. */
  children?: ReactNode
  /** Where the focus goes on close, when what opened the dialog (a menu item) is gone. */
  returnFocus?: () => HTMLElement | null
}

/** Radix and CSS, as the Sheet: framer's opacity dropped to 0 for one frame as it
 *  finished, and the whole screen blinked. */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  variant = 'default',
  onConfirm,
  onCancel,
  loading = false,
  children,
  returnFocus,
}: Props) {
  const { t } = useTranslation()
  const resolvedConfirmLabel = confirmLabel ?? t('common.confirm')
  const resolvedCancelLabel = cancelLabel ?? t('common.cancel')

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && !loading && onCancel()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-fade fixed inset-0 z-overlay bg-black/40" />
        <DialogPrimitive.Content
          onCloseAutoFocus={(event) => {
            const target = returnFocus?.()
            if (!target) return
            event.preventDefault()
            target.focus()
          }}
          className="dialog-pop fixed left-1/2 top-1/2 z-overlay max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-2xl bg-surface-card p-6 text-ink shadow-xl outline-none">
          <DialogPrimitive.Close
            aria-label={t('common.close')}
            className="absolute right-3 top-3 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-page hover:text-ink"
          >
            <X className="h-4 w-4" />
          </DialogPrimitive.Close>

          <div className="mb-4 flex items-start gap-3 pr-8">
            {variant === 'danger' && (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-danger-soft">
                <AlertTriangle className="h-5 w-5 text-danger" />
              </div>
            )}
            <div>
              <DialogPrimitive.Title className="text-sm font-bold text-ink">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 break-words text-sm text-ink-muted">{message}</DialogPrimitive.Description>
            </div>
          </div>
          {children}

          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onCancel}
              disabled={loading}
              className="min-h-[44px] w-full rounded-xl border border-line px-4 py-2 text-xs font-bold text-ink transition-colors hover:bg-surface-page disabled:opacity-50 sm:w-auto"
            >
              {resolvedCancelLabel}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={loading}
              className={`min-h-[44px] w-full rounded-xl px-4 py-2 text-xs font-bold text-white transition-colors disabled:opacity-50 sm:w-auto ${
                variant === 'danger' ? 'bg-danger hover:opacity-90' : 'bg-accent hover:bg-accent-hover'
              }`}
            >
              {loading ? t('common.processing') : resolvedConfirmLabel}
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
