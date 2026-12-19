import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import { useSwipeDownToClose } from '../../hooks/useSwipeDownToClose'
import { letGo, photoAt, turnPhoto } from './photo-strip'

// Round glass buttons over a photo.
export const GLASS = 'flex h-11 w-11 items-center justify-center rounded-full border border-white/30 bg-white/20 text-white backdrop-blur-md'
// Arrows over the photos only where there is a mouse: a phone turns them by a swipe.
const ARROW = `${GLASS} absolute top-1/2 z-10 hidden -translate-y-1/2 [@media(hover:hover)]:flex`

/** The previous and the next photo of a strip, over its middle; none past the ends. */
export function PhotoArrows({ at, total, onTurn, prev, next }: { at: number; total: number; onTurn: (by: 1 | -1) => void; prev: string; next: string }) {
  return (
    <>
      {at > 0 && (
        <button type="button" onClick={() => onTurn(-1)} aria-label={prev} className={`${ARROW} start-3`}>
          <ChevronLeft className="h-5 w-5 rtl:rotate-180" aria-hidden />
        </button>
      )}
      {at < total - 1 && (
        <button type="button" onClick={() => onTurn(1)} aria-label={next} className={`${ARROW} end-3`}>
          <ChevronRight className="h-5 w-5 rtl:rotate-180" aria-hidden />
        </button>
      )}
    </>
  )
}

/** Photos on the whole screen: a strip to swipe sideways, a swipe down or the button closes it.
 *  `at` is the photo on the screen, `onAt` hears the guest turn it; a photo's caption goes under it. */
export function PhotoViewer({ photos, at, onAt, onClose }: { photos: { url: string; caption?: string | null }[]; at: number; onAt: (n: number) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const strip = useRef<HTMLDivElement | null>(null)
  const { dialog: swipeDialog, body: swipeBody, touchAction } = useSwipeDownToClose(onClose)
  const caption = photos[at]?.caption
  return (
    <Modal
      label={t('guest.photos')}
      onClose={onClose}
      onKeyDown={(e) => {
        // On a computer the arrow keys turn the photos, in the reading direction.
        const rtl = document.documentElement.dir === 'rtl'
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          const forward = (e.key === 'ArrowRight') !== rtl
          if (forward ? at < photos.length - 1 : at > 0) turnPhoto(strip.current, forward ? 1 : -1)
        }
      }}
      {...swipeDialog}
      // pan-x pinch-zoom: the strip keeps its sideways scroll and the pinch, a drag down is ours (swipe-down closes).
      style={{ touchAction }}
      className="fixed inset-0 z-overlay bg-black [overscroll-behavior:contain]"
    >
      <div ref={swipeBody} className="flex h-full flex-col">
        <div className="flex items-center justify-between p-3 text-white">
          <span dir="ltr" className="text-sm">{at + 1} / {photos.length}</span>
          <button type="button" autoFocus onClick={onClose} aria-label={t('guest.close')} className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="relative flex min-h-0 flex-1">
          <div
            // Opened on the photo tapped, once: later scrolling is the guest's.
            ref={(el) => {
              strip.current = el
              if (el && !el.dataset.opened) {
                el.dataset.opened = '1'
                el.scrollTo({ left: at * el.clientWidth * (document.documentElement.dir === 'rtl' ? -1 : 1) })
              }
            }}
            onScroll={(e) => onAt(photoAt(e.currentTarget))}
            {...letGo}
            className="flex flex-1 snap-x snap-mandatory overflow-x-auto"
            style={{ touchAction }}
          >
            {photos.map((photo, n) => (
              <img key={photo.url} src={photo.url} data-photo alt={photo.caption ?? t('guest.photoOf', { n: n + 1, total: photos.length })} className="h-full w-full flex-none snap-center object-contain [scroll-snap-stop:always]" />
            ))}
          </div>
          <PhotoArrows at={at} total={photos.length} onTurn={(by) => turnPhoto(strip.current, by)} prev={t('guest.photoPrev')} next={t('guest.photoNext')} />
        </div>
        {caption && <p dir="auto" data-testid="photo-caption" className="max-h-[30%] overflow-y-auto whitespace-pre-line px-5 pb-6 pt-3 text-center text-[15px] leading-snug text-white">{caption}</p>}
      </div>
    </Modal>
  )
}
