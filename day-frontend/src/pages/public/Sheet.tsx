import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import { useSwipeDownToClose } from '../../hooks/useSwipeDownToClose'
import { useBackCloses } from './window-back'

const WIDTH = { sm: 'max-w-sm', md: 'max-w-[480px]', lg: 'max-w-[640px]' }

/** A window over a guest page: from the bottom edge on a phone, in the middle of a laptop. Its heading
 *  stays while the rest scrolls, and the window is never taller than what the phone shows now (dvh: with
 *  the browser's bars out), so the close button is always on the screen. A finger pulls it down by the
 *  heading and it closes, as the photos do; any way out leaves the way it came. */
export function Sheet({
  title,
  sub,
  width = 'md',
  onClose,
  footer,
  children,
}: {
  title: string
  /** Under the heading, and staying with it. */
  sub?: ReactNode
  width?: keyof typeof WIDTH
  onClose: () => void
  /** Under the scrolling part, always on the screen. */
  footer?: ReactNode
  children: ReactNode
}) {
  const { t } = useTranslation()
  const panel = useRef<HTMLDivElement | null>(null)
  const leaving = useRef(false)

  function leave() {
    if (leaving.current) return
    leaving.current = true
    const el = panel.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return onClose()
    // From where the finger left it.
    const from = { transform: el.style.transform || 'translateY(0)', opacity: 1 }
    const to = window.matchMedia('(min-width: 640px)').matches ? { transform: 'translateY(16px)', opacity: 0 } : { transform: 'translateY(100%)', opacity: 1 }
    el.animate([from, to], { duration: 180, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }).onfinish = onClose
  }
  const { dialog: swipe, body, touchAction } = useSwipeDownToClose(leave, { backdrop: false })
  useBackCloses(leave)

  return (
    <div className="guest-veil fixed inset-0 z-overlay flex items-end justify-center bg-black/40 sm:items-center" onClick={leave}>
      <Modal label={title} onClose={leave} onClick={(e) => e.stopPropagation()} className={`guest-sheet w-full outline-none ${WIDTH[width]}`}>
        <div
          ref={(el) => {
            panel.current = el
            body(el)
          }}
          className="flex max-h-[calc(100dvh-48px)] flex-col overflow-hidden rounded-t-[28px] bg-white text-[#111114] sm:rounded-[28px]"
        >
          {/* The whole heading is the handle: the strip alone is too thin for a finger. */}
          <div {...swipe} style={{ touchAction: touchAction === 'auto' ? 'auto' : 'none' }} className="shrink-0 px-4 pb-2 pt-2">
            <div aria-hidden className="mx-auto mb-1 h-1 w-10 rounded-full bg-[#D9D9E0] sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex min-h-11 items-center text-lg font-bold leading-tight">{title}</h2>
                {sub}
              </div>
              <button type="button" onClick={leave} aria-label={t('guest.close')} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F3F3F6]">
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
          </div>
          <div className={`min-h-0 overflow-y-auto overscroll-contain px-4 ${footer ? 'pb-4' : 'pb-[max(1rem,env(safe-area-inset-bottom))]'}`}>{children}</div>
          {footer && <div className="shrink-0 border-t border-[#E7E7ED] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">{footer}</div>}
        </div>
      </Modal>
    </div>
  )
}
